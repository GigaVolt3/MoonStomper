import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { tuneSharp } from '../../utils/nativeMemory.js';
import { LRUCache } from 'lru-cache';

tuneSharp(sharp);
import { deny, denyInternal } from './routeHelpers.js';
import { extractGuildScreenshot, verifySubmitterIdentity, matchRegisteredName, sanitizeOcrTranscript, getImageSize } from '../../services/guildActivityExtractor.js';
import {
  createPendingReport, saveExtractorReport, saveClientReport,
  getReportWithRows, getReport, listReports, acceptReport, withdrawReport,
  getGlobalIgnRegistry, buildWeeklySnapshot, updateReportStatus, findReportByHash, findReportByContent, contentFingerprint, resolveReportRow,
  auditClientReportWithReocr, listAcceptedReports, resolveGuildDeadline, resolveGuildDeadlineConfig,
  countAcceptedReport,
} from '../../database/guildActivityDb.js';
import { saveGuildActivityImage, readGuildActivityImage } from '../../services/guildActivityImageStore.js';
import { nameSimilarity, CLIENT_OPEN_WORLD_LANGS, normalizeKey } from '../../services/guildActivityExtractor.js';
import { getProfile, getGuildApproval } from '../../database/db.js';
import { db } from '../../database/memoryDb.js';

// Nameplate is the single identity source: registered game name + UID from
// the user's MoonStomper profile. Users never re-type it per submission;
// form input is only a fallback for accounts without a nameplate yet.
function getNameplate(userId) {
  try {
    const p = getProfile(String(userId));
    const ign = p?.game_username && String(p.game_username).trim() ? String(p.game_username).trim() : null;
    const uidRaw = p?.game_uid ? String(p.game_uid).replace(/[^0-9]/g, '') : '';
    return { ign, uid: uidRaw || null };
  } catch {
    return { ign: null, uid: null };
  }
}

function resolveIdentity(req, bodyIgn, bodyUid) {
  const plate = getNameplate(req.user?.userId);
  return {
    ign: plate.ign || (bodyIgn && String(bodyIgn).trim() ? String(bodyIgn).trim() : null),
    uid: plate.uid || (bodyUid ? String(bodyUid) : null),
    fromNameplate: Boolean(plate.ign),
  };
}
import {
  listWeeklyRows, listCampaigns, listRewardItems,
  getCampaign, createCampaign, updateCampaign, openCampaign, addRewardItem, updateRewardItem,
  claimReward, listClaims, markDistributed, undoDistributed, releaseClaim, deleteRewardItem, deleteSchedule, clearGuildRewardData,
  confirmReceived, confirmPromotion, withdrawClaim, getCampaignCounters, exportClaimsCsv,
  createSchedule, listSchedules, updateSchedule, setScheduleEnabled, getWeekPointsState,
  listScheduleItems, replaceScheduleItems, generateCampaignsForSchedule, NO_ROUND_REASONS,
  getMainGuildId, setMainGuildId,
  getGuildMembership, requestGuildMembership, reviewGuildMembership, listGuildMemberships, isApprovedGuildMember,
} from '../../database/rewardDb.js';
import {
  isoWeekKeyFromYmd, shiftWeekKey, isSubmissionOpenAt, submissionWeekAt, parseWeekKey, getSubmissionDeadline,
  countEligible, validateCriteria, activityTargetWeek, isLastWeekGraceAt,
} from '../../services/rewardEngine.js';
import {
  buildAnnouncementPayloadForCampaign, recordAnnouncementMessage,
  updateWeekAnnouncements,
  buildMembershipRequestNotice,
} from '../../services/rewardDiscordService.js';

// Resilient to test mocks that only provide diskStorage.
const multerFactory = multer.default || multer;
const upload = multerFactory({
  storage: multerFactory.memoryStorage ? multerFactory.memoryStorage() : multerFactory.diskStorage({}),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (String(file.mimetype || '').startsWith('image/')) cb(null, true);
    else cb(new Error('Only image uploads are allowed'));
  },
}).single('screenshot');


function handleUpload(req, res, next) {
  upload(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}

function sendError(res, err) {
  const codeMap = {
    VALIDATION_FAILED: 400,
    NOT_FOUND: 404,
    NOT_ELIGIBLE: 422,
    ALREADY_HAS_REWARD: 409,
    ITEM_FULL: 409,
    CAMPAIGN_NOT_OPEN: 409,
    CAMPAIGN_CLOSED: 409,
    ITEM_NOT_ACTIVE: 409,
    ITEM_HAS_CLAIMS: 409,
    INVALID_STATE: 409,
    CRITERIA_LOCKED: 409,
    QUANTITY_BELOW_CLAIMED: 409,
    SNAPSHOT_NOT_LOCKED: 409,
    WEEK_LOCKED: 409,
    HASH_MISMATCH: 400,
    FORBIDDEN: 403,
    NOT_GUILD_MEMBER: 403,
    CLAIM_EXPIRED: 409,
    NO_DRAFT_ROWS: 409,
    INVALID_CRITERIA: 400,
    SESSION_REVOKED: 401,
  };
  const status = codeMap[err.code] || 500;
  if (status === 500) return denyInternal(res, 500, 'Guild rewards operation failed', err);
  return res.status(status).json({ error: err.message, code: err.code || null, evaluation: err.evaluation || undefined });
}

function submissionsOpen(week, guildId) {
  return isSubmissionOpenAt(new Date(), week, resolveGuildDeadlineConfig(guildId));
}

// Week that proof submissions count towards right now (see submissionWeekAt).
function currentSubmissionWeek(guildId, date = new Date()) {
  return submissionWeekAt(date, resolveGuildDeadlineConfig(guildId));
}

// "This week" for scores and rewards. Not the calendar week: the reward cycle
// runs Tuesday 00:00 UTC -> Monday 15:00 UTC. Monday stays with the closing
// week all day (uploads close at 15:00 and are rejected until Tuesday), and
// the new week starts Tuesday 00:00 UTC. Guild schedule deadlines override it.
function currentIsoWeek(guildId, date = new Date()) {
  return submissionWeekAt(date, resolveGuildDeadlineConfig(guildId));
}

const MAX_CLIENT_REPORT_ROWS = 200;

export function registerGuildRewardRoutes(app, ctx) {
  const { requireAuth, requireGuildAccess, getClientInstance } = ctx;
  const optionalAuth = ctx.optionalAuth || ((req, res, next) => next());
  const lastSubmitByUser = new LRUCache({ max: 5000, ttl: 5 * 60 * 1000 });
  // Screenshot reading runs one at a time (memory gate). Cap how many wait so a
  // burst of uploads cannot pile up buffers and OCR time.
  const inflightByUser = new Set();
  const MAX_OCR_QUEUE = Math.max(1, Number(process.env.GUILD_OCR_MAX_QUEUE) || 8);


  // A player only ever sees their own result. Other players' rows, names and
  // the raw extraction stay server-side (leaders see everything).
  function ownReportView(report, rows, user) {
    const uid = String(user.userId);
    const plate = getNameplate(uid);
    const ignKey = String(plate.ign || '').trim().toLowerCase();
    const mine = (rows || []).filter((r) =>
      String(r.matched_user_id || '') === uid
      || (ignKey && String(r.name_raw || '').trim().toLowerCase() === ignKey));
    const clean = { ...report };
    for (const k of ['raw_extraction', 'raw_extraction_json', 'page', 'card']) delete clean[k];
    return { report: clean, rows: mine.map((r) => ({ ...r, card_json: undefined, candidates: undefined, name_candidates: undefined, name_reads: undefined })) };
  }

  function isGuildAdminUser(user, guildId) {
    if (!user) return false;
    if (user.role === 'owner') return true;
    if (user.role !== 'server_admin') return false;
    return (user.managedGuilds || []).map(String).includes(String(guildId));
  }

  async function verifyAdminLive(user, guildId) {
    if (!user) return false;
    if (user.role === 'owner') return true;
    if (user.role !== 'server_admin') return false;
    if (!(user.managedGuilds || []).map(String).includes(String(guildId))) return false;
    if (process.env.DEV_MODE === 'true') return true;
    const client = getClientInstance ? getClientInstance() : null;
    if (!client || client.isDummy) return false;
    try {
      const guild = client.guilds?.cache?.get(String(guildId))
        || await client.guilds?.fetch?.(String(guildId)).catch(() => null);
      if (!guild) return false;
      const member = await guild.members?.fetch?.(user.userId).catch(() => null);
      return Boolean(member?.permissions?.has?.('Administrator'));
    } catch {
      return false;
    }
  }

  // Refresh every announced reward message for the campaign's week after a
  // claim/hand-out/item change, so "Left" and the reward list stay live.
  function refreshRewardAnnouncement(campaignId, guildId) {
    if (!campaignId) return;
    const client = getClientInstance ? getClientInstance() : null;
    if (!client || client.isDummy) return;
    try {
      const campaign = getCampaign(campaignId, guildId);
      if (!campaign?.message_id) return;
      updateWeekAnnouncements(client, guildId, campaign.week_key).catch(() => {});
    } catch {}
  }

  // DM the server owner when a player asks to join the guild. Testing phase:
  // owner only. Admin DM recipients can be added later without changing the
  // request/approval flow.
  async function notifyOwnerOfMembershipRequest({ guildId, guild, requesterUserId, requesterName, ign }) {
    const client = getClientInstance ? getClientInstance() : null;
    if (!client || client.isDummy) {
      console.warn(`[Membership] Owner DM skipped for guild ${guildId}: bot client ${client ? 'is a dummy web client' : 'is unavailable'}.`);
      return false;
    }
    let targetGuild = guild;
    if (!targetGuild && typeof client.guilds?.fetch === 'function') {
      targetGuild = await client.guilds.fetch(String(guildId)).catch(() => null);
    }
    const ownerId = targetGuild?.ownerId ? String(targetGuild.ownerId) : '';
    if (!ownerId) {
      console.warn(`[Membership] Owner DM skipped for guild ${guildId}: no owner id resolved.`);
      return false;
    }
    const guildName = targetGuild?.name || getGuildApproval(guildId)?.guild_name || '';
    const notice = buildMembershipRequestNotice({
      guildId,
      userId: requesterUserId,
      guildName,
      requesterName,
      ign,
    });
    try {
      const owner = client.users?.cache?.get?.(ownerId)
        || await client.users?.fetch?.(ownerId).catch(() => null);
      if (typeof owner?.send !== 'function') {
        console.warn(`[Membership] Owner DM skipped for guild ${guildId}: owner user ${ownerId} is not reachable.`);
        return false;
      }
      await owner.send(notice);
      console.log(`[Membership] Owner DM sent for ${guildName} (${guildId}) to ${ownerId}.`);
      return true;
    } catch (err) {
      console.warn(`[Membership] Owner DM failed for guild ${guildId}: ${err.message}`);
      return false;
    }
  }

  // Player-level guild membership: owner/server_admin managed guilds pass,
  // regular authenticated users are live-checked against Discord membership
  // when a client is available (fail closed, mirroring auth middleware).
  async function requireGuildMember(req, res, next) {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Sign in required.' });
    const guildId = req.params.guildId;
    if (user.role === 'owner') return next();
    if (user.role === 'server_admin') {
      if (!(user.managedGuilds || []).map(String).includes(String(guildId))) {
        return res.status(403).json({ error: 'You do not have permission to do that.' });
      }
      // Admin rights are re-checked live; a stale token is not enough.
      if (process.env.DEV_MODE === 'true') return next();
      const client = getClientInstance ? getClientInstance() : null;
      if (!client || client.isDummy) {
        return res.status(503).json({ error: 'Could not verify Discord membership. Please try again.' });
      }
      try {
        const guild = client.guilds?.cache?.get(String(guildId))
          || await client.guilds?.fetch?.(String(guildId)).catch(() => null);
        if (!guild) return res.status(403).json({ error: 'You do not have permission to do that.' });
        const member = await guild.members.fetch(user.userId).catch(() => null);
        if (!member) return res.status(403).json({ error: 'You do not have permission to do that.' });
        // No longer an admin: carry on as a normal member of this server.
        if (!member.permissions?.has?.('Administrator')) {
          req.user = { ...user, role: 'user', managedGuilds: [] };
        }
        return next();
      } catch (err) {
        return denyInternal(res, 500, 'Guild membership check failed', err);
      }
    }
    if (process.env.DEV_MODE === 'true') return next();
    const client = getClientInstance ? getClientInstance() : null;
    if (!client || client.isDummy) {
      return res.status(503).json({ error: 'Could not verify Discord membership. Please try again.' });
    }
    try {
      const guild = client.guilds?.cache?.get(String(guildId));
      if (!guild) return res.status(403).json({ error: 'You do not have permission to do that.' });
      const member = await guild.members.fetch(user.userId).catch(() => null);
      if (!member) return res.status(403).json({ error: 'You do not have permission to do that.' });
      return next();
    } catch (err) {
      return denyInternal(res, 500, 'Guild membership check failed', err);
    }
  }

  function effectiveMembership(req, guildId) {
    if (isGuildAdminUser(req.user, guildId)) return { status: 'approved', implicit: true, approved: true };
    const row = getGuildMembership(guildId, req.user.userId);
    if (!row) return { status: 'none', approved: false };
    return { ...row, approved: row.status === 'approved' };
  }

  // Participation gate: only owner-accepted guild members may submit proofs.
  function requireApprovedMembership(req, res, next) {
    const eff = effectiveMembership(req, req.params.guildId);
    if (eff.approved) return next();
    return res.status(403).json({
      error: 'A guild leader must accept you as a guild member before you can submit screenshots or reserve rewards.',
      code: 'NOT_GUILD_MEMBER',
      membershipStatus: eff.status,
    });
  }

  // Profile lock: game name and UID come from the player card, so the reward
  // pages stay locked until the profile is complete.
  function requireCompleteProfile(req, res, next) {
    const plate = getNameplate(req.user?.userId);
    if (plate.ign && plate.uid) return next();
    return res.status(403).json({
      error: 'Complete your profile first: add your game name and UID on your player card.',
      code: 'PROFILE_INCOMPLETE',
      missing: [!plate.ign ? 'game_name' : null, !plate.uid ? 'uid' : null].filter(Boolean),
    });
  }

  // Resolve activity week + consensus rows and per-player report evidence.
  function resolveWeekRows(guildId, weekParam) {
    let week = weekParam || null;
    if (!week) {
      try {
        const row = db.prepare(`
          SELECT week_key FROM guild_activity_weekly
          WHERE guild_id = ? AND consensus_status = 'locked'
          ORDER BY week_key DESC LIMIT 1
        `).get(guildId);
        week = row?.week_key || null;
      } catch {}
    }
    if (!week) week = shiftWeekKey(currentIsoWeek(guildId), -1);
    let rows = listWeeklyRows(guildId, week, { lockedOnly: true });
    let locked = rows.length > 0;
    if (!locked) {
      try { buildWeeklySnapshot(guildId, shiftWeekKey(week, 1), { lock: false }); } catch {}
      try { buildWeeklySnapshot(guildId, week, { lock: false }); } catch {}
      rows = listWeeklyRows(guildId, week, { lockedOnly: false });
      // No explicit week and nothing for last week: this week's screenshots
      // (weekly activity) are the data players will be judged on.
      if (!weekParam && !rows.length) {
        const cur = currentIsoWeek(guildId);
        try { buildWeeklySnapshot(guildId, cur, { lock: false }); } catch {}
        const curRows = listWeeklyRows(guildId, cur, { lockedOnly: false });
        if (curRows.length) return { week: cur, rows: curRows, locked: false };
      }
    }
    return { week, rows, locked };
  }

  function collectPlayerEvidence(guildId, week, loadReports = listAcceptedReports) {
    const byUser = new Map();
    const seenReports = new Set();
    const entryFor = (userId) => {
      if (!byUser.has(userId)) {
        byUser.set(userId, {
          reportsCount: 0, distinctSubmitters: new Set(), lastReportAt: null,
          hasServerExtracted: false, imagesAvailable: 0, verificationStatus: null,
          ownUpload: false, ownVerified: false,
        });
      }
      return byUser.get(userId);
    };
    const rank = { verified: 4, partial: 3, unverifiable: 2, not_found: 1, mismatch: 0 };
    for (const subWeek of [week, shiftWeekKey(week, 1)]) {
      for (const { report, rows } of loadReports(guildId, subWeek)) {
        if (seenReports.has(report.id)) continue;
        seenReports.add(report.id);
        const kind = report.raw_extraction?.page?.activity_kind || rows[0]?.activity_kind || 'unknown';
        const target = activityTargetWeek(subWeek, kind, report.created_at, resolveGuildDeadlineConfig(guildId));
        if (target !== week) continue;
        const ver = report.verification?.status || null;
        for (const row of rows) {
          if (!row.matched_user_id) continue;
          const ev = entryFor(String(row.matched_user_id));
          ev.reportsCount++;
          if (report.submitted_by) ev.distinctSubmitters.add(String(report.submitted_by));
          ev.lastReportAt = Math.max(ev.lastReportAt || 0, report.created_at || 0);
          if (report.trust_level === 'server_extracted') ev.hasServerExtracted = true;
          if (report.image_storage_ref) ev.imagesAvailable++;
          // The player uploaded this screenshot themselves (not just seen in
          // someone else's), and the upload passed the identity check.
          if (report.submitted_by && String(report.submitted_by) === String(row.matched_user_id)) {
            ev.ownUpload = true;
            if (ver === 'verified') ev.ownVerified = true;
          }
          if (ver && (ev.verificationStatus === null || (rank[ver] || 0) > (rank[ev.verificationStatus] || 0))) {
            ev.verificationStatus = ver;
          }
        }
      }
    }
    for (const ev of byUser.values()) ev.distinctSubmitters = ev.distinctSubmitters.size;
    return byUser;
  }

  function nextDeadlineForConfig(cfg, fromDate = new Date()) {
    const cur = submissionWeekAt(fromDate, cfg);
    let dl = getSubmissionDeadline(cur, cfg);
    if (dl.getTime() <= fromDate.getTime()) dl = getSubmissionDeadline(shiftWeekKey(cur, 1), cfg);
    return dl;
  }

  // Where screenshots are read: 'client' (browser, default), 'server' (OCR on
  // this server) or 'both'. Server reading stays in the code, just switched off.
  const ocrMode = () => {
    const m = String(process.env.GUILD_OCR_MODE || 'client').toLowerCase();
    return ['client', 'server', 'both'].includes(m) ? m : 'client';
  };
  const clientOcrEnabled = () => ocrMode() !== 'server';
  const serverOcrEnabled = () => ocrMode() !== 'client';
  // Monday before the guild deadline: the closing week is still being collected,
  // so a "Last Week's Activity" screenshot is accepted and counts for it.
  const lastWeekGraceOpen = (guildId) => isLastWeekGraceAt(new Date(), resolveGuildDeadlineConfig(guildId));
  // Browser reads fewer name variants than the server (browser CPU is the cost).
  const CLIENT_NAME_VARIANTS = [
    { scale: 3, binarize: undefined }, { scale: 3, binarize: 'otsu' }, { scale: 4, binarize: false },
  ];
  const ocrStepByUser = new LRUCache({ max: 5000, ttl: 5 * 60 * 1000 });
  function rateLimitOcrStep(req, res, next) {
    const key = `${req.params.guildId}:${req.user?.userId}`;
    const now = Date.now();
    const hits = (ocrStepByUser.get(key) || []).filter((t) => now - t < 60000);
    if (hits.length >= 80) return res.status(429).json({ error: 'Too many reading steps. Wait a minute and try again.' });
    hits.push(now);
    ocrStepByUser.set(key, hits);
    return next();
  }

  // Shared by server and browser reading: wrong tab / duplicate table checks.
  function classifyExtraction(result, guildId, excludeId) {
    let dbStatus = result.status === 'rejected' ? 'rejected' : result.status === 'flagged' ? 'flagged' : 'awaiting_confirm';
    if (result.reasons?.includes('wrong_week_tab_monday')) {
      result.report.verification = { status: 'rejected', reasons: ['wrong_week_tab_monday'] };
    } else if (result.reasons?.includes('wrong_week_tab')) {
      result.report.verification = { status: 'rejected', reasons: ['wrong_week_tab'] };
    } else if (dbStatus !== 'rejected') {
      const dupContent = findReportByContent(
        guildId, result.report.week_key, contentFingerprint(result.report.rows), excludeId || null,
      );
      if (dupContent) {
        dbStatus = 'rejected';
        result.report.verification = { status: 'rejected', reasons: ['duplicate_content'] };
      }
    }
    return dbStatus;
  }

  function rateLimitSubmit(req, res, next) {
    const key = `${req.params.guildId}:${req.user?.userId}`;
    const last = lastSubmitByUser.get(key) || 0;
    if (Date.now() - last < 5000) {
      return res.status(429).json({ error: 'Please wait a few seconds between screenshot submissions.' });
    }
    lastSubmitByUser.set(key, Date.now());
    return next();
  }

  // Guilds the signed-in user belongs to (from login token guild lists,
  // plus live Discord cache membership when available) + saved main guild.
  // IMPORTANT: joined (in the Discord server) is NOT accepted. `joined`
  // means Discord membership only; acceptance is the separate
  // guild_memberships approval annotated in the my-guilds handler.
  function listUserGuilds(req) {
    const user = req.user || {};
    const meta = new Map();
    const mark = (e, joined, leader) => {
      const id = typeof e === 'string' ? e : (e?.id || e?.guild_id || null);
      if (!id) return;
      const key = String(id);
      const cur = meta.get(key) || { joined: false, leader: false };
      cur.joined = cur.joined || joined;
      cur.leader = cur.leader || leader;
      meta.set(key, cur);
    };
    (user.sharedGuilds || []).forEach((e) => mark(e, true, false));
    (user.managedGuilds || []).forEach((e) => mark(e, true, true));
    const client = getClientInstance ? getClientInstance() : null;
    if (client && !client.isDummy && client.guilds?.cache) {
      try {
        client.guilds.cache.forEach((g) => {
          if (user.role === 'owner') mark(g.id, true, true);
          else if (g.members?.cache?.has(String(user.userId))) {
            mark(g.id, true, String(g.ownerId || '') === String(user.userId));
          }
        });
      } catch {}
    }
    if (!meta.size) {
      // Fallback (web-only/dev sessions with empty token guild lists):
      // offer approved bot guilds as selectable options with joined=false.
      // Participation is still gated by Discord membership checks + leader approval.
      try {
        const rows = db.prepare("SELECT guild_id FROM guild_approval WHERE status = 'approved'").all() || [];
        for (const r of rows) if (r.guild_id) mark(r.guild_id, false, false);
      } catch {}
    }
    return [...meta.entries()].map(([id, m]) => {
      let name = null;
      try { name = client?.guilds?.cache?.get(id)?.name || null; } catch {}
      if (!name) {
        try { name = getGuildApproval(id)?.guild_name || null; } catch {}
      }
      return { id, name: name || `Guild •••${id.slice(-4)}`, joined: m.joined, leader: m.leader };
    });
  }

  app.get('/api/guild-rewards/my-guilds', requireAuth, async (req, res) => {
    try {
      const guilds = listUserGuilds(req);
      const membershipByGuild = new Map();
      try {
        const rows = db.prepare('SELECT guild_id, status FROM guild_memberships WHERE user_id = ?').all(String(req.user.userId)) || [];
        for (const r of rows) membershipByGuild.set(String(r.guild_id), r.status);
      } catch {}
      const annotated = guilds.map((g) => {
        const dbStatus = membershipByGuild.get(g.id) || 'none';
        const implicit = isGuildAdminUser(req.user, g.id);
        const membershipStatus = implicit ? 'approved' : dbStatus;
        return {
          ...g,
          membershipStatus,
          approved: membershipStatus === 'approved',
          leader: Boolean(g.leader || implicit),
          acceptedViaLeader: Boolean(implicit && dbStatus !== 'approved'),
          joined: Boolean(g.joined),
        };
      });
      const saved = getMainGuildId(req.user.userId);
      const savedValid = saved && annotated.some((g) => g.id === saved) ? saved : null;
      const approvedGuilds = annotated.filter((g) => g.approved);
      // The shown/default guild is the accepted one: saved main if it is
      // approved, otherwise the single approved guild, otherwise saved main.
      let resolvedMainGuildId = null;
      if (savedValid && approvedGuilds.some((g) => g.id === savedValid)) resolvedMainGuildId = savedValid;
      else if (approvedGuilds.length === 1) resolvedMainGuildId = approvedGuilds[0].id;
      else resolvedMainGuildId = savedValid;
      return res.json({
        guilds: annotated,
        mainGuildId: savedValid,
        resolvedMainGuildId,
        approvedGuildIds: approvedGuilds.map((g) => g.id),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guild-rewards/main-guild', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.body?.guildId || '').trim();
      if (!/^[A-Za-z0-9_-]{5,32}$/.test(guildId)) return res.status(400).json({ error: 'guildId must be a valid guild ID.' });
      const guilds = listUserGuilds(req);
      if (guilds.length && !guilds.some((g) => g.id === guildId)) {
        return res.status(403).json({ error: 'That guild is not in your guild list.' });
      }
      setMainGuildId(req.user.userId, guildId);
      return res.json({ mainGuildId: guildId });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Nameplate identity for the signed-in user (IGN + UID), used to prefill
  // and lock submission forms so users are never asked repeatedly.
  app.get('/api/guild-rewards/nameplate', requireAuth, async (req, res) => {
    try {
      const nameplate = getNameplate(req.user.userId);
      return res.json({ nameplate, hasNameplate: Boolean(nameplate.ign) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Next proof-submission close for this guild, from saved config:
  // guild_config keys if ever set, else earliest enabled schedule's
  // deadline config, else the system default (Monday 15:00 UTC).
  app.get('/api/guilds/:guildId/activity/deadline', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const { config: cfg, source, scheduleId } = resolveGuildDeadline(guildId);
      const closesAt = nextDeadlineForConfig(cfg);
      const wallYmd = new Intl.DateTimeFormat('en-CA', {
        timeZone: cfg.submission_deadline_timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(closesAt).split('-').map(Number);
      return res.json({
        closesAt: closesAt.toISOString(),
        weekKey: isoWeekKeyFromYmd(wallYmd[0], wallYmd[1], wallYmd[2]),
        weekday: cfg.submission_deadline_weekday,
        time: cfg.submission_deadline_time,
        timezone: cfg.submission_deadline_timezone,
        source,
        scheduleId,
        // The week uploads count for now, and the week rewards are given for.
        submissionWeek: currentSubmissionWeek(guildId),
        rewardWeek: shiftWeekKey(currentSubmissionWeek(guildId), -1),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Guild membership approval ----
  app.get('/api/guilds/:guildId/activity/membership', requireAuth, requireGuildMember, async (req, res) => {
    try {
      return res.json({ membership: effectiveMembership(req, req.params.guildId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/membership/request', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      if (isGuildAdminUser(req.user, guildId)) {
        return res.json({ membership: { status: 'approved', implicit: true, approved: true } });
      }
      const identity = resolveIdentity(req, req.body?.ign, req.body?.uid);
      const userId = String(req.user.userId);
      const previous = getGuildMembership(guildId, userId);
      const membership = requestGuildMembership(guildId, userId, identity.ign, userId);
      // Notify only when the request is new or re-opened; repeat clicks on a
      // pending request must not spam the owner.
      if (!previous || previous.status !== 'pending') {
        const guild = getClientInstance?.()?.guilds?.cache?.get?.(guildId) || null;
        await notifyOwnerOfMembershipRequest({
          guildId,
          guild,
          requesterUserId: userId,
          requesterName: req.user.username || req.user.userId,
          ign: identity.ign,
        }).catch(() => {});
      }
      return res.status(201).json({ membership: { ...membership, approved: false } });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/rewards/memberships', requireGuildAccess, async (req, res) => {
    try {
      // The Discord name helps when the member has not set a game name yet.
      const client = getClientInstance?.() || null;
      const people = client?.guilds?.cache?.get?.(req.params.guildId)?.members?.cache;
      const memberships = listGuildMemberships(req.params.guildId, { status: req.query.status || null })
        .map((m) => ({ ...m, username: people?.get?.(m.user_id)?.displayName || client?.users?.cache?.get?.(m.user_id)?.username || null }));
      return res.json({ memberships });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/memberships/:targetUserId/review', requireGuildAccess, async (req, res) => {
    try {
      const membership = reviewGuildMembership(
        req.params.guildId,
        req.params.targetUserId,
        { approve: Boolean(req.body?.approve), reason: req.body?.reason || null },
        req.user.userId,
        'admin',
      );
      // Best-effort joined DM, only when this review newly approved them.
      if (membership.status === 'approved' && membership.transitioned) {
        try {
          const client = getClientInstance ? getClientInstance() : null;
          if (client && !client.isDummy) {
            const target = await client.users.fetch(req.params.targetUserId).catch(() => null);
            const guildName = client.guilds?.cache?.get?.(req.params.guildId)?.name
              || getGuildApproval(req.params.guildId)?.guild_name
              || 'the guild';
            if (target) {
              await target.send(`You joined **${guildName}** for guild rewards! You can now submit screenshots and reserve rewards.`);
            }
          }
        } catch {}
      }
      return res.json({ membership });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Screenshot submission (server processing) ----
  const requireServerOcr = (req, res, next) => (serverOcrEnabled() ? next()
    : res.status(403).json({ error: 'Screenshot reading on the server is turned off. Use the website upload in an up-to-date browser.', code: 'SERVER_OCR_DISABLED' }));
  app.post('/api/guilds/:guildId/activity/reports', requireAuth, requireGuildMember, requireApprovedMembership, requireCompleteProfile, requireServerOcr, rateLimitSubmit, handleUpload, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const identity = resolveIdentity(req, req.body?.ign, req.body?.uid);
      const ign = identity.ign;
      const uid = identity.uid;
      if (!ign) return res.status(400).json({ error: 'Set your nameplate game name first (Profile page), then submissions need no IGN entry.' });
      if (!req.file) return res.status(400).json({ error: 'Screenshot file is required (field: screenshot).' });
      const submissionWeek = currentSubmissionWeek(guildId);
      if (!submissionsOpen(submissionWeek, guildId)) {
        return res.status(409).json({ error: 'Proof submissions for this week are closed. Default deadline is Monday 15:00 UTC (customizable per guild); the new week opens Tuesday 00:00 UTC.' });
      }
      const imageSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const duplicate = findReportByHash(guildId, imageSha256);
      if (duplicate) {
        if (String(duplicate.submitted_by || '') !== String(req.user.userId)) {
          return res.status(409).json({ error: 'This screenshot was already submitted. Upload your own screenshot from the game.' });
        }
        return res.status(200).json({ reportId: duplicate.id, duplicate: true, status: duplicate.status });
      }
      const inflightKey = `${guildId}:${req.user.userId}`;
      if (inflightByUser.has(inflightKey)) {
        return res.status(429).json({ error: 'Your previous screenshot is still being read. Wait for the result first.' });
      }
      if (inflightByUser.size >= MAX_OCR_QUEUE) {
        res.setHeader('Retry-After', '60');
        return res.status(503).json({ error: 'Many screenshots are being read right now. Try again in a minute.' });
      }
      inflightByUser.add(inflightKey);
      let reportId;
      try {
      reportId = createPendingReport({
        guildId, weekKey: submissionWeek, submittedBy: req.user.userId,
        source: 'website', claimedIgn: ign, claimedUid: uid, imageSha256,
      });
      } catch (e) { inflightByUser.delete(inflightKey); throw e; }
      res.status(202).json({ reportId, status: 'queued' });

      const buffer = req.file.buffer;
      (async () => {
        try {
          const result = await extractGuildScreenshot(buffer, {
            guildId,
            weekKey: submissionWeek,
            submittedBy: req.user.userId,
            source: 'website',
            submitterIgn: ign,
            submitterUid: uid,
            registry: getGlobalIgnRegistry(),
            rejectLastWeek: !lastWeekGraceOpen(guildId),
            rejectCurrentWeek: lastWeekGraceOpen(guildId),
          });
          if (['failed_retry', 'deferred_memory'].includes(result.status)) {
            updateReportStatus(reportId, guildId, 'failed_retry');
            return;
          }
          const dbStatus = classifyExtraction(result, guildId, reportId);
          let imageStorageRef = null;
          try { imageStorageRef = await saveGuildActivityImage(buffer, guildId, result.report.image_sha256); } catch {}
          saveExtractorReport(result.report, {
            guildId, submittedBy: req.user.userId, source: 'website', status: dbStatus, existingId: reportId, imageStorageRef,
          });
        } catch (err) {
          console.error('[guild-rewards] extraction job failed:', err.message);
          try { updateReportStatus(reportId, guildId, 'failed_retry'); } catch {}
        } finally {
          inflightByUser.delete(inflightKey);
        }
      })();
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Browser reading (replay): config, step, final ----
  app.get('/api/guilds/:guildId/activity/ocr/config', requireAuth, requireGuildMember, async (req, res) => {
    return res.json({
      mode: ocrMode(),
      clientEnabled: clientOcrEnabled(),
      serverEnabled: serverOcrEnabled(),
      maxRounds: 24,
      engine: {
        ppocr: {
          ortUrl: '/vendor/ocr/ort/ort.wasm.min.mjs',
          wasmBase: '/vendor/ocr/ort/',
          models: {
            ppocr_cjk: {
              // Self-hosted (PaddlePaddle PP-OCRv5 mobile rec, Apache-2.0): browsers and
              // the app webview could not reliably reach Hugging Face directly.
              model: process.env.PPOCR_MODEL_URL || '/ppocr/rec-v5-mobile.onnx',
              dict: '/ppocr/cjk-dict.json',
            },
          },
        },
        tesseractUrl: '/vendor/ocr/tesseract/tesseract.esm.min.js',
        workerPath: '/vendor/ocr/tesseract/worker.min.js',
        corePath: '/vendor/ocr/tesseract-core/',
        langPathFor: '/vendor/ocr/tessdata',
      },
    });
  });

  app.post('/api/guilds/:guildId/activity/ocr/step', requireAuth, requireGuildMember, requireApprovedMembership, requireCompleteProfile, rateLimitOcrStep, async (req, res) => {
    try {
      if (!clientOcrEnabled()) return res.status(403).json({ error: 'Reading in the browser is turned off.', code: 'CLIENT_OCR_DISABLED' });
      const guildId = req.params.guildId;
      const width = Number(req.body?.width);
      const height = Number(req.body?.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 80 || height < 30 || width > 8000 || height > 8000) {
        return res.status(400).json({ error: 'Invalid image size.' });
      }
      if (!submissionsOpen(currentSubmissionWeek(guildId), guildId)) {
        return res.status(409).json({ error: 'Proof submissions for this week are closed.' });
      }
      const identity = resolveIdentity(req, null, null);
      if (!identity.ign) return res.status(400).json({ error: 'Complete your profile first: add your game name and UID on your player card.' });
      let transcript;
      try { transcript = sanitizeOcrTranscript(req.body?.transcript || {}, { width, height }); }
      catch (e) { return res.status(400).json({ error: e.message }); }
      const result = await extractGuildScreenshot(null, {
        ocrTranscript: transcript, imageSize: { width, height }, imageSha256: null,
        weekKey: currentSubmissionWeek(guildId),
        guildId, submittedBy: req.user.userId, source: 'website',
        submitterIgn: identity.ign, submitterUid: identity.uid,
        registry: getGlobalIgnRegistry(), rejectLastWeek: !lastWeekGraceOpen(guildId), rejectCurrentWeek: lastWeekGraceOpen(guildId), openWorld: true,
        nameVariants: CLIENT_NAME_VARIANTS, memoryGate: false, openWorldLangs: CLIENT_OPEN_WORLD_LANGS,
      });
      if (result.status === 'need_more_ocr') return res.json({ status: 'need_more', needs: result.needs.slice(0, 400) });
      if (result.status === 'rejected') return res.json({ status: 'rejected', reasons: result.reasons || [] });
      if (result.status === 'failed_retry') return res.status(422).json({ error: 'Could not read this screenshot. Try a full, uncropped one.' });
      return res.json({ status: 'ready' });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/reports/ocr', requireAuth, requireGuildMember, requireApprovedMembership, requireCompleteProfile, rateLimitSubmit, handleUpload, async (req, res) => {
    try {
      if (!clientOcrEnabled()) return res.status(403).json({ error: 'Reading in the browser is turned off.', code: 'CLIENT_OCR_DISABLED' });
      const guildId = req.params.guildId;
      const identity = resolveIdentity(req, null, null);
      if (!identity.ign) return res.status(400).json({ error: 'Complete your profile first: add your game name and UID on your player card.' });
      if (!req.file) return res.status(400).json({ error: 'Screenshot file is required (field: screenshot).' });
      const submissionWeek = currentSubmissionWeek(guildId);
      if (!submissionsOpen(submissionWeek, guildId)) {
        return res.status(409).json({ error: 'Proof submissions for this week are closed. Default deadline is Monday 15:00 UTC (customizable per guild); the new week opens Tuesday 00:00 UTC.' });
      }
      const buffer = req.file.buffer;
      const imageSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const duplicate = findReportByHash(guildId, imageSha256);
      if (duplicate) {
        if (String(duplicate.submitted_by || '') !== String(req.user.userId)) {
          return res.status(409).json({ error: 'This screenshot was already submitted. Upload your own screenshot from the game.' });
        }
        // Same person, not reviewed yet: read it again and replace the old rows
        // (a newer reader may do better). Reviewed reports stay as they are.
        if (!['awaiting_confirm', 'flagged'].includes(duplicate.status)) {
          return res.status(200).json({ reportId: duplicate.id, duplicate: true, status: duplicate.status });
        }
      }
      const rereadId = duplicate ? duplicate.id : null;
      let meta;
      try { meta = await getImageSize(buffer); if (!meta.width) throw new Error('empty'); } catch { return res.status(400).json({ error: 'This file is not a readable image.' }); }
      let transcript;
      try {
        transcript = sanitizeOcrTranscript(JSON.parse(String(req.body?.transcript_json || '{}')), { width: meta.width, height: meta.height });
      } catch (e) { return res.status(400).json({ error: e.code === 'VALIDATION_FAILED' ? e.message : 'transcript_json must be valid JSON.' }); }
      // Leaders can ask for the name-reading decisions with ?debug=1 (diagnostics only).
      const debugSink = req.query?.debug === '1' && (['owner', 'server_admin'].includes(req.user.role) || isGuildAdminUser(req.user, guildId)) ? [] : null;
      const result = await extractGuildScreenshot(buffer, {
        ocrTranscript: transcript, weekKey: submissionWeek, guildId, submittedBy: req.user.userId, source: 'website',
        submitterIgn: identity.ign, submitterUid: identity.uid,
        registry: getGlobalIgnRegistry(), rejectLastWeek: !lastWeekGraceOpen(guildId), rejectCurrentWeek: lastWeekGraceOpen(guildId), openWorld: true,
        nameVariants: CLIENT_NAME_VARIANTS, memoryGate: false, openWorldLangs: CLIENT_OPEN_WORLD_LANGS, verifyOwnRow: true,
        debugSink,
      });
      if (result.status === 'need_more_ocr') {
        return res.status(409).json({ status: 'need_more', needs: result.needs.slice(0, 400), error: 'The reading is not complete yet.' });
      }
      if (result.status === 'failed_retry') return res.status(422).json({ error: 'Could not read this screenshot. Try a full, uncropped one.' });
      const dbStatus = classifyExtraction(result, guildId, rereadId);
      let imageStorageRef = null;
      // The browser already sends a small masked WebP; re-encoding it here is slow on a small server.
      try { imageStorageRef = await saveGuildActivityImage(buffer, guildId, result.report.image_sha256); } catch {}
      const saved = saveExtractorReport(result.report, { guildId, submittedBy: req.user.userId, source: 'website', status: dbStatus, imageStorageRef, existingId: rereadId });
      return res.status(rereadId ? 200 : 201).json({ reportId: saved.reportId, duplicate: Boolean(saved.duplicate), reread: Boolean(rereadId), status: dbStatus, ...(debugSink ? { debug: debugSink } : {}) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Client-extracted submission (app/exe inbuilt processing) ----
  app.post('/api/guilds/:guildId/activity/reports/client', requireAuth, requireGuildMember, requireApprovedMembership, requireCompleteProfile, rateLimitSubmit, handleUpload, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      if (!req.file) return res.status(400).json({ error: 'Screenshot file is required (field: screenshot).' });
      let extraction;
      try {
        extraction = JSON.parse(String(req.body?.extraction_json || ''));
      } catch {
        return res.status(400).json({ error: 'extraction_json must be valid JSON from the inbuilt app/exe extractor.' });
      }
      // A guild page lists at most a few dozen names; anything larger is not a screenshot.
      if (!extraction || !Array.isArray(extraction.rows) || extraction.rows.length > MAX_CLIENT_REPORT_ROWS) {
        return res.status(400).json({ error: `The reading must have a list of at most ${MAX_CLIENT_REPORT_ROWS} rows.` });
      }
      const identity = resolveIdentity(
        req,
        String(req.body?.ign || extraction.verification?.claimed_ign || '').trim() || null,
        String(req.body?.uid || extraction.verification?.claimed_uid || '') || null,
      );
      const claimedIgn = identity.ign;
      if (!claimedIgn) return res.status(400).json({ error: 'Set your nameplate game name first (Profile page), then submissions need no IGN entry.' });
      const claimedUid = identity.uid;
      const imageSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      // App versions up to 1.0.81 send no hash. The names, week and checks below
      // are worked out on the server either way.
      const clientSubmissionWeek = currentSubmissionWeek(guildId);
      if (!submissionsOpen(clientSubmissionWeek, guildId)) {
        return res.status(409).json({ error: 'Proof submissions for this week are closed.' });
      }
      // Decode the upload: fake or non-image bytes never enter storage.
      let imgMeta;
      try { imgMeta = await sharp(req.file.buffer).metadata(); } catch { imgMeta = null; }
      if (!imgMeta || !['png', 'jpeg', 'webp', 'avif'].includes(imgMeta.format) || !imgMeta.width || !imgMeta.height || imgMeta.width > 8000 || imgMeta.height > 8000) {
        return res.status(400).json({ error: 'This file is not a readable image.' });
      }
      // Server never trusts client verification or matched identities:
      // re-match names here, then recompute verification from those rows.
      const registry = getGlobalIgnRegistry();
      extraction.rows = (extraction.rows || []).map((r) => {
        if (!r || typeof r !== 'object') return r;
        const m = r.name_raw ? matchRegisteredName(r.name_raw, registry) : null;
        return {
          ...r,
          matched_user_id: m?.matched ? m.matchedUserId : null,
          matched_name: m?.matched ? m.matchedName : null,
          matched_uid: m?.matched ? (m.matchedUid || null) : null,
        };
      });
      delete extraction.week_key;
      const extractedUid = extraction.page?.screenshot_owner_uid || extraction.screenshot_owner_uid || null;
      extraction.verification = verifySubmitterIdentity({
        claimedIgn,
        claimedUid,
        rows: extraction.rows || [],
        extractedUid,
        registry,
        submittedBy: req.user.userId,
      });
      if (!lastWeekGraceOpen(guildId)
        && (extraction.page?.activity_kind === 'last_week' || (extraction.rows || []).some((r) => r.activity_kind === 'last_week'))) {
        return res.status(422).json({ error: "This is the 'Last Week's Activity' tab. Open the 'Weekly Activity' tab and take a new screenshot. The only exception is Monday before 15:00 UTC, when the closing week still accepts it." });
      }
      if (lastWeekGraceOpen(guildId)
        && (extraction.page?.activity_kind === 'weekly_current' || (extraction.rows || []).some((r) => r.activity_kind === 'weekly_current'))) {
        return res.status(422).json({ error: "Today is Monday before the weekly cutoff — the in-game 'Weekly Activity' tab has already reset. Open 'Last Week's Activity' and upload that tab instead." });
      }
      const clientWeek = currentSubmissionWeek(guildId);
      if (findReportByContent(guildId, clientWeek, contentFingerprint(extraction.rows), null)) {
        return res.status(409).json({ error: 'This screenshot was already submitted this week.' });
      }
      extraction.trust_level = 'client_extracted';
      extraction.processing_location = 'client';
      let imageStorageRef = null;
      try { imageStorageRef = await saveGuildActivityImage(req.file.buffer, guildId, imageSha256); } catch {}
      const saved = saveClientReport({
        guildId,
        weekKey: currentSubmissionWeek(guildId),
        submittedBy: req.user.userId,
        source: String(req.body?.source || 'app'),
        extraction,
        imageSha256,
        imageStorageRef,
      });
      return res.status(201).json({ reportId: saved.reportId, duplicate: Boolean(saved.duplicate), verification: extraction.verification });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/activity/reports/:reportId', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const data = getReportWithRows(req.params.reportId, req.params.guildId);
      if (!data) return deny(res, 404, 'Report not found');
      const isOwn = String(data.report.submitted_by || '') === String(req.user.userId);
      if (!isOwn && !isGuildAdminUser(req.user, req.params.guildId)) return deny(res, 403, 'Forbidden');
      if (isGuildAdminUser(req.user, req.params.guildId)) return res.json({ report: data.report, rows: data.rows });
      return res.json(ownReportView(data.report, data.rows, req.user));
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/reports/:reportId/confirm', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const data = getReportWithRows(req.params.reportId, req.params.guildId);
      if (!data) return deny(res, 404, 'Report not found');
      const isSubmitter = String(data.report.submitted_by || '') === String(req.user.userId);
      if (!isSubmitter && !isGuildAdminUser(req.user, req.params.guildId)) return deny(res, 403, 'Only the submitter can confirm this report');
      if (data.report.status === 'queued') {
        return res.status(409).json({ error: 'This screenshot is still being read. Wait for the result, then confirm.' });
      }
      if (isSubmitter && !isGuildAdminUser(req.user, req.params.guildId)) {
        if (data.report.status !== 'awaiting_confirm' || data.report.verification?.status !== 'verified') {
          return res.status(409).json({ error: 'This screenshot did not pass verification, so it needs a guild admin to accept it. Ask a guild leader to review it.' });
        }
        const report = acceptReport(req.params.reportId, req.params.guildId, req.user.userId, 'player');
        return res.json({ report });
      }
      // Admin of this guild (live-checked by requireGuildMember) may accept
      // a flagged report through this same route.
      const report = acceptReport(req.params.reportId, req.params.guildId, req.user.userId, 'admin');
      return res.json({ report, counted: countAcceptedReport(report, req.user.userId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/reports/:reportId/withdraw', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const isAdmin = isGuildAdminUser(req.user, req.params.guildId);
      const report = withdrawReport(req.params.reportId, req.params.guildId, req.user.userId, {
        isAdmin,
        reason: req.body?.reason || null,
      });
      return res.json({ report });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/reports/:reportId/rows/:rowIndex/resolve', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const data = getReportWithRows(req.params.reportId, req.params.guildId);
      if (!data) return deny(res, 404, 'Report not found');
      const isOwn = String(data.report.submitted_by || '') === String(req.user.userId);
      if (!isOwn && !isGuildAdminUser(req.user, req.params.guildId)) return deny(res, 403, 'Forbidden');
      const isAdmin = isGuildAdminUser(req.user, req.params.guildId);
      if (!isAdmin && !['awaiting_confirm', 'flagged', 'queued'].includes(data.report.status)) {
        return res.status(409).json({ error: 'This report can no longer be edited.' });
      }
      if (isAdmin && ['withdrawn', 'rejected', 'superseded'].includes(data.report.status)) {
        return res.status(409).json({ error: 'This report can no longer be edited.' });
      }
      if (!isAdmin && (req.body?.userId || req.body?.uid)) {
        return res.status(403).json({ error: 'Only a guild admin can set a user id or uid. Send the player name instead.' });
      }
      const rowIndex = Number.parseInt(req.params.rowIndex, 10);
      const targetRow = (data.rows || []).find((r) => Number(r.row_index) === rowIndex);
      if (!isAdmin && targetRow?.matched_user_id) {
        return res.status(409).json({ error: 'This row is already matched to a player.' });
      }
      const registry = getGlobalIgnRegistry();
      let matchedUserId = isAdmin ? (req.body?.userId || null) : null;
      let matchedName = req.body?.name || null;
      let matchedUid = isAdmin ? (req.body?.uid || null) : null;
      if (!matchedUserId && matchedName) {
        const m = matchRegisteredName(matchedName, registry);
        if (!m.matched) {
          return res.status(400).json({ error: 'That name does not match a registered guild member.' });
        }
        matchedName = m.matchedName;
        // Non-admins send a name only; the id/uid are resolved server-side.
        if (isAdmin) {
          matchedUserId = m.matchedUserId;
          matchedUid = matchedUid || m.matchedUid;
        }
      }
      const row = resolveReportRow(
        req.params.reportId, req.params.guildId, rowIndex,
        { matchedUserId, matchedName, matchedUid, isAdmin },
        req.user.userId,
      );
      return res.json({ row });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // On-demand server re-OCR audit (admin only). The only server OCR applied
  // to client-extracted reports; compares stored client rows to a fresh
  // server extraction of the stored original image.
  app.post('/api/guilds/:guildId/activity/reports/:reportId/audit-reocr', requireGuildAccess, async (req, res) => {
    try {
      const audit = await auditClientReportWithReocr(req.params.reportId, req.params.guildId, { actorId: req.user.userId });
      return res.json({ audit });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/activity/reports', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const mine = String(req.query.mine || '') === '1';
      const reports = listReports(req.params.guildId, {
        weekKey: req.query.week || null,
        status: req.query.status || null,
        submittedBy: mine ? String(req.user.userId) : null,
        limit: req.query.limit || 50,
      });
      const visible = mine || isGuildAdminUser(req.user, req.params.guildId)
        ? reports
        : reports.filter((r) => String(r.submitted_by) === String(req.user.userId));
      return res.json({ reports: visible });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/activity/overview', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const eff = effectiveMembership(req, req.params.guildId);
      if (!eff.approved) return res.json({ week_key: req.query.week || null, rows: [], membershipStatus: eff.status });
      const week = req.query.week || null;
      const guildId = req.params.guildId;
      const candidates = week ? [week] : [shiftWeekKey(currentIsoWeek(guildId), -1), currentIsoWeek(guildId)];
      for (const w of candidates) {
        const rows = listWeeklyRows(guildId, w, { lockedOnly: true });
        if (rows.length) return res.json({ week_key: w, rows });
      }
      return res.json({ week_key: week || candidates[0], rows: [] });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Admin week cards: one entry per week with player/proof counts.
  app.get('/api/guilds/:guildId/activity/weeks', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const rows = db.prepare(`
        SELECT week_key,
               COUNT(*) AS players,
               SUM(CASE WHEN consensus_status = 'locked' THEN 1 ELSE 0 END) AS lockedRows,
               MAX(locked_at) AS lockedAt
        FROM guild_activity_weekly
        WHERE guild_id = ?
        GROUP BY week_key
        ORDER BY week_key DESC
      `).all(guildId) || [];
      const weeks = rows.map((r) => ({
        week_key: r.week_key,
        locked: Number(r.lockedRows || 0) > 0,
        players: Number(r.players || 0),
        lockedAt: r.lockedAt || null,
        reports: 0,
        images: 0,
      }));
      const currentTarget = shiftWeekKey(currentIsoWeek(guildId), -1);
      if (!weeks.some((w) => w.week_key === currentTarget)) {
        weeks.unshift({ week_key: currentTarget, locked: false, players: 0, lockedAt: null, reports: 0, images: 0 });
      }
      // Neighbouring weeks read the same reports: load each week once.
      const loaded = new Map();
      const loadOnce = (gid, wk) => {
        if (!loaded.has(wk)) loaded.set(wk, listAcceptedReports(gid, wk));
        return loaded.get(wk);
      };
      for (const w of weeks) {
        const evidence = collectPlayerEvidence(guildId, w.week_key, loadOnce);
        let reports = 0;
        let images = 0;
        for (const ev of evidence.values()) {
          reports += ev.reportsCount;
          images += ev.imagesAvailable;
        }
        w.reports = reports;
        w.images = images;
      }
      weeks.sort((a, b) => b.week_key.localeCompare(a.week_key));
      return res.json({ weeks, current_week: currentIsoWeek(guildId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Admin player data view: every player's clean weekly row + evidence.
  app.get('/api/guilds/:guildId/activity/players', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const weekParam = req.query.week || null;
      if (weekParam && !parseWeekKey(weekParam)) return res.status(400).json({ error: 'week must look like 2026-W01' });
      const { week, rows, locked } = resolveWeekRows(guildId, weekParam);
      const evidence = collectPlayerEvidence(guildId, week);
      const memberships = new Map(listGuildMemberships(guildId).map((m) => [String(m.user_id), m.status]));
      let players = rows.map((r) => {
        const ev = evidence.get(String(r.user_id)) || {
          reportsCount: 0, distinctSubmitters: 0, lastReportAt: null,
          hasServerExtracted: false, imagesAvailable: 0, verificationStatus: null,
          ownUpload: false, ownVerified: false,
        };
        const membershipStatus = memberships.get(String(r.user_id)) || 'none';
        return {
          ...r,
          membershipStatus,
          evidence: ev,
          flagged: Boolean((r.consensus_flags || []).length || (ev.verificationStatus && ev.verificationStatus !== 'verified')),
        };
      });
      const search = String(req.query.search || '').trim().toLowerCase();
      if (search) {
        players = players.filter((p) =>
          String(p.ign_registered || '').toLowerCase().includes(search) || String(p.user_id).includes(search));
      }
      if (String(req.query.flaggedOnly || '') === '1') players = players.filter((p) => p.flagged);
      return res.json({ week_key: week, locked, players });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Full guild roster for one week: every member seen in accepted
  // screenshots (registered or not) merged with weekly consensus detail.
  // Shared by the leader view and the public Guild Overview page.
  // Roster enrichment also reads screenshots that are waiting for the player's
  // correction or whose UID did not match; reward scoring still uses accepted only.
  const ROSTER_REPORT_STATUSES = ['accepted', 'awaiting_confirm', 'flagged'];

  async function buildRosterData(guildId, weekParam, options = {}) {
    // No week asked for means the running week, even when nobody has uploaded
    // yet. Falling back to an older week showed old points as if they were new.
    // Callers get `latest_week` to offer the newest week that has data.
    const { week, rows: weeklyRows, locked } = resolveWeekRows(guildId, weekParam || currentIsoWeek(guildId));
    const memberships = new Map(listGuildMemberships(guildId).map((m) => [String(m.user_id), m.status]));

    const members = new Map();
    const blank = () => ({
      user_id: null, ign: null, matched_uid: null, position: null, level: null,
      online_status: null, online_raw: null, last_week_activity: null,
      weekly_activity_table: null, hero_realm_clears: null, activity_rank: null,
      is_selected: false, card: null,
    });
    for (const r of weeklyRows || []) {
      if (!r.user_id) continue;
      members.set(`user:${r.user_id}`, {
        ...blank(),
        user_id: String(r.user_id),
        ign: r.ign_registered || null,
        position: r.position || null,
        level: r.level ?? null,
        online_status: r.online_status || null,
        last_week_activity: r.last_week_activity ?? null,
        weekly_activity_table: r.weekly_activity_table ?? null,
        hero_realm_clears: r.hero_realm_clears ?? null,
        activity_rank: r.activity_rank ?? null,
        card: r.card || null,
      });
    }

    let footer = null;
    let guildName = null;
    let screenshots = 0;
    const seenReports = new Set();
    for (const subWeek of [week, shiftWeekKey(week, 1)]) {
      for (const { report, rows } of listAcceptedReports(guildId, subWeek, ROSTER_REPORT_STATUSES)) {
        if (seenReports.has(report.id)) continue;
        seenReports.add(report.id);
        const kind = report.raw_extraction?.page?.activity_kind || rows[0]?.activity_kind || 'unknown';
        const target = activityTargetWeek(subWeek, kind, report.created_at, resolveGuildDeadlineConfig(guildId));
        if (target !== week) continue;
        screenshots++;
        const page = report.raw_extraction?.page || {};
        if (page.members_footer || page.footer_raw) {
          footer = {
            members_current: page.members_current ?? null,
            members_total: page.members_total ?? null,
            apprentice_current: page.apprentice_current ?? null,
            apprentice_total: page.apprentice_total ?? null,
            members_footer: page.members_footer || null,
            apprentice_footer: page.apprentice_footer || null,
            footer_raw: page.footer_raw || null,
          };
        }
        for (const row of rows || []) {
          const ign = row.matched_name || row.name_raw || null;
          if (!ign && !row.matched_user_id) continue;
          const key = row.matched_user_id
            ? `user:${row.matched_user_id}`
            : `name:${normalizeKey(ign || '')}`;
          if (!members.has(key)) members.set(key, { ...blank(), user_id: row.matched_user_id || null });
          const m = members.get(key);
          if (ign) m.ign = ign;
          if (row.position != null) m.position = row.position;
          if (row.level != null) m.level = row.level;
          if (row.online_status != null) m.online_status = row.online_status;
          if (row.online_raw != null) m.online_raw = row.online_raw;
          if (kind === 'last_week') {
            const v = row.last_week_activity ?? row.activity_value;
            if (v != null) m.last_week_activity = v;
          } else {
            const v = row.weekly_activity_table ?? row.activity_value;
            if (v != null) m.weekly_activity_table = v;
          }
          if (row.hero_realm_clears != null) m.hero_realm_clears = row.hero_realm_clears;
          if (row.matched_uid) m.matched_uid = row.matched_uid;
          if (row.is_selected) m.is_selected = true;
          if (row.card) {
            const cardGuild = String(row.card.guild_name || '').trim();
            // Ignore OCR junk like "|" or a single glyph; fall back to the
            // approved Discord server name on the public page.
            const cleanCardGuild = cardGuild.length >= 2 && /[\p{L}\p{N}]/u.test(cardGuild) ? cardGuild : null;
            m.card = { ...(m.card || {}), ...row.card, guild_name: cleanCardGuild };
            if (cleanCardGuild) guildName = cleanCardGuild;
          }
        }
      }
    }

    // Only keep players whose screenshot name resolves to a registered
    // MoonStomper IGN. This drops OCR garbage and unregistered spectators.
    const registry = getGlobalIgnRegistry();
    const registryIds = new Set(registry.map((r) => String(r.userId)));
    const byId = new Map(registry.map((r) => [String(r.userId), r]));
    const byUid = new Map(registry.filter((r) => r.uid).map((r) => [String(r.uid), r]));
    const matched = [];
    for (const m of members.values()) {
      let userId = m.user_id && registryIds.has(String(m.user_id)) ? String(m.user_id) : null;
      if (!userId && m.matched_uid && byUid.has(String(m.matched_uid))) {
        const hit = byUid.get(String(m.matched_uid));
        userId = String(hit.userId);
        if (!m.ign && hit.name) m.ign = hit.name;
      }
      if (!userId && m.ign) {
        const hit = matchRegisteredName(m.ign, registry);
        if (hit?.matched && hit.matchedUserId) {
          userId = String(hit.matchedUserId);
          if (!m.ign && hit.matchedName) m.ign = hit.matchedName;
        }
      }
      if (!userId) {
        // Admin advanced roster keeps every readable name; public/normal
        // roster keeps registered IGNs only.
        if (options.includeUnregistered) {
          matched.push({ ...m, user_id: null, ign: m.ign || null, registered: false, verified: false, membership_status: 'unregistered' });
        }
        continue;
      }
      const reg = byId.get(userId);
      // Verified = screenshot row carried the game UID and it matches the
      // registered nameplate UID. That is the "name + UID verified" mark used
      // by the clean public view; admin can opt into unverified names.
      const verified = Boolean(reg?.uid && m.matched_uid && String(reg.uid) === String(m.matched_uid));
      matched.push({
        ...m,
        user_id: userId,
        ign: m.ign || null,
        registered: true,
        verified,
        membership_status: memberships.get(userId) || 'none',
      });
    }
    const out = matched;
    const pointsOfMember = (m) => m.last_week_activity ?? m.weekly_activity_table ?? 0;
    out.sort((a, b) => pointsOfMember(b) - pointsOfMember(a) || String(a.ign || '').localeCompare(String(b.ign || '')));

    const breakdown = (get) => {
      const counts = new Map();
      for (const m of out) {
        const k = get(m);
        if (k) counts.set(k, (counts.get(k) || 0) + 1);
      }
      return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    };
    const levels = out.map((m) => m.level).filter((v) => v != null);
    const withCard = out.filter((m) => m.card);
    const stats = {
      total_seen: out.length,
      registered: out.filter((m) => m.registered).length,
      unregistered: out.filter((m) => !m.registered).length,
      approved_members: out.filter((m) => m.membership_status === 'approved').length,
      pending_members: out.filter((m) => m.membership_status === 'pending').length,
      online_now: out.filter((m) => m.online_status === 'Online').length,
      offline: out.filter((m) => m.online_status === 'Offline').length,
      avg_level: levels.length ? Math.round((levels.reduce((s, v) => s + v, 0) / levels.length) * 10) / 10 : null,
      max_level: levels.length ? Math.max(...levels) : null,
      level100_count: levels.filter((v) => v >= 100).length,
      total_activity: out.reduce((s, m) => s + (pointsOfMember(m) || 0), 0),
      total_clears: out.reduce((s, m) => s + (m.hero_realm_clears || 0), 0),
      card_profiles: withCard.length,
      weekly_tokens_total: withCard.reduce((s, m) => s + (m.card.weekly_treasure_tokens || 0), 0),
      total_tokens_total: withCard.reduce((s, m) => s + (m.card.total_treasure_tokens || 0), 0),
      max_highest_floor: withCard.reduce((mx, m) => Math.max(mx, m.card.highest_floor || 0), 0) || null,
      positions: breakdown((m) => m.position || 'Unknown'),
      regions: breakdown((m) => m.card?.region || null),
    };

    return {
      week_key: week,
      locked,
      guild_name: guildName,
      footer,
      stats,
      counts: {
        seen: out.length,
        registered: stats.registered,
        unregistered: stats.unregistered,
        screenshots,
      },
      members: out,
    };
  }

  app.get('/api/guilds/:guildId/activity/roster', requireGuildAccess, async (req, res) => {
    try {
      const weekParam = req.query.week || null;
      if (weekParam && !parseWeekKey(weekParam)) return res.status(400).json({ error: 'week must look like 2026-W01' });
      const guildId = req.params.guildId;
      const data = await buildRosterData(guildId, weekParam);
      return res.json({ ...data, current_week: currentIsoWeek(guildId), latest_week: listRosterWeeks(guildId)[0] || null });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Weeks a roster can be browsed by, newest first: every saved weekly
  // snapshot plus the running week once it has screenshots.
  function listRosterWeeks(guildId, limit = 26) {
    const weeks = [];
    try {
      const cur = currentIsoWeek(guildId);
      if (listAcceptedReports(guildId, cur, ROSTER_REPORT_STATUSES).length) weeks.push(cur);
    } catch {}
    try {
      const rows = db.prepare(`
        SELECT DISTINCT week_key FROM guild_activity_weekly
        WHERE guild_id = ? ORDER BY week_key DESC LIMIT ?
      `).all(guildId, limit) || [];
      for (const r of rows) if (r.week_key && !weeks.includes(r.week_key)) weeks.push(r.week_key);
    } catch {}
    return weeks.sort((a, b) => String(b).localeCompare(String(a))).slice(0, limit);
  }

  // Public Guild Overview: approved servers only, no Discord IDs, no
  // membership/approval state, short cache so anonymous traffic is cheap.
  const publicRosterCache = new Map();
  app.get('/api/public/guilds/:guildId/roster', optionalAuth, async (req, res) => {
    try {
      const guildId = String(req.params.guildId || '');
      // Added per request and never cached: the roster below is shared by
      // every visitor, but the link back to Manage is only for its admins.
      const canManage = isGuildAdminUser(req.user, guildId);
      res.setHeader('Cache-Control', 'private, no-store');
      const approval = getGuildApproval(guildId);
      if (!approval || approval.status !== 'approved') return res.status(404).json({ error: 'Guild not found.' });
      const weekParam = req.query.week || null;
      if (weekParam && !parseWeekKey(weekParam)) return res.status(400).json({ error: 'week must look like 2026-W01' });
      const cacheKey = `${guildId}:${weekParam || 'latest'}`;
      const cached = publicRosterCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 30000) return res.json({ ...cached.data, canManage });
      // Everyone the screenshots read is listed, not only registered players:
      // a guild page that shows one person out of 78 is useless. Players whose
      // name and UID matched a registered nameplate carry `verified: true`
      // (shown with a check mark); the rest are names read from the in-game
      // roster. No Discord IDs, UIDs, or approval state leave the server.
      const data = await buildRosterData(guildId, weekParam, { includeUnregistered: true });
      const verifiedMembers = data.members.filter((m) => m.verified);
      const members = data.members
        .filter((m) => m.ign)
        .map((m) => {
          const { user_id, membership_status, matched_uid, online_status, online_raw, ...rest } = m;
          void user_id; void membership_status; void matched_uid; void online_status; void online_raw;
          // Profile cards only exist for verified players.
          return m.verified ? rest : { ...rest, card: null };
        });
      const levels = members.map((m) => m.level).filter((v) => v != null);
      const rosterWeeks = listRosterWeeks(guildId);
      const payload = {
        guild_id: guildId,
        // Public header always uses the approved Discord server name; the
        // in-game guild name from OCR stays a per-member card detail.
        guild_name: approval.guild_name,
        ingame_guild_name: data.guild_name || null,
        week_key: data.week_key,
        current_week: currentIsoWeek(guildId),
        available_weeks: rosterWeeks,
        latest_week: rosterWeeks[0] || null,
        locked: data.locked,
        footer: data.footer,
        counts: {
          ...data.counts,
          seen: members.length,
          registered: verifiedMembers.length,
          unregistered: members.length - verifiedMembers.length,
        },
        stats: {
          total_seen: members.length,
          registered: verifiedMembers.length,
          avg_level: levels.length
            ? Math.round((levels.reduce((s, v) => s + v, 0) / levels.length) * 10) / 10
            : null,
          total_activity: members.reduce((s, m) => s + (m.last_week_activity ?? m.weekly_activity_table ?? 0), 0),
          total_clears: members.reduce((s, m) => s + (m.hero_realm_clears || 0), 0),
          positions: data.stats.positions.filter((p) => members.some((m) => (m.position || 'Unknown') === p.name)),
          regions: data.stats.regions,
        },
        members,
      };
      publicRosterCache.set(cacheKey, { at: Date.now(), data: payload });
      if (publicRosterCache.size > 50) publicRosterCache.delete(publicRosterCache.keys().next().value);
      return res.json({ ...payload, canManage });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Admin-only advanced roster: all readable names (registered or not) with
  // weekly / last week / monthly / overall history.
  const advancedRosterCache = new Map();
  app.get('/api/guilds/:guildId/activity/roster/advanced', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const period = ['weekly', 'last_week', 'monthly', 'overall'].includes(String(req.query.period))
        ? String(req.query.period) : 'weekly';
      const includeAll = String(req.query.include_all ?? '1') !== '0';
      const weekParam = req.query.week || null;
      if (weekParam && !parseWeekKey(weekParam)) return res.status(400).json({ error: 'week must look like 2026-W01' });
      // "This week" and "Last week" follow the calendar. Counting from the
      // newest week with data made "Last week" point two or more weeks back.
      const currentWeek = currentIsoWeek(guildId);
      const baseWeek = weekParam || currentWeek;

      let weeks = [];
      if (period === 'weekly') weeks = [baseWeek];
      else if (period === 'last_week') weeks = [shiftWeekKey(baseWeek, -1)];
      else if (period === 'monthly') weeks = [0, 1, 2, 3].map((i) => shiftWeekKey(baseWeek, -i));
      else {
        const rows = db.prepare(`
          SELECT DISTINCT week_key FROM guild_activity_weekly
          WHERE guild_id = ? ORDER BY week_key DESC LIMIT 52
        `).all(guildId) || [];
        weeks = rows.map((r) => r.week_key);
        if (!weeks.length) weeks = [baseWeek];
      }
      weeks = [...new Set(weeks.filter(Boolean))];

      const cacheKey = `${guildId}:${period}:${baseWeek}:${includeAll ? 'all' : 'verified'}`;
      const cached = advancedRosterCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 20000) return res.json(cached.data);

      const built = [];
      for (const week of weeks) {
        try { built.push({ week, data: await buildRosterData(guildId, week, { includeUnregistered: true }) }); } catch {}
      }

      const players = new Map();
      for (const { week, data } of built) {
        for (const m of data.members || []) {
          const key = m.user_id ? `u:${m.user_id}` : `n:${normalizeKey(m.ign || '')}`;
          if (!m.ign || (m.user_id === null && !normalizeKey(m.ign))) continue;
          if (!players.has(key)) {
            players.set(key, {
              user_id: m.user_id || null, ign: m.ign || null, registered: Boolean(m.registered),
              verified: Boolean(m.verified),
              membership_status: m.membership_status || 'unregistered', position: null, level: null,
              online_status: null, card: null, history: [],
            });
          }
          const p = players.get(key);
          if (m.registered && !p.registered) { p.registered = true; p.user_id = m.user_id; p.membership_status = m.membership_status; }
          p.verified = p.verified || Boolean(m.verified);
          p.ign = p.ign || m.ign;
          const activity = m.last_week_activity ?? m.weekly_activity_table ?? null;
          p.history.push({
            week_key: week, activity, clears: m.hero_realm_clears ?? null,
            level: m.level ?? null, position: m.position || null,
            online_status: m.online_status || null, locked: Boolean(data.locked),
          });
          if (!p.card && m.card) p.card = { ...m.card };
          else if (p.card && m.card) for (const [k, v] of Object.entries(m.card)) if (p.card[k] == null && v != null) p.card[k] = v;
        }
      }

      const out = [...players.values()].filter((p) => includeAll || p.verified).map((p) => {
        p.history.sort((a, b) => String(b.week_key).localeCompare(String(a.week_key)));
        const latest = p.history[0] || {};
        p.position = latest.position || p.card?.position || null;
        p.level = latest.level ?? p.card?.avatar_level ?? null;
        p.online_status = latest.online_status || null;
        const vals = p.history.map((h) => h.activity).filter((v) => v != null);
        const clears = p.history.map((h) => h.clears).filter((v) => v != null);
        p.weeks_tracked = vals.length;
        p.latest_activity = latest.activity ?? null;
        p.activity_total = vals.reduce((s, v) => s + v, 0);
        p.activity_avg = vals.length ? Math.round(p.activity_total / vals.length) : null;
        p.activity_peak = vals.length ? Math.max(...vals) : null;
        p.clears_total = clears.reduce((s, v) => s + v, 0);
        return p;
      });
      out.sort((a, b) => (b.activity_total || 0) - (a.activity_total || 0) || String(a.ign || '').localeCompare(String(b.ign || '')));

      const payload = {
        period,
        base_week: baseWeek,
        current_week: currentWeek,
        latest_week: listRosterWeeks(guildId)[0] || null,
        weeks,
        include_all: includeAll,
        stats: {
          players: out.length,
          registered: out.filter((p) => p.registered).length,
          unregistered: out.filter((p) => !p.registered).length,
          verified: out.filter((p) => p.verified).length,
          weeks: weeks.length,
        },
        players: out,
      };
      advancedRosterCache.set(cacheKey, { at: Date.now(), data: payload });
      if (advancedRosterCache.size > 60) advancedRosterCache.delete(advancedRosterCache.keys().next().value);
      return res.json(payload);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/activity/players/:targetUserId/detail', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const targetUserId = String(req.params.targetUserId);
      const weekParam = req.query.week || null;
      if (weekParam && !parseWeekKey(weekParam)) return res.status(400).json({ error: 'week must look like 2026-W01' });
      const { week, rows } = resolveWeekRows(guildId, weekParam);
      const player = rows.find((r) => String(r.user_id) === targetUserId) || null;
      const membershipRow = getGuildMembership(guildId, targetUserId);
      const membership = membershipRow
        ? { ...membershipRow, approved: membershipRow.status === 'approved' }
        : { status: 'none', approved: false };

      const reports = [];
      const seen = new Set();
      for (const subWeek of [week, shiftWeekKey(week, 1)]) {
        for (const { report, rows: rRows } of listAcceptedReports(guildId, subWeek)) {
          if (seen.has(report.id)) continue;
          seen.add(report.id);
          const kind = report.raw_extraction?.page?.activity_kind || rRows[0]?.activity_kind || 'unknown';
          const target = activityTargetWeek(subWeek, kind, report.created_at, resolveGuildDeadlineConfig(guildId));
          if (target !== week) continue;
          for (const row of rRows) {
            const byId = String(row.matched_user_id || '') === targetUserId;
            const byName = !row.matched_user_id && player?.ign_registered
              && nameSimilarity(row.name_raw || '', player.ign_registered) >= 0.86;
            if (!byId && !byName) continue;
            reports.push({
              reportId: report.id,
              submittedAt: report.created_at,
              submittedBy: report.submitted_by,
              source: report.source,
              trustLevel: report.trust_level,
              verification: report.verification || null,
              hasImage: Boolean(report.image_storage_ref),
              row,
            });
          }
        }
      }
      reports.sort((a, b) => b.submittedAt - a.submittedAt);
      return res.json({ week_key: week, player, membership, reports });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Leader-only per-player history: one row per tracked week built from ANY
  // member's screenshots, so players who never upload are still tracked.
  app.get('/api/guilds/:guildId/activity/players/:targetUserId/history', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const targetUserId = String(req.params.targetUserId);
      const limit = Math.min(52, Math.max(1, Number(req.query.weeks) || 12));
      const rows = db.prepare(`
        SELECT * FROM guild_activity_weekly
        WHERE guild_id = ? AND user_id = ?
        ORDER BY week_key DESC LIMIT ?
      `).all(guildId, targetUserId, limit) || [];
      const submitterOf = new Map();
      const ids = [...new Set(rows.flatMap((r) => { try { return JSON.parse(r.source_report_ids_json || '[]'); } catch { return []; } }))];
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const found = db.prepare(`SELECT id, submitted_by FROM guild_activity_reports WHERE guild_id = ? AND id IN (${chunk.map(() => '?').join(',')})`).all(guildId, ...chunk);
        for (const f of found) submitterOf.set(f.id, String(f.submitted_by || ''));
      }
      const weeks = rows.map((r) => {
        let reportIds = [];
        try { reportIds = JSON.parse(r.source_report_ids_json || '[]'); } catch { reportIds = []; }
        const submitters = new Set(reportIds.map((id) => submitterOf.get(id)).filter(Boolean));
        const own = submitters.has(targetUserId);
        const others = [...submitters].filter((s) => s !== targetUserId).length;
        return {
          week_key: r.week_key,
          points: r.last_week_activity ?? r.weekly_activity_table ?? null,
          rank: r.activity_rank ?? null,
          level: r.level ?? null,
          position: r.position || null,
          online_status: r.online_status || null,
          hero_realm_clears: r.hero_realm_clears ?? null,
          locked: r.consensus_status === 'locked',
          source: own ? (others ? 'own+others' : 'own') : 'others',
          own_screenshot: own,
          other_submitters: others,
          flags: (() => { try { return JSON.parse(r.consensus_flags_json || '[]'); } catch { return []; } })(),
        };
      });
      const pts = weeks.map((w) => w.points).filter((v) => Number.isFinite(v));
      const latest = weeks[0] || null;
      const prev = weeks[1] || null;
      const oldest = weeks[weeks.length - 1] || null;
      const summary = {
        weeks_tracked: weeks.length,
        avg_points: pts.length ? Math.round(pts.reduce((a, b) => a + b, 0) / pts.length) : null,
        best_points: pts.length ? Math.max(...pts) : null,
        latest_points: latest?.points ?? null,
        trend: latest && prev && Number.isFinite(latest.points) && Number.isFinite(prev.points) ? latest.points - prev.points : null,
        own_weeks: weeks.filter((w) => w.own_screenshot).length,
        recovered_weeks: weeks.filter((w) => !w.own_screenshot).length,
        level_gain: latest && oldest && Number.isFinite(latest.level) && Number.isFinite(oldest.level) ? latest.level - oldest.level : null,
        position: latest?.position || null,
        online_status: latest?.online_status || null,
        // Consecutive most-recent weeks at/below 0 points (inactivity signal).
        inactive_streak: (() => { let n = 0; for (const w of weeks) { if ((w.points ?? 0) <= 0) n++; else break; } return n; })(),
      };
      return res.json({ user_id: targetUserId, summary, weeks });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Original screenshot for verification (submitter or guild admin only).
  app.get('/api/guilds/:guildId/activity/reports/:reportId/image', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const report = getReport(req.params.reportId, req.params.guildId);
      if (!report) return deny(res, 404, 'Report not found');
      const isOwn = String(report.submitted_by || '') === String(req.user.userId);
      if (!isOwn && !isGuildAdminUser(req.user, req.params.guildId)) return deny(res, 403, 'Forbidden');
      const buffer = await readGuildActivityImage(report.image_storage_ref);
      if (!buffer) return deny(res, 404, 'Original image is not stored for this report');
      const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
      const isWebp = buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
      const isAvif = buffer.toString('ascii', 4, 12).startsWith('ftypavi');
      res.setHeader('Content-Type', isPng ? 'image/png' : isJpeg ? 'image/jpeg' : isWebp ? 'image/webp' : isAvif ? 'image/avif' : 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(buffer);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/activity/my-status', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const userId = String(req.user.userId);
      const reports = listReports(guildId, { submittedBy: userId, limit: 5 }).map((r) => ownReportView(r, [], { userId }).report);
      const cur = currentIsoWeek(guildId);
      let weekly = null;
      const savedWeeks = [];
      for (const w of [shiftWeekKey(cur, -1), cur]) {
        const own = listWeeklyRows(guildId, w, { lockedOnly: true }).find((r) => String(r.user_id) === userId);
        if (!own) continue;
        weekly = own;
        savedWeeks.push(own);
      }
      // Score for the week that is running now. The locked snapshot above is
      // the finished week the rewards are judged on; this is the newest
      // screenshot of the new week, shown as "your score this week".
      let current = null;
      try {
        if (listReports(guildId, { weekKey: cur, submittedBy: userId, status: 'accepted', limit: 1 }).length) {
          buildWeeklySnapshot(guildId, cur, { lock: false });
          current = listWeeklyRows(guildId, cur, { lockedOnly: false }).find((r) => String(r.user_id) === userId) || null;
        }
      } catch {}
      const claims = [];
      for (const campaign of listCampaigns(guildId)) {
        const roundOpen = ['open', 'distributing'].includes(campaign.status)
          && !(campaign.closes_at && Number(campaign.closes_at) < Date.now());
        // Rewards the player opted out of are simply "not ticked" again.
        claims.push(...listClaims(campaign.id, guildId, { userId })
          .filter((c) => !(c.status === 'released' && c.release_reason === 'self_withdrawn'))
          .map((c) => ({ ...c, week_key: campaign.week_key, round_open: roundOpen })));
      }
      return res.json({ reports, weekly, saved_weeks: savedWeeks, current, current_week: cur, claims, nameplate: getNameplate(userId), membership: effectiveMembership(req, guildId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/activity/weekly/build-lock', requireGuildAccess, async (req, res) => {
    try {
      const running = currentSubmissionWeek(req.params.guildId);
      let week = req.body?.weekKey || running;
      if (!parseWeekKey(week)) return res.status(400).json({ error: 'weekKey must look like 2026-W01' });
      // On Mondays the calendar is a week ahead of the week being collected.
      if (week > running) week = running;
      const stillOpen = submissionsOpen(week, req.params.guildId);
      const built = buildWeeklySnapshot(req.params.guildId, week, {
        // Locking a week that is still running made every later screenshot
        // count for nothing. It locks by itself at the deadline.
        lock: !stillOpen,
        actorId: req.user.userId,
        deadlineConfig: req.body?.deadlineConfig || {},
      });
      if (stillOpen) {
        // Clients pick the newest week in `targets` for a new reward: the
        // running one, also before the first screenshot arrives.
        const targets = (built.targets || []).filter((t) => t.week_key !== week);
        const own = (built.targets || []).find((t) => t.week_key === week) || { week_key: week, rows: 0, locked_version: null };
        return res.json({ ...built, targets: [...targets, own], still_open: true });
      }
      const savedRows = (built.targets || []).reduce((n, t) => n + (t.rows || 0), 0);
      if (!savedRows) {
        throw Object.assign(new Error(`No draft weekly rows to lock for ${week}`), { code: 'NO_DRAFT_ROWS' });
      }
      return res.json(built);
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Rewards: player-visible campaign views ----
  // A reward is judged on the points of its own week. Clients need to know
  // whether those points are saved and whether they can still be uploaded.
  function withPoints(guildId, campaigns) {
    const config = resolveGuildDeadlineConfig(guildId);
    const states = new Map();
    return campaigns.map((c) => {
      if (!c?.week_key) return c;
      if (!states.has(c.week_key)) states.set(c.week_key, getWeekPointsState(guildId, c.week_key, { config }));
      return { ...c, points: states.get(c.week_key) };
    });
  }

  app.get('/api/guilds/:guildId/rewards/campaigns', requireAuth, requireGuildMember, async (req, res) => {
    try {
      const isAdmin = isGuildAdminUser(req.user, req.params.guildId);
      // Being in the Discord server is not being in the guild: only accepted
      // guild members (and admins) see the rewards.
      const eff = effectiveMembership(req, req.params.guildId);
      if (!eff.approved) return res.json({ campaigns: [], membershipStatus: eff.status });
      // Members get the status they ask for. Ignoring it returned every
      // campaign for every request, so each reward was listed several times.
      let campaigns = listCampaigns(req.params.guildId, { weekKey: req.query.week || null, status: req.query.status || null });
      // Draft campaigns stay hidden from members whatever filter they ask for.
      if (!isAdmin) campaigns = campaigns.filter((c) => ['open', 'distributing', 'closed', 'completed', 'cancelled'].includes(c.status));
      return res.json({ campaigns: withPoints(req.params.guildId, campaigns) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/rewards/campaigns/:campaignId', requireAuth, requireGuildMember, requireApprovedMembership, async (req, res) => {
    try {
      const campaign = getCampaign(req.params.campaignId, req.params.guildId);
      if (!campaign) return deny(res, 404, 'Campaign not found');
      if (campaign.status === 'draft' && !isGuildAdminUser(req.user, req.params.guildId)) return deny(res, 404, 'Campaign not found');
      const counters = getCampaignCounters(req.params.campaignId, req.params.guildId);
      const claims = listClaims(req.params.campaignId, req.params.guildId)
        .filter((c) => isGuildAdminUser(req.user, req.params.guildId) || String(c.user_id) === String(req.user.userId) || ['reserved', 'distributed', 'received'].includes(c.status));
      const [withState] = withPoints(req.params.guildId, [counters.campaign]);
      return res.json({ ...counters, campaign: withState, claims });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims', requireAuth, requireGuildMember, requireApprovedMembership, requireCompleteProfile, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      const userId = String(req.user.userId);
      const admin = isGuildAdminUser(req.user, guildId);
      // Admin claiming without an approved membership is a manual override.
      // Old clients send no reason: store an explicit placeholder and audit it.
      let manualOverride = false;
      if (admin && !isApprovedGuildMember(guildId, userId)) {
        if (!(await verifyAdminLive(req.user, guildId))) {
          return deny(res, 403, 'You do not have permission to do that.');
        }
        manualOverride = true;
      }
      const reason = manualOverride ? (String(req.body?.reason || '').trim() || 'no reason given') : null;
      const result = claimReward({
        campaignId: req.body?.campaignId,
        itemId: req.body?.itemId,
        guildId,
        userId,
        actorId: req.user.userId,
        bypassMembership: manualOverride,
        reason,
      });
      refreshRewardAnnouncement(result?.claim?.campaign_id, guildId);
      return res.status(201).json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Admin manual claim for another player: reason required, admin right checked live.
  app.post('/api/guilds/:guildId/rewards/claims/manual', requireGuildAccess, async (req, res) => {
    try {
      const guildId = req.params.guildId;
      if (!(await verifyAdminLive(req.user, guildId))) {
        return deny(res, 403, 'You do not have permission to do that.');
      }
      const userId = String(req.body?.userId || '').trim();
      if (!userId) return res.status(400).json({ error: 'userId is required' });
      const reason = String(req.body?.reason || '').trim();
      if (!reason) return res.status(400).json({ error: 'A reason is required for a manual claim.' });
      const result = claimReward({
        campaignId: req.body?.campaignId,
        itemId: req.body?.itemId,
        guildId,
        userId,
        actorId: req.user.userId,
        bypassMembership: true,
        reason,
      });
      refreshRewardAnnouncement(result?.claim?.campaign_id, guildId);
      return res.status(201).json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims/:claimId/confirm-received', requireAuth, requireGuildMember, requireApprovedMembership, async (req, res) => {
    try {
      const claim = confirmReceived(req.params.claimId, req.params.guildId, String(req.user.userId));
      refreshRewardAnnouncement(claim.campaign_id, req.params.guildId);
      return res.json({ claim });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Player opts out of a reward they ticked, even when they qualify.
  app.post('/api/guilds/:guildId/rewards/claims/:claimId/withdraw', requireAuth, requireGuildMember, requireApprovedMembership, async (req, res) => {
    try {
      const result = withdrawClaim(req.params.claimId, req.params.guildId, String(req.user.userId));
      refreshRewardAnnouncement(result?.claim?.campaign_id, req.params.guildId);
      return res.json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims/:claimId/confirm-promotion', requireAuth, requireGuildMember, requireApprovedMembership, async (req, res) => {
    try {
      const claim = confirmPromotion(req.params.claimId, req.params.guildId, String(req.user.userId));
      refreshRewardAnnouncement(claim.campaign_id, req.params.guildId);
      return res.json({ claim });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Rewards: admin management ----
  app.post('/api/guilds/:guildId/rewards/campaigns', requireGuildAccess, async (req, res) => {
    try {
      const campaign = createCampaign(req.params.guildId, req.body || {}, req.user.userId, 'admin');
      return res.status(201).json({ campaign, items: listRewardItems(campaign.id, req.params.guildId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Live "N members qualify" preview for the reward form. Read-only.
  app.post('/api/guilds/:guildId/rewards/preview-eligible', requireGuildAccess, async (req, res) => {
    try {
      const v = validateCriteria(req.body?.criteria);
      if (!v.valid) return res.status(400).json({ error: v.errors.join('; ') });
      const { week, rows } = resolveWeekRows(req.params.guildId, req.body?.weekKey || null);
      const matched = (rows || []).filter((r) => r.user_id);
      return res.json({ eligible: countEligible(v.normalized, matched), total: matched.length, week });
    } catch (err) {
      return sendError(res, err);
    }
  });

  // Event start/end of a reward round. Guild rewards only: same campaign
  // window is shared by every reward in it.
  app.patch('/api/guilds/:guildId/rewards/campaigns/:campaignId', requireGuildAccess, async (req, res) => {
    try {
      const campaign = updateCampaign(req.params.campaignId, req.params.guildId, req.body || {}, req.user.userId, 'admin');
      refreshRewardAnnouncement(campaign.id, req.params.guildId);
      return res.json({ campaign });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/campaigns/:campaignId/open', requireGuildAccess, async (req, res) => {
    try {
      const campaign = openCampaign(req.params.campaignId, req.params.guildId, req.user.userId, 'admin');
      refreshRewardAnnouncement(campaign.id, req.params.guildId);
      return res.json({ campaign });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/campaigns/:campaignId/items', requireGuildAccess, async (req, res) => {
    try {
      const item = addRewardItem(req.params.campaignId, req.params.guildId, req.body || {}, req.user.userId, 'admin');
      refreshRewardAnnouncement(item.campaign_id, req.params.guildId);
      return res.status(201).json({ item });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.patch('/api/guilds/:guildId/rewards/campaigns/:campaignId/items/:itemId', requireGuildAccess, async (req, res) => {
    try {
      const item = updateRewardItem(req.params.itemId, req.params.guildId, req.body || {}, req.user.userId, 'admin');
      refreshRewardAnnouncement(item.campaign_id, req.params.guildId);
      return res.json({ item });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.delete('/api/guilds/:guildId/rewards/campaigns/:campaignId/items/:itemId', requireGuildAccess, async (req, res) => {
    try {
      const result = deleteRewardItem(req.params.itemId, req.params.guildId, req.user.userId, 'admin');
      refreshRewardAnnouncement(req.params.campaignId, req.params.guildId);
      return res.json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/clear-all', requireGuildAccess, async (req, res) => {
    try {
      // Destructive: bot owner, or the Discord server owner live-checked.
      let allowed = req.user.role === 'owner';
      if (!allowed && req.user.role === 'server_admin') {
        const client = getClientInstance ? getClientInstance() : null;
        const guild = client?.guilds?.cache?.get?.(String(req.params.guildId))
          || await client?.guilds?.fetch?.(String(req.params.guildId)).catch(() => null);
        allowed = Boolean(guild && String(guild.ownerId || '') === String(req.user.userId));
      }
      if (!allowed) return res.status(403).json({ error: 'Only the bot owner or the Discord server owner can clear all rewards data.' });
      const counts = clearGuildRewardData(req.params.guildId, req.user.userId, 'admin');
      return res.json({ cleared: counts });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/campaigns/:campaignId/announce', requireGuildAccess, async (req, res) => {
    try {
      const client = getClientInstance ? getClientInstance() : null;
      if (!client || client.isDummy) {
        return res.status(503).json({ error: 'Discord bot is not connected in this environment; announcement unavailable.' });
      }
      const channelId = String(req.body?.channelId || '');
      if (!channelId) return res.status(400).json({ error: 'channelId is required' });
      const payload = buildAnnouncementPayloadForCampaign(req.params.campaignId, req.params.guildId);
      if (!payload) return deny(res, 404, 'Campaign not found');
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased()) return res.status(400).json({ error: 'Channel is not text-based or not found' });
      if (String(channel.guildId || channel.guild?.id || '') !== String(req.params.guildId)) {
        return res.status(400).json({ error: 'Channel does not belong to this server.' });
      }
      const msg = await channel.send(payload);
      recordAnnouncementMessage(req.params.campaignId, req.params.guildId, channel.id, msg.id);
      return res.json({ success: true, channelId: channel.id, messageId: msg.id });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims/:claimId/distribute', requireGuildAccess, async (req, res) => {
    try {
      const claim = markDistributed(req.params.claimId, req.params.guildId, req.user.userId, 'admin');
      refreshRewardAnnouncement(claim.campaign_id, req.params.guildId);
      return res.json({ claim });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims/:claimId/undistribute', requireGuildAccess, async (req, res) => {
    try {
      const claim = undoDistributed(req.params.claimId, req.params.guildId, req.user.userId, 'admin');
      refreshRewardAnnouncement(claim.campaign_id, req.params.guildId);
      return res.json({ claim });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/claims/:claimId/release', requireGuildAccess, async (req, res) => {
    try {
      const result = releaseClaim(req.params.claimId, req.params.guildId, req.user.userId, 'admin', {
        reason: req.body?.reason || null,
        disqualify: Boolean(req.body?.disqualify),
      });
      refreshRewardAnnouncement(result?.claim?.campaign_id, req.params.guildId);
      return res.json(result);
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.get('/api/guilds/:guildId/rewards/campaigns/:campaignId/export.csv', requireGuildAccess, async (req, res) => {
    try {
      const csv = exportClaimsCsv(req.params.campaignId, req.params.guildId);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="reward-claims-${req.params.campaignId}.csv"`);
      return res.send(csv);
    } catch (err) {
      return sendError(res, err);
    }
  });

  // ---- Schedules (admin) ----
  app.get('/api/guilds/:guildId/rewards/schedules', requireGuildAccess, async (req, res) => {
    try {
      const schedules = listSchedules(req.params.guildId);
      return res.json({
        schedules: schedules.map((s) => ({ ...s, items: listScheduleItems(s.id, req.params.guildId) })),
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/schedules', requireGuildAccess, async (req, res) => {
    try {
      const schedule = createSchedule(req.params.guildId, req.body || {}, req.user.userId, 'admin');
      return res.status(201).json({ schedule, items: listScheduleItems(schedule.id, req.params.guildId) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.patch('/api/guilds/:guildId/rewards/schedules/:scheduleId', requireGuildAccess, async (req, res) => {
    try {
      const schedule = updateSchedule(req.params.scheduleId, req.params.guildId, req.body || {}, req.user.userId, 'admin');
      return res.json({ schedule });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.delete('/api/guilds/:guildId/rewards/schedules/:scheduleId', requireGuildAccess, async (req, res) => {
    try {
      return res.json(deleteSchedule(req.params.scheduleId, req.params.guildId, req.user.userId, 'admin'));
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/schedules/:scheduleId/toggle', requireGuildAccess, async (req, res) => {
    try {
      const schedule = setScheduleEnabled(req.params.scheduleId, req.params.guildId, Boolean(req.body?.enabled), req.user.userId, 'admin');
      return res.json({ schedule });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.put('/api/guilds/:guildId/rewards/schedules/:scheduleId/items', requireGuildAccess, async (req, res) => {
    try {
      const items = replaceScheduleItems(req.params.scheduleId, req.params.guildId, req.body?.items || [], req.user.userId, 'admin');
      return res.json({ items });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/schedules/:scheduleId/generate', requireGuildAccess, async (req, res) => {
    try {
      let reason = null;
      const generated = generateCampaignsForSchedule(req.params.scheduleId, req.params.guildId, { onSkip: (r) => { reason = r; } });
      return res.json({ generated, ...(reason ? { reason, message: NO_ROUND_REASONS[reason] } : {}) });
    } catch (err) {
      return sendError(res, err);
    }
  });

  app.post('/api/guilds/:guildId/rewards/scheduler/run', requireGuildAccess, async (req, res) => {
    try {
      const generated = [];
      for (const s of listSchedules(req.params.guildId).filter((x) => x.enabled)) {
        generated.push(...generateCampaignsForSchedule(s.id, req.params.guildId, {}));
      }
      return res.json({ generated });
    } catch (err) {
      return sendError(res, err);
    }
  });
}
