import { $, api, State, toast, openOverlay } from '../core.js';
import { escapeHtml } from '../js/render-safe.js';
import { sortNewestFirst, sortSoonestFirst, campaignTimeMs } from './dateSort.js';
import {
  TIPS_SEEN_KEY, CHECKING_STAGES, rewardProblems, unresolvedOwnRows,
  canConfirmReport, pointsLabelForRow, rewardStepperStates, REWARD_STEPS,
  submissionWeekKeyAt,
} from './rewardsFlow.js?v=20261214-47';
import {
  savePendingReport, readPendingReport, clearPendingReport,
  saveDraft, readDraft, deleteDraft,
  enqueueUpload, listQueued, removeQueued,
} from './rewardsOfflineStore.js';
import {
  weekRangeText, rowForWeek, earlierRow, pointsOfRow, hasOpenRoundClaim, roundInfo, pastClaimText,
} from '../js/reward-week.js';

// Guild Rewards SPA page. Simple player flow first (upload -> confirm ->
// reserve), leader tools collapsed at the bottom. Identity (IGN + UID)
// comes from the user's registered nameplate profile - never re-asked
// when a nameplate exists.

let renderToken = 0;

// G11: one listener for the whole module; the active render swaps the handler.
let onlineRetry = null;
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    try { onlineRetry?.(); } catch {}
  });
}

function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function currentRouteValue() {
  const bodyPage = typeof document !== 'undefined' ? document.body?.dataset?.page : '';
  return String(bodyPage || State.currentPage || '');
}

function routeStill(page) {
  return !page || currentRouteValue() === page;
}

// Client-side mirror of server criteria, used only to list rewards this
// user qualifies for. Server re-checks on claim.

function cycleDeadlineInstant(weekday, timeStr, repeat, interval) {
  const [hh, mm] = String(timeStr || '15:00').split(':').map((x) => Number.parseInt(x, 10));
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  let cand = new Date(monday.getTime() + (((weekday + 6) % 7) * 86400000) + ((hh || 20) * 3600000) + ((mm || 30) * 60000));
  if (cand.getTime() <= now.getTime()) {
    if (repeat === 'month') cand.setUTCMonth(cand.getUTCMonth() + interval);
    else cand = new Date(cand.getTime() + interval * 7 * 86400000);
  }
  return cand;
}

// First generated repeat opens on the next Tuesday 00:00 UTC (tomorrow when
// today is Monday, next week when today is Tuesday).
function nextRepeatCycleStart(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = now.getUTCDay(); // 0 Sun, 1 Mon, 2 Tue
  let delta;
  if (day === 1) delta = 1;
  else if (day === 2) delta = 7;
  else delta = ((9 - day) % 7) || 7;
  start.setUTCDate(start.getUTCDate() + delta);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export function evaluateLocalCriteria(criteria, row) {
  if (!criteria?.conditions?.length || !row) return false;
  const val = (field) => {
    if (row[field] !== undefined && row[field] !== null) return row[field];
    if (field === 'last_week_activity' && row.weekly_activity_table != null) return row.weekly_activity_table;
    if (field === 'weekly_activity_table' && row.last_week_activity != null) return row.last_week_activity;
    if (row.card && row.card[field] !== undefined) return row.card[field];
    return null;
  };
  const passOne = (cond) => {
    const actual = val(cond.field);
    if (actual === null || actual === undefined) return false;
    if (cond.op === 'in') return Array.isArray(cond.value) && cond.value.map(String).includes(String(actual));
    if (cond.op === '=') return String(actual) === String(cond.value);
    const a = Number(actual);
    const e = Number(cond.value);
    if (!Number.isFinite(a) || !Number.isFinite(e)) return false;
    if (cond.op === '>=') return a >= e;
    if (cond.op === '<=') return a <= e;
    if (cond.op === '>') return a > e;
    if (cond.op === '<') return a < e;
    return false;
  };
  return criteria.logic === 'OR' ? criteria.conditions.some(passOne) : criteria.conditions.every(passOne);
}

export function criteriaText(c) {
  if (!c || !c.conditions) return '';
  const NAMES = { last_week_activity: 'points', weekly_activity_table: 'points', hero_realm_clears: 'hero clears', level: 'level', activity_rank: 'rank' };
  return c.conditions.map((x) => {
    const val = Array.isArray(x.value) ? x.value.join(', ') : x.value;
    const label = NAMES[x.field] || String(x.field).replace(/_/g, ' ');
    if (x.op === '>=') return `${Number(val).toLocaleString()} ${label}`;
    if (x.op === '<=') return `at most ${Number(val).toLocaleString()} ${label}`;
    return `${label} ${x.op} ${val}`;
  }).join(c.logic === 'OR' ? ' or ' : ' + ');
}

// Shrink the screenshot before upload: same pixels, WebP q0.9 (about 85% smaller
// than PNG, numbers read identically). Falls back to the original on any problem.
async function compressScreenshot(file) {
  try {
    if (!file || !/^image\/(png|jpeg|bmp)$/.test(file.type) || file.size < 200 * 1024) return file;
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    if (!blob || blob.type !== 'image/webp' || blob.size >= file.size * 0.9) return file;
    return new File([blob], String(file.name || 'screenshot').replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' });
  } catch {
    return file;
  }
}

export async function renderGuildRewards() {
  const container = $('page-content');
  if (!container) return;
  const token = ++renderToken;
  const pageAtRender = currentRouteValue();
  const stillActive = () => token === renderToken && routeStill(pageAtRender);
  // R2/R3 local state: picked file is held client-side only until Send.
  let pickedFile = null;
  let pickedPreviewUrl = '';
  let showTipsNow = false;
  let checkStage = 0;
  // R4/G9/G11 resume state: an offline Send waits here; a timed-out poll
  // becomes a retryable error instead of a silent loss.
  let queuedUpload = null;
  let resumeError = '';
  let restoringUpload = false;
  container.innerHTML = '<div class="loading-spinner-wrap"><div class="loading-spinner"></div><p>Loading weekly rewards…</p></div>';

  const isAdmin = State.user?.role === 'owner' || State.user?.role === 'server_admin';
  // Me > guild-rewards is the member view. Leader tools live only under
  // Manage > Rewards (manage-rewards), which opens them straight away.
  const manageMode = isAdmin && String(document.body?.dataset?.page || '').startsWith('manage-');

  const [nameplateRes, guilds, guildsRes] = await Promise.all([
    api('/api/guild-rewards/nameplate'),
    isAdmin ? api('/api/my-guilds') : null,
    api('/api/guild-rewards/my-guilds'),
  ]);
  if (!stillActive()) return;
  let nameplate = nameplateRes?.nameplate || { ign: null, uid: null };
  let guildOptions = Array.isArray(guilds) ? guilds : [];

  // Guild first: resolve the user's single main guild before anything else.
  const userGuilds = Array.isArray(guildsRes?.guilds) ? guildsRes.guilds : [];
  const serverMain = guildsRes?.mainGuildId || null;
  if (isAdmin && !guildOptions.length) guildOptions = userGuilds;

  const urlGuild = new URLSearchParams(location.search).get('guild') || '';
  // Manage > Rewards follows the Manage server switcher, never the player's own main guild.
  const switcherGuild = manageMode ? String(State.currentGuildId || localStorage.getItem('moonstomper_guild') || '') : '';
  const managedPick = switcherGuild && guildOptions.some((g) => String(g.id) === switcherGuild) ? switcherGuild : '';
  let guildId = urlGuild || managedPick || guildsRes?.resolvedMainGuildId || serverMain || State.currentGuildId || localStorage.getItem('moonstomper_guild') || '';
  if (guildId && !urlGuild && userGuilds.length && !userGuilds.some((g) => g.id === String(guildId))) guildId = '';
  if (!guildId && (guildsRes?.approvedGuildIds || []).length === 1) {
    guildId = guildsRes.approvedGuildIds[0];
    State.currentGuildId = guildId;
    localStorage.setItem('moonstomper_guild', guildId);
    api('/api/guild-rewards/main-guild', { method: 'POST', body: JSON.stringify({ guildId }) });
  }
  if (isAdmin && guildOptions.length && !guildOptions.some((g) => g.id === guildId)) {
    guildId = guildOptions[0].id;
    State.currentGuildId = guildId;
  }
  if (guildId) State.currentGuildId = guildId;

  // R1 stepper (always visible) + R2 tips checklist, shared by both branches.
  const stepperHtml = (states) => `<ol class="ds-stepper" aria-label="Progress" style="margin:0 0 16px;">${REWARD_STEPS.map((label, i) => {
    const st = states[i] || 'todo';
    const cls = st === 'done' ? 'done' : st === 'cur' ? 'cur' : st === 'blocked' ? 'is-blocked' : '';
    return `<li class="${cls}"${st === 'cur' ? ' aria-current="step"' : ''}><span class="ds-stepper__num">${st === 'done' ? '✓' : i + 1}</span>${escapeHtml(label)}</li>`;
  }).join('')}</ol>`;
  const tipsHtml = () => `<div class="card" id="gr-tips" style="margin-bottom:12px;">
      <h3 class="card-header-title">Prepare your screenshot</h3>
      <p style="color:var(--text-muted);font-size:13px;">Most rejected uploads break one of these. It takes 10 seconds to check.</p>
      <ul style="margin:8px 0;padding-left:18px;font-size:14px;">
        <li><b>Full screen.</b> Don't crop or zoom.</li>
        <li>Open the in-game <b>Guild Roster</b> page — the list with activity points.</li>
        <li>On <b>Monday before 15:00 UTC</b>, upload <b>Last Week's Activity</b> (today's Weekly Activity has already reset). Tuesday–Sunday, use <b>Weekly Activity</b>.</li>
        <li>Your <b>name must be visible</b> in the list.</li>
        <li>One screenshot per week is enough.</li>
      </ul>
      <button class="btn btn-primary" type="button" id="gr-tips-gotit" style="width:100%;padding:12px;">Got it, choose screenshot</button>
      <p style="color:var(--text-muted);font-size:12px;margin:8px 0 0;">We'll remember this. Find tips again with <b>Screenshot tips</b> on the upload screen.</p>
    </div>`;
  const wireTips = () => {
    $('gr-tips-gotit')?.addEventListener('click', () => {
      try { localStorage.setItem(TIPS_SEEN_KEY, '1'); } catch {}
      showTipsNow = false;
      renderScore();
      openFilePicker();
    });
  };

  // Step 1 first: if the player hasn't saved both their IGN and 10-digit UID yet,
  // show profile setup first (inline + other options below) instead of letting
  // them pick a guild or browse rewards only to wonder why upload is locked.
  if (!manageMode && (!nameplate.ign || !nameplate.uid)) {
    const missingLabel = !nameplate.ign && !nameplate.uid
      ? 'in-game name (IGN) and 10-digit UID'
      : !nameplate.ign ? 'in-game name (IGN)' : '10-digit UID';
    const curIgn = String(nameplate.ign || State.user?.game_username || '').trim();
    const curUid = String(nameplate.uid || State.user?.game_uid || '').trim();
    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="mp-page-title sr-only">Weekly rewards</h2>
          <p class="mp-page-sub">Complete your player profile before uploading screenshots.</p>
        </div>
        <div class="page-header-actions">
          ${isAdmin && guildId ? '<button class="btn btn-secondary" id="gr-manage-shortcut" type="button">Open Manage &gt; Rewards</button>' : ''}
        </div>
      </div>
      <div class="card mp-narrow-card">
        <h3 class="card-header-title">Set up your player profile first</h3>
        <p class="mp-muted-copy">
          You need your <b>${escapeHtml(missingLabel)}</b> saved so we can match your weekly screenshot to your account.
          Once saved, you can join your guild and upload screenshots right here.
        </p>
        <form id="gr-inline-profile-form">
          <label class="mp-field-label">
            <span class="mp-field-title">In-game name (IGN)</span>
            <input id="gr-profile-ign" class="input" type="text" maxlength="32" value="${escapeHtml(curIgn)}" placeholder="Exact name shown in Guild Members" autocomplete="nickname" required>
            <span class="mp-field-help">Must match your name in your weekly screenshot.</span>
          </label>
          <label class="mp-field-label">
            <span class="mp-field-title">In-game UID (10 digits)</span>
            <input id="gr-profile-uid" class="input" type="text" inputmode="numeric" maxlength="10" value="${escapeHtml(curUid)}" placeholder="e.g. 0019608928" required>
            <span class="mp-field-help">10 digits, numbers only (bottom-left of your game screen or profile card).</span>
          </label>
          <p id="gr-profile-err" class="field-error" hidden></p>
          <button class="btn btn-primary mp-btn-full" id="gr-profile-save" type="submit">Save &amp; continue</button>
        </form>
        <div class="mp-alt-options">
          <p class="mp-alt-title">Other options</p>
          <div class="mp-btn-wrap">
            <button class="btn btn-secondary" type="button" id="gr-goto-profile">Open full player card</button>
            <button class="btn btn-ghost" type="button" id="gr-profile-refresh">Already updated? Refresh</button>
          </div>
        </div>
      </div>`;
    $('gr-manage-shortcut')?.addEventListener('click', () => window.navigate?.('manage-rewards'));
    $('gr-goto-profile')?.addEventListener('click', () => window.navigate?.('user-profile'));
    $('gr-profile-refresh')?.addEventListener('click', () => renderGuildRewards());
    $('gr-inline-profile-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const ign = String($('gr-profile-ign')?.value || '').trim();
      const uid = String($('gr-profile-uid')?.value || '').trim();
      const errEl = $('gr-profile-err');
      const saveBtn = $('gr-profile-save');
      const showErr = (msg) => {
        if (!errEl) return;
        errEl.textContent = msg;
        errEl.hidden = false;
      };
      if (!ign) { showErr('Enter your in-game name.'); $('gr-profile-ign')?.focus(); return; }
      if (!/^\d{10}$/.test(uid)) { showErr('UID must be exactly 10 digits (numbers only).'); $('gr-profile-uid')?.focus(); return; }
      if (errEl) errEl.hidden = true;
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
      const res = await api('/api/user/profile/update', {
        method: 'POST',
        body: JSON.stringify({ game_username: ign, game_uid: uid }),
      });
      if (!res || res.error) {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save & continue'; }
        showErr(res?.error || 'Could not save your profile. Try again.');
        return;
      }
      if (State.user) { State.user.game_username = ign; State.user.game_uid = uid; }
      toast('Profile saved! Continuing to Weekly rewards…', 'success');
      if (routeStill(pageAtRender)) renderGuildRewards();
    });
    return;
  }

  // No guild selected yet: guild picker is the whole page until one is chosen.
  if (!guildId) {
    const approvedGuilds = userGuilds.filter((g) => g.approved);
    const joinedNotAccepted = userGuilds.filter((g) => !g.approved && g.joined);
    const notJoined = userGuilds.filter((g) => !g.approved && !g.joined);
    // R1: detected guilds first, searchable by name; raw ID stays as a fallback.
    const pickButtonsHtml = (filter) => {
      const q = String(filter || '').trim().toLowerCase();
      const match = (g) => !q || String(g.name || '').toLowerCase().includes(q);
      const row = (g, desc, btnLabel) =>
        `<div class="gr-joinrow mp-gr-pickrow">
          <div class="mp-gr-pickmain">
            <span class="mp-guild-name">${escapeHtml(g.name)}</span>
            ${desc ? `<span class="mp-field-help">${escapeHtml(desc)}</span>` : ''}
          </div>
          <button class="btn btn-secondary btn-sm mp-gr-rowbtn" type="button" data-gr-pick="${escapeHtml(g.id)}">${escapeHtml(btnLabel)}</button>
        </div>`;
      const sections = [
        [approvedGuilds, 'Accepted guilds', (g) => row(g, g.acceptedViaLeader ? 'You lead this guild' : 'Accepted', 'Choose')],
        [joinedNotAccepted, 'In the Discord server — not accepted yet', (g) => row(g, 'Needs leader approval', 'Choose')],
        [notJoined, 'More guilds', (g) => row(g, 'Not joined yet', 'Choose')],
      ].filter(([list]) => list.some(match)).map(([list, heading, renderRow]) =>
        `<p class="mp-gr-section-label">${heading}</p><div class="gr-joinlist">` + list.filter(match).map(renderRow).join('') + '</div>');
      if (sections.length) return sections.join('');
      return q
        ? '<p class="mp-muted-copy">No guilds match that name. Check the spelling, or ask your guild leader for the exact name.</p>'
        : '<p class="mp-muted-copy">No guilds found automatically. Paste your Guild ID below.</p>';
    };
    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="mp-page-title sr-only">Weekly rewards</h2>
          <p class="mp-page-sub">Upload your weekly screenshot to earn this week's rewards.</p>
        </div>
        <div class="page-header-actions">
        </div>
      </div>
      ${stepperHtml(['cur', 'todo', 'todo', 'todo'])}
      <div class="card">
        <h3 class="card-header-title">Find your guild</h3>
        <p class="mp-muted-copy">Search by name. An admin approves new members, usually within a day. This becomes your main guild.</p>
        <label class="mp-field-label">Guild name
          <input id="gr-guild-search" class="input" type="search" placeholder="Search guilds by name" autocomplete="off" aria-describedby="gr-guild-search-help">
          <span id="gr-guild-search-help" class="mp-field-help">Not sure? Ask your guild leader for the exact name.</span>
        </label>
        <div id="gr-guild-list">${pickButtonsHtml('')}</div>
        <div class="mp-gr-manual">
          <label class="mp-field-label">Guild ID
            <input id="gr-guild-input2" class="input" type="text" inputmode="numeric" placeholder="Paste guild ID" aria-describedby="gr-guild-id-help">
            <span id="gr-guild-id-help" class="mp-field-help">No guild in the list? Paste its numeric Guild ID instead.</span>
          </label>
          <p id="gr-guild-manual-err" role="alert" class="field-error" hidden>Enter a guild ID to continue.</p>
          <button class="btn btn-primary mp-btn-full" id="gr-guild-manual" type="button">Continue with this guild</button>
        </div>
      </div>`;
    const selectMain = async (id) => {
      guildId = String(id);
      State.currentGuildId = guildId;
      localStorage.setItem('moonstomper_guild', guildId);
      localStorage.setItem('gr_guild_id', guildId);
      await api('/api/guild-rewards/main-guild', { method: 'POST', body: JSON.stringify({ guildId }) });
      if (routeStill(pageAtRender)) renderGuildRewards();
    };
    const wirePicks = () => {
      container.querySelectorAll('[data-gr-pick]').forEach((b) => {
        b.addEventListener('click', () => selectMain(b.getAttribute('data-gr-pick')));
      });
    };
    wirePicks();
    $('gr-guild-search')?.addEventListener('input', (e) => {
      const host = $('gr-guild-list');
      if (host) host.innerHTML = pickButtonsHtml(e.target.value);
      wirePicks();
    });
    $('gr-guild-manual')?.addEventListener('click', () => {
      const inp = $('gr-guild-input2');
      const err = $('gr-guild-manual-err');
      const v = inp?.value.trim();
      if (!v) {
        if (err) err.hidden = false;
        try { inp?.focus(); } catch {}
        return;
      }
      if (err) err.hidden = true;
      selectMain(v);
    });
    $('gr-guild-input2')?.addEventListener('input', (e) => {
      const err = $('gr-guild-manual-err');
      if (err && String(e.target.value || '').trim()) err.hidden = true;
    });
    return;
  }

  const membershipRes = await api(`/api/guilds/${encodeURIComponent(guildId)}/activity/membership`);
  if (!stillActive()) return;
  const membership = membershipRes?.membership || { status: 'none' };
  const isApproved = Boolean(membership.implicit || membership.status === 'approved');

  const currentGuildName = userGuilds.find((g) => g.id === String(guildId))?.name
    || guildOptions.find((g) => g.id === guildId)?.name
    || `•••${String(guildId).slice(-4)}`;
  const guildPicker = `<span id="gr-guild-chip" class="mp-gr-guild-chip">Guild: ${escapeHtml(currentGuildName)}</span>
    <button class="btn btn-secondary btn-sm" id="gr-guild-change" type="button">Change guild</button>`;

  container.innerHTML = `
    <div class="page-header mp-gr-header">
      <div>
        <h2 class="mp-page-title sr-only">Weekly rewards</h2>
        <p id="gr-week-close" class="mp-gr-deadline">Loading week close…</p>
      </div>
      <div class="mp-gr-header-actions">
        ${guildPicker}
        ${isAdmin && !manageMode ? '<button class="btn btn-secondary btn-sm" id="gr-manage-btn" type="button">Open Manage &gt; Rewards</button>' : ''}
      </div>
    </div>

    <div id="gr-steps"></div>

    <div class="gr-layout">
      <div class="card">
        <h3 class="card-header-title">Your score</h3>
        <div id="gr-score-body"><p class="mp-muted-copy">Loading…</p></div>
      </div>

      <div class="card">
        <h3 class="card-header-title">Rewards</h3>
        <div id="gr-campaigns"><p class="mp-muted-copy">Loading rewards…</p></div>
      </div>
    </div>
    <input id="gr-file-persistent" type="file" accept="image/*" style="position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;" aria-hidden="true" tabindex="-1">
`;
  wireFileInput();

  const base = () => `/api/guilds/${encodeURIComponent(guildId)}`;
  let myClaims = [];
  let myStatus = null;

  // ---- Card 1: Your score (single-state machine) ----
  let scoreReport = null;
  let pollCancelled = false;
  let scoreRows = [];
  let scoreLoadFailed = false;
  let scoreErrorMsg = null;
  let ocrModuleRef = null;
  let latestAcceptedReport = null;
  let latestAcceptedRows = [];
  let membershipPollTimer = null;

  async function loadWeekClose() {
    const el = $('gr-week-close');
    if (!el || !guildId) return;
    const data = await api(`${base()}/activity/deadline`, { cache: false });
    if (!stillActive() || !el.isConnected) return;
    if (!data?.closesAt) {
      el.innerHTML = 'Couldn\'t load week close time. <button class="btn btn-sm btn-secondary" type="button" id="gr-week-close-retry">Retry</button>';
      $('gr-week-close-retry')?.addEventListener('click', loadWeekClose);
      return;
    }
    const when = new Date(data.closesAt).toLocaleString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
    el.textContent = `This week closes ${when}`;
  }

  const runningWeek = () => myStatus?.current_week || submissionWeekKeyAt();
  // The player's own points for one week, never another week's.
  function ownRowForWeek(week) {
    const saved = rowForWeek(myStatus, week);
    if (saved) return saved;
    const accepted = scoreReport?.status === 'accepted' ? scoreReport : latestAcceptedReport;
    if (!accepted || accepted.week_key !== week) return null;
    return ownRowFrom(accepted === scoreReport ? scoreRows : latestAcceptedRows);
  }

  function ownRowFrom(rows) {
    const ignLower = String(nameplate.ign || '').trim().toLowerCase();
    if (!ignLower) return null;
    return (rows || []).find((r) => r.matched_name && r.matched_name.toLowerCase() === ignLower)
      || (rows || []).find((r) => r.name_raw && r.name_raw.toLowerCase() === ignLower)
      || null;
  }

  // Players only ever see their own result: verification + their own points.
  // Everything else read from the screenshot stays on the server.
  // R3: problems with fixes come from rewardsFlow.js (shared reason map).

  function renderReportInto(report, rows) {
    const box = $('gr-report');
    if (!box) return;
    const v = report.verification || {};
    const mine = ownRowFrom(rows);
    const myPts = mine ? (mine.last_week_activity != null ? mine.last_week_activity : mine.weekly_activity_table) : null;
    const problems = rewardProblems(report, rows, nameplate.ign);
    const unresolved = unresolvedOwnRows(rows, nameplate.ign);
    const verified = v.status === 'verified' || (v.status === 'partial' && mine);
    const title = report.status === 'accepted' ? 'Screenshot confirmed.'
      : report.status === 'rejected' ? 'This screenshot could not be used.'
        : 'Check your result';
    let html = `<div style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-top:12px;"><b>${escapeHtml(title)}</b>`;
    if (verified && mine && !problems.length) {
      html += `<p style="margin:8px 0;color:var(--success);font-size:14px;">✓ Verified: ${escapeHtml(nameplate.ign || '')}${v.extracted_uid ? ` · UID ${escapeHtml(v.extracted_uid)}` : ''}</p>
        <p style="margin:4px 0;color:var(--text-muted);">Your score (${escapeHtml(pointsLabelForRow(mine))})</p>
        <p style="font-size:40px;line-height:1.1;margin:0 0 8px;"><b>${escapeHtml(myPts != null ? Number(myPts).toLocaleString() : '-')}</b></p>`;
    } else if (problems.length) {
      html += `<ul style="margin:8px 0;padding-left:18px;color:var(--warning);font-size:13px;">${problems.map((x) => `<li><b>${escapeHtml(x.title)}</b> ${escapeHtml(x.fix)}</li>`).join('')}</ul>`;
    }
    // R3 inline name resolver: only own rows are ever returned by the
    // server, so the fix posts the corrected name for that row index.
    if (unresolved.length && ['awaiting_confirm', 'flagged'].includes(report.status)) {
      html += unresolved.map(({ row, rowIndex }) => `<div style="margin-top:10px;">
        <label style="display:block;font-size:13px;">Which row is you? We read "${escapeHtml(row.name_raw || '')}" — correct the name:
          <input class="input" type="text" data-gr-resolve-input="${rowIndex}" value="${escapeHtml(row.name_raw || '')}" style="width:100%;margin-top:4px;">
        </label>
        <button class="btn btn-secondary" type="button" data-gr-resolve="${rowIndex}" style="margin-top:6px;padding:10px;">Fix my name</button>
      </div>`).join('');
    }
    if (report.status === 'awaiting_confirm' || report.status === 'flagged') {
      const canConfirm = canConfirmReport(report, rows, nameplate.ign);
      html += `${canConfirm ? '' : '<p style="color:var(--warning);font-size:13px;margin:10px 0 0;">Fix the problem above first — Confirm unlocks when your result is clean.</p>'}<div class="gr-btnrow" style="margin-top:10px;">
        <button class="btn btn-primary" id="gr-confirm-report" type="button" style="flex:1;padding:12px;"${canConfirm ? '' : ' disabled'}>Correct, submit</button>
        <button class="btn btn-secondary" type="button" id="gr-upload-again" style="flex:1;padding:12px;">Upload again</button>
      </div>`;
    }
    html += '</div>';
    box.innerHTML = html;
    box.querySelectorAll('[data-gr-resolve]').forEach((b) => b.addEventListener('click', async () => {
      const rowIndex = b.getAttribute('data-gr-resolve');
      const input = box.querySelector(`[data-gr-resolve-input="${rowIndex}"]`);
      const name = String(input?.value || '').trim();
      if (!name) { toast('Type your in-game name as shown in the screenshot.', 'warning'); return; }
      b.disabled = true;
      const res = await api(`${base()}/activity/reports/${encodeURIComponent(report.id)}/rows/${encodeURIComponent(rowIndex)}/resolve`, { method: 'POST', body: JSON.stringify({ name }) });
      if (!res) { b.disabled = false; return; }
      toast('Name fixed. Checking your result again.', 'success');
      const detail = await api(`${base()}/activity/reports/${encodeURIComponent(report.id)}`, { cache: false });
      if (detail?.report) { scoreReport = detail.report; scoreRows = detail.rows || []; renderScore(); }
    }));

    $('gr-confirm-report')?.addEventListener('click', async () => {
      const res = await api(`${base()}/activity/reports/${encodeURIComponent(report.id)}/confirm`, { method: 'POST', body: JSON.stringify({}) });
      if (res) {
        scoreReport = { ...report, status: 'accepted' };
        toast('Done. Your screenshot is saved for this week.', 'success');
        renderScore();
        loadMyStatus();
      }
    });
    $('gr-upload-again')?.addEventListener('click', () => {
      openFilePicker();
    });
  }

  let hasScoreNow = false;
  function storePick(f) {
    if (!f) return;
    pickedFile = f;
    scoreReport = null;
    scoreRows = [];
    resumeError = '';
    // A new pick supersedes the queued upload and any failed-load state so
    // its preview and Send button are visible right away.
    scoreLoadFailed = false;
    if (queuedUpload) {
      const old = queuedUpload;
      queuedUpload = null;
      try { Promise.resolve(removeQueued(old?.id)).catch(() => {}); } catch {}
    }
    if (pickedPreviewUrl) URL.revokeObjectURL(pickedPreviewUrl);
    try { pickedPreviewUrl = URL.createObjectURL(f); } catch { pickedPreviewUrl = ''; }
    // G9: the pick survives a reload until it is sent (or replaced).
    saveDraft({ guildId, blob: f, filename: f.name || 'screenshot.png', type: f.type || '' }).catch(() => {});
    renderScore();
  }
  function openFilePicker() {
    const inp = $('gr-file-persistent') || $('gr-file');
    if (!inp) { toast('Use Upload screenshot to choose a file.', 'info'); return; }
    try { inp.value = ''; } catch {}
    inp.click();
  }
  function wireFileInput() {
    const inp = $('gr-file-persistent');
    if (!inp || inp.dataset.grWired === '1') return;
    inp.dataset.grWired = '1';
    inp.addEventListener('change', (e) => {
      const el = e.currentTarget;
      const chosen = el?.files?.[0];
      try { if (el) el.value = ''; } catch {}
      storePick(chosen);
    });
  }

  async function requestMembership() {
    const res = await api(`${base()}/activity/membership/request`, { method: 'POST', body: JSON.stringify({}) });
    if (res) { toast('Request sent. A guild leader needs to accept you.', 'success'); if (routeStill(pageAtRender)) renderGuildRewards(); }
  }

  // Guilds the user is in that have not accepted them yet. Accepted ones are skipped.
  function joinCandidates() {
    const open = userGuilds.filter((g) => !g.approved && g.membershipStatus !== 'approved');
    const joined = open.filter((g) => g.joined);
    return joined.length ? joined : [];
  }
  function joinListHtml() {
    const list = joinCandidates();
    if (!list.length) return '';
    return `<div class="gr-joinlist">${list.map((g) => {
      const st = g.membershipStatus;
      const label = st === 'pending' ? 'Waiting' : st === 'rejected' ? 'Ask again' : 'Ask to join';
      const hint = st === 'pending' ? ' title="A guild leader has not reviewed your request yet."' : '';
      return `<div class="gr-joinrow mp-gr-joinrow"><span class="mp-guild-name">${escapeHtml(g.name)}</span>
        <button class="btn btn-secondary btn-sm mp-gr-rowbtn" type="button" data-gr-joinid="${escapeHtml(g.id)}"${st === 'pending' ? ' disabled' : ''}${hint}>${label}</button></div>`;
    }).join('')}</div>`;
  }
  async function requestMembershipFor(id) {
    const res = await api(`/api/guilds/${encodeURIComponent(id)}/activity/membership/request`, { method: 'POST', body: JSON.stringify({}) });
    if (!res) return;
    toast('Request sent. A guild leader needs to accept you.', 'success');
    const g = userGuilds.find((x) => x.id === id);
    if (g) g.membershipStatus = 'pending';
    if (!stillActive()) return;
    if (String(id) === String(guildId)) renderGuildRewards(); else renderSteps();
  }

  // Single step counter matching REWARD_STEPS (1 Join guild -> 2 Prepare -> 3 Upload -> 4 Claim).
  function renderSteps() {
    const host = $('gr-steps');
    if (!host) return;
    const pending = membership.status === 'pending';
    const tipsSeenNow = localStorage.getItem(TIPS_SEEN_KEY) === '1';
    const hasActiveClaim = hasOpenRoundClaim(myClaims);
    const openRounds = (cachedCampaignData.open || []).filter((c) => !(c.closes_at && Number(c.closes_at) < Date.now()));
    const openCount = openRounds.length;
    // Points for the week the open rewards are judged on count as uploaded too.
    const hasScoreForRound = hasScoreNow || openRounds.some((c) => ownRowForWeek(c.week_key));
    const nobodyCanWin = openCount > 0 && openRounds.every((c) => !roundInfo(c, null).canPick);
    const states = rewardStepperStates({
      approved: isApproved,
      pending,
      rejected: membership.status === 'rejected',
      tipsSeen: tipsSeenNow,
      hasScore: hasScoreForRound,
      hasClaim: hasActiveClaim,
    });
    if (states.every((st) => st === 'done')) {
      host.innerHTML = stepperHtml(states);
      return;
    }
    const candidates = !isApproved ? joinCandidates() : [];
    const stepMeta = [
      {
        title: 'Join guild',
        hint: isApproved ? 'You are accepted.'
          : pending ? 'Request sent. A guild leader has to accept you. This page updates by itself.'
            : membership.status === 'rejected' ? 'Your last request was declined. You can ask again.'
              : 'A leader accepts you once. Then you can upload and claim.',
        action: !isApproved && !candidates.length ? (pending ? { label: 'Check again', id: 'refresh' } : { label: 'Ask to join', id: 'join' }) : null,
        extra: !isApproved ? joinListHtml() : '',
      },
      {
        title: 'Prepare',
        hint: tipsSeenNow || hasScoreForRound
          ? 'Screenshot tips ready.'
          : 'Open the in-game Guild Roster page full screen so your name and points are visible.',
        action: null,
        extra: '',
      },
      {
        title: 'Upload',
        hint: hasScoreNow ? 'Your points for this week are saved.'
          : hasScoreForRound ? 'Your points for the open rewards are saved.'
          : scoreReport && ['awaiting_confirm', 'flagged'].includes(scoreReport.status) ? 'Check your result below, then press Correct, submit.'
            : 'Choose your Guild Roster screenshot and send it for checking.',
        action: !hasScoreNow && isApproved && !scoreReport ? { label: 'Choose screenshot', id: 'upload' } : null,
        extra: '',
      },
      {
        title: 'Claim',
        hint: hasActiveClaim ? 'Your choices are on the list. See the Rewards card.'
          : !openCount ? (isAdmin ? 'No reward is open. Open Manage, Rewards and add one.' : 'No reward is open yet. A leader adds them.')
            : nobodyCanWin ? 'Nobody has points for the open rewards. Upload this week to be in the next round.'
            : !hasScoreForRound ? 'Upload your screenshot first.'
              : 'Pick a reward you qualify for in the Rewards card.',
        action: null,
        extra: '',
      },
    ];
    host.innerHTML = `<div class="card gr-setup mp-gr-steps-card" aria-label="Progress"><h3 class="card-header-title">Get your reward in 4 steps</h3>${stepMeta.map((x, i) => {
      const st = states[i] || 'todo';
      const rowCls = st === 'done' ? 'done' : st === 'cur' ? (pending && i === 0 ? 'wait current' : 'now current') : st === 'blocked' ? 'is-blocked current' : 'todo';
      return `
      <div class="gr-sstep ${rowCls}"${st === 'cur' ? ' aria-current="step"' : ''}>
        <span class="gr-snum">${st === 'done' ? '✓' : i + 1}</span>
        <div class="gr-sbody"><b>${escapeHtml(x.title)}</b><div class="gr-muted">${x.hint}</div>${x.extra || ''}</div>
        ${x.action ? `<button class="btn ${st === 'cur' ? 'btn-primary' : 'btn-secondary'} btn-sm" type="button" data-gr-step="${x.action.id}">${escapeHtml(x.action.label)}</button>` : ''}
      </div>`;
    }).join('')}</div>`;
    host.querySelectorAll('[data-gr-joinid]').forEach((b) => b.addEventListener('click', () => requestMembershipFor(b.getAttribute('data-gr-joinid'))));
    host.querySelectorAll('[data-gr-step]').forEach((b) => b.addEventListener('click', () => {
      const id = b.getAttribute('data-gr-step');
      if (id === 'join') requestMembership();
      else if (id === 'refresh') renderGuildRewards();
      else if (id === 'upload') openFilePicker();
    }));
  }

  function renderScore() {
    renderScoreBody();
    renderSteps();
  }

  async function copyOcrDiagnostics(errorText) {
    let diagnostics = null;
    try { diagnostics = ocrModuleRef?.getOcrDiagnostics?.() || null; } catch {}
    const payload = {
      error: errorText || '',
      reportId: scoreReport?.id || readPendingReport(guildId)?.reportId || null,
      stage: checkStage,
      diagnostics,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      at: new Date().toISOString(),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      toast('OCR diagnostics copied.', 'success');
    } catch {
      toast('Could not copy diagnostics. Try again.', 'error');
    }
  }

  function renderScoreBody() {
    hasScoreNow = false;
    const body = $('gr-score-body');
    if (!body) return;
    // R4/G11: an offline queue is the whole state until it drains, even when
    // the status fetch itself failed offline.
    if (queuedUpload) {
      body.innerHTML = `
        <div style="border:1px solid var(--warning);border-radius:10px;padding:12px;margin-bottom:12px;">
          <p style="margin:0 0 4px;"><b>Waiting for connection.</b></p>
          <p style="color:var(--text-muted);font-size:13px;margin:0;">Your screenshot is saved on this device and will be checked automatically when you're back online.</p>
        </div>
        <div style="border:1px solid var(--border);border-radius:10px;padding:12px;">
          <p style="margin:0 0 6px;"><span class="gr-chip warn">Queued</span></p>
          <p style="color:var(--text-muted);font-size:13px;margin:0 0 10px;">${escapeHtml(queuedUpload.filename || 'screenshot')}</p>
          <div class="gr-btnrow">
            <button class="btn btn-primary" type="button" id="gr-queue-retry" style="flex:1;padding:12px;">Try now</button>
            <button class="btn btn-secondary" type="button" id="gr-queue-remove" style="flex:1;padding:12px;">Remove from queue</button>
          </div>
        </div>`;
      $('gr-queue-retry')?.addEventListener('click', () => {
        if (isOffline()) { toast('Still offline. We will send it automatically when the connection returns.', 'warning'); return; }
        retryQueuedUpload();
      });
      $('gr-queue-remove')?.addEventListener('click', async () => {
        const rec = queuedUpload;
        queuedUpload = null;
        if (rec?.id) await removeQueued(rec.id);
        toast('Removed from the queue.', 'success');
        renderScore();
      });
      return;
    }

    // R4/G9: poll timeout/failure keeps the report id and offers Retry.
    if (resumeError && scoreReport && ['queued', 'processing'].includes(scoreReport.status)) {
      const reportId = scoreReport.id || readPendingReport(guildId)?.reportId || '';
      body.innerHTML = `
        <div style="border:1px solid var(--danger);border-radius:10px;padding:12px;">
          <p style="margin:0 0 4px;"><b>We couldn't check your screenshot</b></p>
          <p style="color:var(--text-muted);font-size:13px;margin:0 0 10px;">Something went wrong on our side. Your screenshot is still here, nothing was lost.</p>
          <div class="gr-btnrow">
            <button class="btn btn-primary" type="button" id="gr-resume-retry" style="flex:1;padding:12px;"${reportId ? '' : ' disabled'}>Try again</button>
            <button class="btn btn-ghost" type="button" id="gr-resume-other" style="flex:1;padding:12px;">Upload another</button>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" id="gr-copy-diag-resume" style="margin-top:8px;">Copy OCR diagnostics</button>
        </div>`;
      $('gr-resume-retry')?.addEventListener('click', () => {
        const rid = scoreReport?.id || readPendingReport(guildId)?.reportId;
        if (!rid) return;
        resumeError = '';
        renderScore();
        pollReport(rid);
      });
      $('gr-resume-other')?.addEventListener('click', () => {
        clearPendingReport();
        openFilePicker();
      });
      $('gr-copy-diag-resume')?.addEventListener('click', () => copyOcrDiagnostics(resumeError));
      return;
    }

    if (scoreLoadFailed) {
      body.innerHTML = `<p>Couldn't load. Please try again.</p><button class="btn btn-primary" type="button" id="gr-score-retry" style="width:100%;padding:12px;">Retry</button>`;
      $('gr-score-retry')?.addEventListener('click', () => { scoreLoadFailed = false; loadAll(); });
      return;
    }
    if (!nameplate.ign || !nameplate.uid) {
      body.innerHTML = `
        <p><b>Complete your profile first.</b></p>
        <p style="color:var(--text-muted);font-size:13px;">Rewards are locked until your game name and UID are on your player card${nameplate.ign ? ' (the UID is missing)' : nameplate.uid ? ' (the game name is missing)' : ''}. Fill them in there once, then come back. Nothing to type on this page.</p>
        <button class="btn btn-primary" type="button" id="gr-open-profile" style="width:100%;padding:12px;">Open my player card</button>`;
      $('gr-open-profile')?.addEventListener('click', () => window.navigate?.('user-profile'));
      return;
    }
    if (!isApproved) {
      if (membership.status === 'pending') {
        body.innerHTML = `<p><b>Request sent — waiting for leader approval.</b></p>
          <p style="color:var(--text-muted);font-size:13px;">Screenshot upload is locked until a guild leader accepts you. We'll notify you as soon as you're approved; this page updates automatically.</p>`;
        if (!membershipPollTimer) {
          membershipPollTimer = setInterval(async () => {
            if (!stillActive()) { clearInterval(membershipPollTimer); membershipPollTimer = null; return; }
            if (document.hidden) return;
            const d = await api(`${base()}/activity/membership`);
            if (!stillActive()) { clearInterval(membershipPollTimer); membershipPollTimer = null; return; }
            const st = d?.membership?.status;
            if (st && st !== 'pending') {
              clearInterval(membershipPollTimer);
              membershipPollTimer = null;
              renderGuildRewards();
            }
          }, 15000);
        }
      } else {
        const rejectReason = membership.review_reason || membership.reason || '';
        const hasJoinRowForCurrent = joinCandidates().some((g) => String(g.id) === String(guildId));
        body.innerHTML = `
          ${membership.status === 'rejected'
            ? `<p class="field-error"><b>${escapeHtml(currentGuildName)} declined your request.</b>${rejectReason ? `<br>Reason from the admin: "${escapeHtml(rejectReason)}"` : '<br>Check your in-game name on your player card, then request to join again.'}</p>`
            : '<p class="mp-score-lead"><b>Join this guild before uploading screenshots.</b></p><p class="mp-muted-copy">Once a guild leader approves your request, screenshot upload will unlock right here.</p>'}
          ${hasJoinRowForCurrent
            ? '<p class="mp-field-help">Use <b>Ask to join</b> in step 1 above.</p>'
            : `<button class="btn btn-primary mp-btn-full" id="gr-request-membership" type="button">${membership.status === 'rejected' ? 'Request to join again' : 'Ask to join this guild'}</button>`}`;
        $('gr-request-membership')?.addEventListener('click', requestMembership);
      }
      return;
    }
    if (membershipPollTimer) { clearInterval(membershipPollTimer); membershipPollTimer = null; }

    if (scoreReport && ['queued', 'processing'].includes(scoreReport.status)) {
      const pct = Math.round((checkStage / (CHECKING_STAGES.length - 1)) * 100);
      body.innerHTML = `<div aria-live="polite">
        <p id="gr-read-status" style="margin:0 0 8px;">Checking your screenshot…</p>
        <div class="ds-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Checking" style="margin-bottom:12px;"><span class="ds-progress__bar" style="width:${pct}%;"></span></div>
        ${CHECKING_STAGES.map((s, i) => `<p style="margin:4px 0;font-size:13px;color:${i < checkStage ? 'var(--success)' : i === checkStage ? 'var(--text-primary)' : 'var(--text-muted)'};">${i < checkStage ? '✓' : i === checkStage ? '●' : '○'} ${escapeHtml(s)}</p>`).join('')}
        <p style="color:var(--text-muted);font-size:12px;">This usually takes under a minute. You can leave this screen; we'll keep going.</p>
        <button class="btn btn-secondary" type="button" id="gr-cancel-check" style="padding:10px;">Cancel</button>
      </div><div id="gr-report"></div>`;
      $('gr-cancel-check')?.addEventListener('click', async () => {
        pollCancelled = true;
        // Cancel stops waiting for this report; the picked screenshot stays so
        // it can be sent again without choosing the file a second time.
        clearPendingReport();
        scoreReport = null;
        scoreRows = [];
        if (!pickedFile) {
          try {
            const draft = await readDraft(guildId);
            if (draft?.blob) {
              pickedFile = new File([draft.blob], draft.filename || 'screenshot.png', { type: draft.type || draft.blob.type || 'image/png' });
              if (pickedPreviewUrl) URL.revokeObjectURL(pickedPreviewUrl);
              try { pickedPreviewUrl = URL.createObjectURL(pickedFile); } catch { pickedPreviewUrl = ''; }
            }
          } catch {}
        }
        if (!stillActive()) return;
        renderScore();
        if (pickedFile) toast('Checking stopped. Your screenshot is still here — press Send for checking when ready.', 'info');
      });
      return;
    }
    if (scoreReport && ['awaiting_confirm', 'flagged'].includes(scoreReport.status)) {
      body.innerHTML = '<div id="gr-report"></div>';
      renderReportInto(scoreReport, scoreRows);
      return;
    }

    // Only a screenshot of the running week is "this week". An older score is
    // named as such, so nobody thinks this week's upload is already done.
    const week = runningWeek();
    const thisRow = ownRowForWeek(week);
    const points = pointsOfRow(thisRow);
    const hasPoints = points !== null;
    hasScoreNow = hasPoints;
    let older = null;
    if (!hasPoints) {
      const saved = earlierRow(myStatus);
      const reportWeek = latestAcceptedReport?.week_key;
      const reportRow = reportWeek && reportWeek < week ? ownRowForWeek(reportWeek) : null;
      if (saved) older = { row: saved, week: saved.week_key };
      else if (pointsOfRow(reportRow) !== null) older = { row: reportRow, week: reportWeek };
    }
    const dates = escapeHtml(weekRangeText(week));
    const pointsHtml = hasPoints
      ? `<p style="color:var(--text-muted);margin:0;">This week (${dates})</p>
         <p style="font-size:44px;line-height:1.1;margin:4px 0 8px;"><b>${escapeHtml(Number(points).toLocaleString())}</b></p>
         <p style="color:var(--text-muted);margin:0 0 12px;">Screenshot accepted. The points are final when the week closes.</p>`
      : `<p style="color:var(--text-muted);margin:0;">This week (${dates})</p>
         <p style="font-size:20px;line-height:1.3;margin:4px 0 8px;"><b>No screenshot yet</b></p>
         ${older ? `<p style="color:var(--text-muted);margin:0 0 12px;">Your last saved score: ${escapeHtml(Number(pointsOfRow(older.row)).toLocaleString())} for ${escapeHtml(weekRangeText(older.week))}.</p>` : ''}`;
    const cardRow = thisRow || older?.row || null;
    const card = cardRow?.card || null;
    const cardRows = card ? [
      ['Guild (in-game)', card.guild_name], ['Region', card.region], ['Language', card.language],
      ['Days joined', card.days_joined_days != null ? `${card.days_joined_days}d` : card.days_joined_raw],
      ['Weekly treasure tokens', card.weekly_treasure_tokens], ['Total treasure tokens', card.total_treasure_tokens],
      ['Last week clears', card.last_week_clears], ['Skyward Bond', card.skyward_bond],
      ['Highest floor', card.highest_floor],
      ['Position', cardRow.position], ['Level', cardRow.level],
    ].filter(([, v]) => v !== null && v !== undefined && v !== '') : [];
    const cardHtml = cardRows.length
      ? `<details style="margin:0 0 12px;"><summary style="cursor:pointer;min-height:44px;display:flex;align-items:center;">More from your screenshot</summary>${cardRows.map(([k, v]) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:.3rem 0;border-top:1px solid var(--border);font-size:var(--fs-85)"><span class="text-muted">${escapeHtml(k)}</span><b>${escapeHtml(String(v))}</b></div>`).join('')}</details>`
      : '';
    // R2: tips before picking (remembered), then a local pick only.
    // Nothing is sent until "Send for checking" (G2).
    const tipsSeen = localStorage.getItem(TIPS_SEEN_KEY) === '1';
    const fileSizeLabel = pickedFile ? `${pickedFile.name} · ${(pickedFile.size / 1024 / 1024).toFixed(1)} MB` : '';
    body.innerHTML = `
      ${pointsHtml}
      ${cardHtml}
      ${scoreErrorMsg ? `<p style="color:var(--danger,var(--danger));">${escapeHtml(scoreErrorMsg)}</p>
        <button class="btn btn-ghost btn-sm" type="button" id="gr-copy-diag" style="margin-bottom:8px;">Copy OCR diagnostics</button>` : ''}
      ${!tipsSeen || showTipsNow ? tipsHtml() : ''}
      ${pickedFile ? `
      <div>
        <p style="margin:0 0 8px;font-weight:600;">Check your screenshot</p>
        ${pickedPreviewUrl ? `<img src="${escapeHtml(pickedPreviewUrl)}" alt="Your screenshot" style="display:block;width:100%;max-height:320px;object-fit:contain;border:1px solid var(--border);border-radius:10px;margin-bottom:8px;">` : ''}
        <p style="color:var(--text-muted);font-size:13px;margin:0 0 8px;">${escapeHtml(fileSizeLabel)}</p>
        <p style="color:var(--text-muted);font-size:13px;">Is the whole screen visible, with the in-game Guild Roster activity list open?</p>
        <button class="btn btn-primary" type="button" id="gr-send-checking" style="width:100%;padding:12px;">Send for checking</button>
        <button class="btn btn-secondary" type="button" id="gr-pick-different" style="width:100%;min-height:44px;">Choose a different one</button>
      </div>` : `
      <form id="gr-upload-form">
        <button class="btn btn-primary" type="button" id="gr-upload-pick" style="width:100%;min-height:44px;border-style:dashed;">
          <span id="gr-file-label">${hasPoints ? 'Upload new screenshot' : 'Upload screenshot'}</span>
        </button>
      </form>
      ${tipsSeen ? `<button class="btn btn-secondary" type="button" id="gr-show-tips" style="width:100%;padding:12px;margin-bottom:8px;">${showTipsNow ? 'Hide screenshot tips' : 'Screenshot tips'}</button>` : ''}
      <p style="color:var(--text-muted);font-size:12px;margin:0 0 8px;">Nothing is sent until you press <b>Send for checking</b>.</p>`}
      <div id="gr-report"></div>`;
    wireTips();
    wireFileInput();
    $('gr-pick-different')?.addEventListener('click', openFilePicker);
    $('gr-upload-pick')?.addEventListener('click', openFilePicker);
    $('gr-show-tips')?.addEventListener('click', () => { showTipsNow = !showTipsNow; renderScore(); });
    $('gr-copy-diag')?.addEventListener('click', () => copyOcrDiagnostics(scoreErrorMsg));
    $('gr-send-checking')?.addEventListener('click', () => {
      if (!pickedFile) return;
      if (isOffline()) { queueFile(pickedFile); return; }
      uploadScreenshotFile(pickedFile);
    });
  }

  // R3 checking stages: loading -> reading -> (poll) finding name -> saving.
  // The OCR engine itself is untouched; this only mirrors its progress.
  function renderCheckingStage(p) {
    const next = p?.phase === 'loading' ? 0 : p?.phase === 'reading' ? 1 : p?.phase === 'uploading' ? 3 : checkStage;
    if (next !== checkStage) {
      checkStage = next;
      if (scoreReport && ['queued', 'processing'].includes(scoreReport.status)) renderScoreBody();
    }
  }

  // Reads the screenshot in the browser when the server allows it (default) and
  // falls back to the old server upload only if the server has that switched on.
  // Returns { reportId, duplicate } or { error }.
  async function submitScreenshot(file) {
    const cfg = await api(`${base()}/activity/ocr/config`, { cache: false });
    if (!cfg) return { error: '' };
    let ocrMod = null;
    let ocrLoadFailed = false;
    if (cfg.clientEnabled) {
      try { ocrMod = await import('./guildOcrClient.js?v=18'); } catch { ocrMod = null; ocrLoadFailed = true; }
      ocrModuleRef = ocrMod;
    }
    if (ocrMod && ocrMod.isClientOcrSupported()) {
      const setStatus = (t) => { const el = $('gr-read-status'); if (el) el.textContent = t; };
      try {
        const out = await ocrMod.readAndSubmitScreenshot({
          file, base: base(), cfg,
          onProgress: (p) => {
            renderCheckingStage(p);
            if (p.phase === 'loading') setStatus('Opening your screenshot…');
            else if (p.phase === 'reading') setStatus(`Reading on your device… step ${p.round}, ${p.done + 1} of ${p.total}`);
            else if (p.phase === 'uploading') setStatus('Saving your result…');
          },
        });
        return { reportId: out.reportId, duplicate: Boolean(out.duplicate), status: out.status || '' };
      } catch (e) {
        if (e.code === 'HANDLED') return { error: '' };
        if (e.code !== 'UNSUPPORTED' || !cfg.serverEnabled) return { error: e.message || 'Reading failed. Try again with the full screenshot.' };
      }
    } else if (!cfg.serverEnabled) {
      return {
        error: ocrLoadFailed
          ? 'Could not load the screenshot reader in your browser. Refresh the page and try again.'
          : 'This browser cannot read screenshots on your device. Update your browser, or use the Windows or Android app.',
      };
    }
    const fd = new FormData();
    fd.append('screenshot', await compressScreenshot(file));
    const res = await api(`${base()}/activity/reports`, { method: 'POST', body: fd, timeout: 20000 });
    return res?.reportId ? { reportId: res.reportId, duplicate: Boolean(res.duplicate), status: res.status || '' } : { error: '' };
  }

  // G11: save the file locally and show "Waiting for connection" instead of
  // failing the Send. Auto-submits on the next `online` event.
  async function queueFile(file) {
    if (!file) return false;
    if (queuedUpload?.id) await removeQueued(queuedUpload.id);
    const rec = await enqueueUpload({ guildId, blob: file, filename: file.name || 'screenshot.png', type: file.type || '' });
    if (!stillActive()) return false;
    if (!rec) {
      toast('This browser could not save the screenshot on the device. Try again when you are online.', 'error');
      return false;
    }
    await deleteDraft();
    scoreReport = null;
    scoreRows = [];
    resumeError = '';
    pickedFile = null;
    if (pickedPreviewUrl) { URL.revokeObjectURL(pickedPreviewUrl); pickedPreviewUrl = ''; }
    queuedUpload = rec;
    toast('Saved on this device. It will be checked when you are back online.', 'warning');
    renderScore();
    return true;
  }

  async function uploadScreenshotFile(file, queuedRecord = null) {
    scoreErrorMsg = null;
    pollCancelled = false;
    checkStage = 0;
    resumeError = '';
    scoreLoadFailed = false;
    scoreReport = { status: 'processing' };
    scoreRows = [];
    // A queued retry leaves the queue view and shows the normal check state.
    if (queuedRecord) queuedUpload = null;
    renderScore();
    let out;
    try {
      out = await submitScreenshot(file);
    } catch {
      out = { error: '' };
    }
    if (out.reportId) {
      // Persist before the route check: if the user left mid-upload, the
      // queued copy must still be cleared and the report resumed on return.
      if (queuedRecord?.id) await removeQueued(queuedRecord.id);
      // G9: resume mid-check after leaving the screen or reloading. The draft
      // stays until the check finishes, so Cancel can still re-use the pick.
      savePendingReport({ guildId, reportId: out.reportId });
    }
    if (!stillActive()) return;
    if (pollCancelled) { scoreReport = null; renderScore(); return; }
    if (out.reportId) {
      pollReport(out.reportId, out);
    } else {
      if (queuedRecord) {
        // A queued retry that failed again (still offline) keeps its slot.
        queuedUpload = { ...queuedRecord };
        scoreReport = null;
        renderScore();
        return;
      }
      scoreReport = null;
      if (isOffline()) {
        await queueFile(file);
        return;
      }
      scoreErrorMsg = out.error || 'Upload failed. Please try again with the full, uncropped screenshot.';
      renderScore();
    }
  }

  async function pollReport(reportId, submitOut) {
    checkStage = Math.max(checkStage, 2);
    for (let i = 0; i < 40; i++) {
      if (!stillActive()) return;
      if (pollCancelled) { scoreReport = null; renderScore(); return; }
      const data = await api(`${base()}/activity/reports/${encodeURIComponent(reportId)}`, { cache: false });
      if (!stillActive()) return;
      if (!data) {
        // R4/G9: keep the persisted id; Retry resumes the same report.
        resumeError = "We couldn't check your screenshot";
        renderScore();
        return;
      }
      scoreReport = data.report;
      scoreRows = data.rows || [];
      renderScore();
      if (!['queued', 'processing'].includes(data.report.status)) break;
      await new Promise((r) => setTimeout(r, 3000));
      if (!stillActive()) return;
    }
    if (scoreReport && ['queued', 'processing'].includes(scoreReport.status)) {
      // R4/G9: a poll timeout is resumable, not a silent loss.
      resumeError = "We couldn't check your screenshot";
      renderScore();
      return;
    }
    resumeError = '';
    clearPendingReport();
    if (['rejected', 'failed_retry'].includes(scoreReport?.status)) {
      // Not usable: say why, and offer the upload button again.
      const problems = scoreReport.status === 'rejected' ? rewardProblems(scoreReport, scoreRows, nameplate.ign) : [];
      scoreErrorMsg = problems.length
        ? problems.map((p) => `${p.title} ${p.fix}`).join(' ')
        : 'The screenshot could not be read this time. Press "Send for checking" again, or choose another one.';
      const unusable = scoreReport.status === 'rejected';
      scoreReport = null;
      scoreRows = [];
      if (unusable) {
        pickedFile = null;
        if (pickedPreviewUrl) { URL.revokeObjectURL(pickedPreviewUrl); pickedPreviewUrl = ''; }
        deleteDraft();
      }
      renderScore();
      return;
    }
    deleteDraft();
    // R3: a duplicate re-read must say so instead of silently reusing the
    // old report (the server response flag is display-only here).
    if (submitOut?.duplicate) {
      toast('This screenshot was already checked this week. Showing that result.', 'warning');
    }
    loadMyStatus();
  }

  async function loadMyStatus() {
    const data = await api(`${base()}/activity/my-status`, { cache: !readFresh });
    if (!stillActive()) return;
    if (!data) {
      scoreLoadFailed = true;
      renderScore();
      return;
    }
    scoreLoadFailed = false;
    myClaims = data.claims || [];
    myStatus = data;
    latestAcceptedReport = (data.reports || []).find((r) => r.status === 'accepted') || null;
    latestAcceptedRows = [];
    if (latestAcceptedReport) {
      const detail = await api(`${base()}/activity/reports/${encodeURIComponent(latestAcceptedReport.id)}`);
      if (!stillActive()) return;
      if (detail?.rows) latestAcceptedRows = detail.rows;
    }
    // Restore an unconfirmed screenshot after reload so the Ready state
    // (image + rows + Correct) survives navigation.
    const latestReport = (data.reports || [])[0] || null;
    if (latestReport && ['awaiting_confirm', 'flagged'].includes(latestReport.status)
      && !['awaiting_confirm', 'flagged', 'queued', 'processing'].includes(scoreReport?.status)) {
      const detail = await api(`${base()}/activity/reports/${encodeURIComponent(latestReport.id)}`);
      if (!stillActive()) return;
      if (detail?.report) {
        scoreReport = detail.report;
        scoreRows = detail.rows || [];
      }
    }
    // Always render after restore: a just-restored awaiting report must
    // replace the initial Loading state with the Ready view.
    renderScore();
    renderCampaigns(cachedCampaignData);
  }

  // R4/G9/G11: on entry, prefer a queued offline upload, then a saved
  // in-flight report, then the last unsent pick (IndexedDB).
  async function restoreUploadState() {
    if (!guildId || restoringUpload) return;
    restoringUpload = true;
    try {
      const queued = await listQueued(guildId);
      if (!stillActive()) return;
      if (queued.length) {
        queuedUpload = queued[0];
        scoreReport = null;
        scoreRows = [];
        renderScore();
        if (!isOffline()) retryQueuedUpload();
        return;
      }
      const pending = readPendingReport(guildId);
      if (pending) {
        scoreReport = { id: pending.reportId, status: 'processing' };
        renderScore();
        const detail = await api(`${base()}/activity/reports/${encodeURIComponent(pending.reportId)}`, { cache: false });
        if (!stillActive()) return;
        if (!detail?.report) {
          // Offline or a stale id: keep it for Retry instead of dropping it.
          scoreReport = { id: pending.reportId, status: 'processing' };
          resumeError = "We couldn't check your screenshot";
          renderScore();
          return;
        }
        scoreReport = detail.report;
        scoreRows = detail.rows || [];
        resumeError = '';
        renderScore();
        if (['queued', 'processing'].includes(detail.report.status)) {
          pollReport(pending.reportId);
          return;
        }
        clearPendingReport();
        deleteDraft();
        return;
      }
      const draft = await readDraft(guildId);
      if (!stillActive()) return;
      if (draft?.blob && !pickedFile && !scoreReport) {
        pickedFile = new File([draft.blob], draft.filename || 'screenshot.png', { type: draft.type || draft.blob.type || 'image/png' });
        if (pickedPreviewUrl) URL.revokeObjectURL(pickedPreviewUrl);
        try { pickedPreviewUrl = URL.createObjectURL(pickedFile); } catch { pickedPreviewUrl = ''; }
        renderScore();
      }
    } catch {
      // Storage/network hiccup while restoring: the normal flow still works.
    } finally {
      restoringUpload = false;
    }
  }

  async function retryQueuedUpload() {
    const rec = queuedUpload;
    if (!rec?.blob || isOffline() || scoreReport) return;
    let file = null;
    try {
      file = new File([rec.blob], rec.filename || 'screenshot.png', { type: rec.type || rec.blob.type || 'image/png' });
    } catch {
      file = null;
    }
    if (!file) return;
    pickedFile = file;
    await uploadScreenshotFile(file, rec);
  }

  let cachedCampaignData = { open: [], past: [] };
  let campaignsLoadFailed = false;
  // Ticked rewards and the last failure outlive a redraw, so a refresh never
  // clears what the player has chosen.
  const pickedRewards = new Set();
  let claimErrorText = '';
  // Claims bypass api(), which would otherwise clear its short read cache.
  let readFresh = false;

  function needMoreText(item, row) {
    for (const cond of item.criteria?.conditions || []) {
      let actual = row?.[cond.field] ?? row?.card?.[cond.field] ?? null;
      if (actual == null && cond.field === 'last_week_activity') actual = row?.weekly_activity_table ?? null;
      if (actual == null && cond.field === 'weekly_activity_table') actual = row?.last_week_activity ?? null;
      if (actual === null || actual === undefined) continue;
      if (cond.op === '>=' && Number(actual) < Number(cond.value)) {
        const diff = Number(cond.value) - Number(actual);
        const isPoints = ['last_week_activity', 'weekly_activity_table'].includes(cond.field);
        return isPoints ? `Need ${diff.toLocaleString()} more points` : 'Requirement not met';
      }
    }
    return 'Requirement not met';
  }

  async function claimReward(campaignId, itemId) {
    try {
      const res = await fetch(`${base()}/rewards/claims`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId, itemId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.claim) throw new Error(data.error || 'Could not reserve. Please try again.');
      return data;
    } catch (e) {
      return { error: e.message };
    }
  }

  // One button for every ticked reward. `picks` fills up as campaigns load.
  function createClaimBar(picks) {
    const element = document.createElement('div');
    element.className = 'gr-claimbar';
    element.hidden = true;
    element.innerHTML = `<div class="gr-muted" data-gr-claim-hint></div>
      <div hidden role="alert" class="gr-claimbar-error" data-gr-claim-error></div>
      <button class="btn btn-primary" type="button" data-gr-claim-selected disabled>Tick a reward first</button>`;
    const btn = element.querySelector('[data-gr-claim-selected]');
    const errorBox = element.querySelector('[data-gr-claim-error]');
    let saving = false;

    const refresh = () => {
      element.hidden = picks.length === 0;
      const campaignSizes = new Map();
      picks.forEach((p) => campaignSizes.set(p.campaignId, (campaignSizes.get(p.campaignId) || 0) + 1));
      const limited = picks.some((p) => p.single && campaignSizes.get(p.campaignId) > 1);
      element.querySelector('[data-gr-claim-hint]').textContent = limited
        ? 'Tick the rewards you want, then press the button once. Some rewards are one per player, so ticking one unticks the other.'
        : 'Tick every reward you want, then press the button once. Not qualified yet? Your name still goes on the list.';
      errorBox.hidden = !claimErrorText;
      errorBox.textContent = claimErrorText;
      const n = picks.filter((p) => p.input.checked).length;
      btn.disabled = saving || n === 0;
      btn.textContent = saving ? 'Adding…' : n ? `Add ${n} reward${n === 1 ? '' : 's'} to my list` : 'Tick a reward first';
    };

    btn.addEventListener('click', async () => {
      const chosen = picks.filter((p) => p.input.checked);
      if (saving || !chosen.length) return;
      saving = true;
      claimErrorText = '';
      picks.forEach((p) => { p.input.disabled = true; });
      refresh();
      let added = 0;
      const failures = [];
      // One failure must not stop the rest; failed rewards stay ticked.
      for (const p of chosen) {
        const res = await claimReward(p.campaignId, p.itemId);
        if (res.claim) {
          added++;
          pickedRewards.delete(p.itemId);
        } else {
          failures.push(`${p.name}: ${res.error}`);
        }
      }
      if (!stillActive()) return;
      claimErrorText = failures.length ? `Not added. ${failures.join(' ')}` : '';
      if (added) toast(added === 1 ? 'Added to your rewards list.' : `${added} rewards added to your list.`, 'success');
      readFresh = true;
      await Promise.allSettled([loadMyStatus(), loadCampaigns()]);
      readFresh = false;
      // Only matters when the reload failed and this bar is still on screen.
      saving = false;
      picks.forEach((p) => { p.input.disabled = false; });
      refresh();
    });
    return { element, refresh };
  }

  function renderCampaigns(data) {
    const box = $('gr-campaigns');
    if (!box) return;
    if (data) cachedCampaignData = data;
    renderSteps();
    if (campaignsLoadFailed) {
      box.innerHTML = `<p>Couldn't load rewards.</p><button class="btn btn-primary" type="button" id="gr-rewards-retry" style="width:100%;padding:12px;">Retry</button>`;
      $('gr-rewards-retry')?.addEventListener('click', loadCampaigns);
      return;
    }
    // Once a week's claim deadline passes it is history: read-only, only
    // shown if you took part, never claimable again.
    const isExpired = (c) => Boolean(c.closes_at) && Number(c.closes_at) < Date.now();
    const open = sortSoonestFirst(
      (cachedCampaignData.open || []).filter((c) => !isExpired(c)),
      campaignTimeMs,
      (c) => String(c?.id ?? '')
    );
    const expired = (cachedCampaignData.open || []).filter(isExpired);
    const pastMine = sortNewestFirst(
      [...(cachedCampaignData.past || []), ...expired].filter((c) =>
        myClaims.some((cl) => cl.campaign_id === c.id)),
      campaignTimeMs,
      (c) => String(c?.id ?? '')
    );
    const campaigns = [
      ...open.map((c) => ({ ...c, _past: false })),
      ...pastMine.map((c) => ({ ...c, _past: true })),
    ];
    if (!campaigns.length) {
      box.innerHTML = '<p style="color:var(--text-muted);">No rewards are open right now. Upload this week\'s screenshot: the next round opens by itself once members have saved points.</p>';
      return;
    }
    box.innerHTML = '';
    // Every open reward shares one list and one button, whichever campaign it
    // belongs to. Each pick remembers its campaign for the claim request.
    const picks = [];
    const bar = createClaimBar(picks);
    // Generated rounds all carry the same name, so the dates are the heading.
    const customTitle = (c) => (/^(repeating rewards|guild rewards)$/i.test(String(c.title || '').trim()) ? '' : String(c.title || '').trim());
    const groupKey = (c) => `${customTitle(c)}|${c.week_key}|${c._past}`;
    const pastBox = document.createElement('details');
    pastBox.style.marginTop = '14px';
    pastBox.innerHTML = '<summary style="cursor:pointer;min-height:44px;display:flex;align-items:center;">My earlier rewards</summary>';
    campaigns.forEach((c, index) => {
      if (index === open.length) { box.appendChild(bar.element); box.appendChild(pastBox); }
      const newGroup = index === 0 || groupKey(campaigns[index - 1]) !== groupKey(c);
      const info = roundInfo(c, ownRowForWeek(c.week_key));
      const heading = newGroup
        ? `<h3 style="margin:14px 0 4px;">${escapeHtml(customTitle(c) || 'Rewards')} for ${escapeHtml(weekRangeText(c.week_key))}</h3>
          ${!c._past && info.note ? `<p style="margin:0 0 8px;color:var(--text-muted);">${escapeHtml(info.note)}</p>` : ''}`
        : '';
      const wrap = document.createElement('div');
      wrap.innerHTML = `${heading}<div data-items="${escapeHtml(c.id)}">Loading…</div>`;
      (c._past ? pastBox : box).appendChild(wrap);
      api(`${base()}/rewards/campaigns/${encodeURIComponent(c.id)}`, { cache: !readFresh }).then((detail) => {
        if (!stillActive()) return;
        if (!detail) {
          const host0 = wrap.querySelector('[data-items]');
          if (host0) {
            host0.innerHTML = '<button class="btn btn-secondary btn-sm" type="button" data-gr-campaign-retry>Retry rewards</button>';
            host0.querySelector('[data-gr-campaign-retry]')?.addEventListener('click', () => loadCampaigns());
          }
          return;
        }
        const host = wrap.querySelector('[data-items]');
        if (!host) return;
        host.innerHTML = '';
        const locked = info.state === 'judged';
        const evalRow = ownRowForWeek(c.week_key);
        (detail.items || []).forEach(({ item, counts }) => {
          // Draft and paused items are hidden from members until a leader resumes them.
          if (item.status && item.status !== 'active') return;
          const filled = (counts.reserved || 0) + (counts.pending_confirmation || 0) + (counts.distributed || 0) + (counts.received || 0);
          const claim = myClaims.find((x) => x.reward_item_id === item.id);
          // A finished round only lists what the player asked for.
          if (c._past && !claim) return;
          const heldClaim = !c.allow_multiple_rewards
            ? myClaims.find((cl) => cl.campaign_id === c.id && cl.reward_item_id !== item.id
              && ['applied', 'reserved', 'pending_confirmation', 'waitlisted', 'distributed', 'received'].includes(cl.status))
            : null;
          const heldItemName = heldClaim
            ? (detail.items || []).find((e) => e.item.id === heldClaim.reward_item_id)?.item?.name
            : null;
          const div = document.createElement('div');
          div.style.cssText = 'border:1px solid var(--border);border-radius:10px;padding:12px;margin:8px 0;';
          let actionHtml;
          let pickable = false;
          if (claim && c._past && claim.status !== 'distributed') {
            actionHtml = `<p style="margin:8px 0;">${escapeHtml(pastClaimText(claim.status))}</p>`;
          } else if (claim) {
            if (claim.status === 'pending_confirmation') {
              const when = claim.reserved_expires_at ? new Date(claim.reserved_expires_at).toLocaleString() : '';
              actionHtml = `<p style="margin:8px 0;">Reserved. Confirm before ${escapeHtml(when)}</p><button class="btn btn-primary" type="button" data-promote="${escapeHtml(claim.id)}" style="width:100%;padding:12px;">Confirm</button>`;
            } else if (claim.status === 'distributed') {
              actionHtml = `<button class="btn btn-primary" type="button" data-received="${escapeHtml(claim.id)}" style="width:100%;padding:12px;">Confirm received</button>`;
            } else if (claim.status === 'received') {
              actionHtml = '<p style="margin:8px 0;">Received</p>';
            } else if (claim.status === 'reserved') {
              const until = claim.reserved_expires_at
                ? new Date(claim.reserved_expires_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
                : '';
              actionHtml = `<p style="margin:8px 0;color:var(--success);">Reserved, slot #${escapeHtml(claim.slot_number)}. Held until ${escapeHtml(until)}</p>`;
            } else if (claim.status === 'not_eligible') {
              actionHtml = `<p style="margin:8px 0;">You are on the list. ${escapeHtml(evalRow ? needMoreText(item, evalRow) : 'Upload your screenshot')}. Upload a newer screenshot any time; you are checked again when the leader closes the week.</p>`;
            } else if (claim.status === 'applied') {
              const needsCheck = Boolean(claim.eligibility_snapshot?.requires_leader_confirmation);
              actionHtml = needsCheck
                ? '<p style="margin:8px 0;">Waiting for a leader to confirm this reward.</p>'
                : '<p style="margin:8px 0;">On your list. Results come when the week closes.</p>';
            } else if (claim.status === 'waitlisted') {
              actionHtml = claim.queue_kind === 'standby'
                ? `<p style="margin:8px 0;">Standby #${escapeHtml(claim.waitlist_position ?? '')}. You get next priority if a slot opens.</p>`
                : `<p style="margin:8px 0;">Waitlist #${escapeHtml(claim.waitlist_position ?? '')}. We'll tell you if a slot opens.</p>`;
            } else {
              actionHtml = `<p style="margin:8px 0;">${escapeHtml(claim.status)}</p>`;
            }
          } else if (!info.canPick) {
            actionHtml = '';
          } else if (heldClaim) {
            actionHtml = `<p style="margin:8px 0;">One reward per player. You hold ${escapeHtml(heldItemName || 'another reward')}.</p>`;
          } else {
            const full = filled >= item.quantity;
            pickable = true;
            const qualifies = Boolean(evalRow) && evaluateLocalCriteria(item.criteria, evalRow);
            const note = !evalRow ? (info.state === 'collecting' ? 'No screenshot yet. You can still tick it and upload later.' : '')
              : qualifies ? (locked ? '' : 'Confirmed when the week closes.')
                : info.state === 'collecting' ? `${needMoreText(item, evalRow)}. You can still tick it; upload a newer screenshot later.` : '';
            actionHtml = `<label class="gr-pick"><input type="checkbox" data-pick="${escapeHtml(item.id)}"><span>I want this reward${full ? (c.allow_waitlist ? ' (all taken, join the waitlist)' : ' (all taken, join standby)') : ''}</span></label>${note ? `<div class="gr-muted">${escapeHtml(note)}</div>` : ''}`;
          }
          // Opt out: any reward you ticked can be un-ticked until it is handed out.
          if (claim && !c._past && ['applied', 'not_eligible', 'waitlisted', 'reserved', 'pending_confirmation'].includes(claim.status)) {
            actionHtml += `<button class="btn btn-secondary" type="button" data-withdraw="${escapeHtml(claim.id)}" style="margin-top:6px;">I do not want this reward</button>`;
          }
          let chip;
          if (claim && c._past) chip = ['distributed', 'received', 'reserved'].includes(claim.status) ? '<span class="gr-chip ok">✓ Won</span>' : '';
          else if (claim && ['reserved', 'pending_confirmation', 'distributed', 'received', 'applied'].includes(claim.status)) chip = '<span class="gr-chip ok">✓ Claimed</span>';
          else if (claim && claim.status === 'waitlisted') chip = claim.queue_kind === 'standby'
            ? '<span class="gr-chip warn">Standby</span>'
            : '<span class="gr-chip warn">Waitlisted</span>';
          else if (claim && claim.status === 'not_eligible') chip = '<span class="gr-chip warn">On the list · not qualified yet</span>';
          else if (evalRow && !c._past) {
            chip = evaluateLocalCriteria(item.criteria, evalRow)
              ? `<span class="gr-chip ok">✓ You qualify${locked ? '' : ' so far'}</span>`
              : `<span class="gr-chip no">✗ ${escapeHtml(needMoreText(item, evalRow))}</span>`;
          } else if (c._past || !info.canPick) chip = '';
          else chip = info.state === 'collecting' ? '<span class="gr-chip wait">Upload screenshot to check</span>' : '<span class="gr-chip no">No points for these dates</span>';
          const leftN = Math.max(0, Number(item.quantity) - filled);
          const leftChip = c._past ? '' : leftN > 0
            ? `<span class="gr-chip ${leftN <= 1 ? 'warn' : 'wait'}"><b>${leftN}</b> of ${escapeHtml(item.quantity)} left</span>`
            : `<span class="gr-chip no">All ${escapeHtml(item.quantity)} taken${counts.waitlisted ? ` · ${counts.waitlisted} waiting` : ''}</span>`;
          div.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><span style="font-weight:700;font-size:16px;">${escapeHtml(item.name)}</span>${chip}</div>
            <div style="margin:4px 0;">${leftChip}</div>
            <div style="color:var(--text-muted);font-size:13px;">${escapeHtml(criteriaText(item.criteria))}</div>
            <div style="margin-top:8px;">${actionHtml}</div>`;
          host.appendChild(div);
          div.querySelector('[data-promote]')?.addEventListener('click', async (ev) => {
            const res = await api(`${base()}/rewards/claims/${encodeURIComponent(ev.currentTarget.getAttribute('data-promote'))}/confirm-promotion`, { method: 'POST', body: JSON.stringify({}) });
            if (res) { toast('Slot confirmed.', 'success'); loadMyStatus(); }
          });
          div.querySelector('[data-withdraw]')?.addEventListener('click', async (ev) => {
            const res = await api(`${base()}/rewards/claims/${encodeURIComponent(ev.currentTarget.getAttribute('data-withdraw'))}/withdraw`, { method: 'POST', body: JSON.stringify({}) });
            if (res) { toast('Removed from your rewards list.', 'success'); loadMyStatus(); loadCampaigns(); }
          });
          div.querySelector('[data-received]')?.addEventListener('click', async (ev) => {
            const res = await api(`${base()}/rewards/claims/${encodeURIComponent(ev.currentTarget.getAttribute('data-received'))}/confirm-received`, { method: 'POST', body: JSON.stringify({}) });
            if (res) { toast('Marked as received.', 'success'); loadMyStatus(); }
          });
          const input = pickable ? div.querySelector('input[data-pick]') : null;
          if (input) {
            input.checked = pickedRewards.has(item.id);
            picks.push({ input, campaignId: c.id, itemId: item.id, name: item.name, single: !c.allow_multiple_rewards });
            input.addEventListener('change', () => {
              if (input.checked && !c.allow_multiple_rewards) {
                picks.forEach((other) => {
                  if (other.input !== input && other.campaignId === c.id) {
                    other.input.checked = false;
                    pickedRewards.delete(other.itemId);
                  }
                });
              }
              if (input.checked) pickedRewards.add(item.id); else pickedRewards.delete(item.id);
              bar.refresh();
            });
          }
        });
        bar.refresh();
        if (!host.childElementCount) host.innerHTML = '<p style="color:var(--text-muted);">No rewards in this campaign yet.</p>';
      });
    });
    if (campaigns.length === open.length) box.appendChild(bar.element);
  }

  async function loadCampaigns() {
    const [openRes, distributingRes, closedRes, completedRes] = await Promise.all([
      api(`${base()}/rewards/campaigns?status=open`, { cache: !readFresh }),
      api(`${base()}/rewards/campaigns?status=distributing`, { cache: !readFresh }),
      api(`${base()}/rewards/campaigns?status=closed`, { cache: !readFresh }),
      api(`${base()}/rewards/campaigns?status=completed`, { cache: !readFresh }),
    ]);
    if (!stillActive()) return;
    if (openRes === null) {
      campaignsLoadFailed = true;
      renderCampaigns(cachedCampaignData);
      return;
    }
    campaignsLoadFailed = false;
    cachedCampaignData = {
      open: [...(openRes?.campaigns || []), ...(distributingRes?.campaigns || [])],
      past: [...(closedRes?.campaigns || []), ...(completedRes?.campaigns || [])],
    };
    renderCampaigns(cachedCampaignData);
  }

  function loadAll() {
    if (!guildId) { toast('Choose your guild first.', 'warning'); return; }
    State.currentGuildId = guildId;
    localStorage.setItem('moonstomper_guild', guildId);
    // Restore queued/resume state first so a pending check is not hidden by
    // the normal score fetch.
    restoreUploadState();
    loadWeekClose();
    Promise.allSettled([loadMyStatus(), loadCampaigns()]);
  }

  function openGuildPicker() {
    const approvedGuilds = userGuilds.filter((g) => g.approved);
    const joinedNotAccepted = userGuilds.filter((g) => !g.approved && g.joined);
    const notJoined = userGuilds.filter((g) => !g.approved && !g.joined);
    const pickRow = (g, desc, btnLabel) =>
      `<div class="gr-joinrow mp-gr-pickrow" data-gr-pick-row data-name="${escapeHtml(String(g.name || '').toLowerCase())}">
        <div class="mp-gr-pickmain">
          <span class="mp-guild-name">${escapeHtml(g.name)}</span>
          ${desc ? `<span class="mp-field-help">${escapeHtml(desc)}</span>` : ''}
        </div>
        <button class="btn btn-secondary btn-sm mp-gr-rowbtn" type="button" data-gr-pick="${escapeHtml(g.id)}">${escapeHtml(btnLabel)}</button>
      </div>`;
    const bodyHtml = `
      <p class="mp-muted-copy">This becomes your main guild. If you are not accepted there yet, that guild's leader needs to approve you first.</p>
      <label class="mp-field-label">Search by name
        <input id="gr-picker-search" class="input" type="search" placeholder="Search guilds by name" autocomplete="off">
      </label>
      ${approvedGuilds.length ? '<p class="mp-gr-section-label">Accepted guilds</p><div class="gr-joinlist">' + approvedGuilds.map((g) => pickRow(g, g.acceptedViaLeader ? 'You lead this guild' : 'Accepted', 'Choose')).join('') + '</div>' : ''}
      ${joinedNotAccepted.length ? '<p class="mp-gr-section-label">In the Discord server — not accepted yet</p><div class="gr-joinlist">' + joinedNotAccepted.map((g) => pickRow(g, 'Needs leader approval', 'Choose')).join('') + '</div>' : ''}
      ${notJoined.length ? '<p class="mp-gr-section-label">More guilds</p><div class="gr-joinlist">' + notJoined.map((g) => pickRow(g, 'Not joined yet', 'Choose')).join('') + '</div>' : ''}
      ${!userGuilds.length ? '<p class="mp-muted-copy">No guilds found automatically. Paste a Guild ID below.</p>' : ''}
      <div class="mp-gr-manual">
        <label class="mp-field-label">Guild ID
          <input id="gr-picker-input" class="input" type="text" inputmode="numeric" placeholder="Paste guild ID">
        </label>
        <p id="gr-picker-manual-err" role="alert" class="field-error" hidden>Enter a guild ID to continue.</p>
        <button class="btn btn-primary mp-btn-full" type="button" data-gr-picker-manual>Continue with this guild</button>
      </div>`;
    const handle = openOverlay({
      title: 'Choose your guild',
      bodyHtml,
      cancelLabel: 'Close',
      initialFocus: '#gr-picker-search',
    });
    const card = handle.element;
    const selectMain = async (id) => {
      guildId = String(id);
      State.currentGuildId = guildId;
      localStorage.setItem('moonstomper_guild', guildId);
      localStorage.setItem('gr_guild_id', guildId);
      await api('/api/guild-rewards/main-guild', { method: 'POST', body: JSON.stringify({ guildId }) });
      handle.close(true);
      if (routeStill(pageAtRender)) renderGuildRewards();
    };
    card.querySelectorAll('[data-gr-pick]').forEach((b) => {
      b.addEventListener('click', () => selectMain(b.getAttribute('data-gr-pick')));
    });
    card.querySelector('#gr-picker-search')?.addEventListener('input', (e) => {
      const q = String(e.target.value || '').trim().toLowerCase();
      card.querySelectorAll('[data-gr-pick-row]').forEach((row) => {
        row.hidden = Boolean(q && !(row.getAttribute('data-name') || '').includes(q));
      });
    });
    card.querySelector('[data-gr-picker-manual]')?.addEventListener('click', () => {
      const inp = card.querySelector('#gr-picker-input');
      const err = card.querySelector('#gr-picker-manual-err');
      const v = inp?.value.trim();
      if (!v) {
        if (err) err.hidden = false;
        try { inp?.focus(); } catch {}
        return;
      }
      if (err) err.hidden = true;
      selectMain(v);
    });
    card.querySelector('#gr-picker-input')?.addEventListener('input', (e) => {
      const err = card.querySelector('#gr-picker-manual-err');
      if (err && String(e.target.value || '').trim()) err.hidden = true;
    });
  }
  $('gr-guild-change')?.addEventListener('click', openGuildPicker);
  $('gr-request-membership')?.addEventListener('click', async () => {
    const res = await api(`${base()}/activity/membership/request`, { method: 'POST', body: JSON.stringify({}) });
    if (res) { toast('Request sent. A guild leader needs to approve you.', 'success'); if (routeStill(pageAtRender)) renderGuildRewards(); }
  });
  // Guild change is handled by openGuildPicker above (chip + Change).
  // G11: retry a queued upload when the connection returns.
  onlineRetry = () => {
    if (!stillActive()) return;
    if (queuedUpload?.blob && !isOffline()) retryQueuedUpload();
  };

  if (isAdmin) {
    const pad2 = (n) => String(n).padStart(2, '0');
    const openLeaderTools = async (tab) => {
      const mod = await import('./guildRewardsManage.js?v=20261214-51');
      mod.openManage({
        container, guildId, base, api, toast, escapeHtml,
        guildName: currentGuildName,
        createReward,
        tab,
        defaultDeadlineMs: cycleDeadlineInstant(1, '15:00', '1week', 1).getTime(),
        onBack: () => (manageMode ? window.navigate?.('manage') : renderGuildRewards()),
      });
    };
    $('gr-manage-btn')?.addEventListener('click', () => window.navigate?.('manage-rewards'));
    if (manageMode) openLeaderTools('rewards');

    async function createReward({ name, points, qty, deadlineMs, startsAtMs, repeatOpts }) {
    const item = {
      name,
      quantity: qty,
      criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: points }] },
    };
    if (repeatOpts) {
      const repeat = repeatOpts.repeat;
      const interval = repeat === '2week' ? 2 : 1;
      // Repeats keep the leader's chosen start/end clock times. The first
      // generated round opens on the next Tuesday 00:00 UTC so the round
      // created above is not duplicated.
      const baseStart = Number(repeatOpts.startsAtMs);
      const chosenStart = Number.isFinite(baseStart) ? baseStart : Date.now();
      const chosenEnd = Number(repeatOpts.endsAtMs);
      const first = nextRepeatCycleStart(new Date());
      const durationHours = Number.isFinite(chosenEnd) && chosenEnd > chosenStart
        ? Math.max(0.01, Math.round(((chosenEnd - chosenStart) / 3600000) * 100) / 100)
        : 159;
      const res = await api(`${base()}/rewards/schedules`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Repeating rewards',
          recurrence_type: repeat === 'month' ? 'monthly_day' : 'weekly',
          recurrence_interval: interval,
          timezone: 'UTC',
          start_at: first.toISOString(),
          run_time: `${pad2(first.getUTCHours())}:${pad2(first.getUTCMinutes())}`,
          duration_hours: durationHours,
          auto_open: true,
          allow_multiple_rewards: true,
          dataset_week_offset_weeks: -1,
          submission_deadline_weekday: 1,
          submission_deadline_time: '15:00',
          submission_deadline_timezone: 'UTC',
          items: [item],
        }),
      });
      if (res) { toast(`Repeating reward created. First runs ${first.toUTCString()}.`, 'success'); } else return false;
    } else {
      if (!Number.isFinite(deadlineMs)) { toast('Choose a claim deadline.', 'warning'); return false; }
      // The reward is for the newest week in the answer: the running one while
      // uploads are open, otherwise the one that just closed.
      // The server knows this guild's own deadline; the rule in rewardsFlow.js
      // is the default one, for when it does not answer.
      const week = await api(`${base()}/activity/deadline`, { cache: false, silent: true }).catch(() => null);
      let target = week?.rewardWeek || submissionWeekKeyAt(new Date(), -1);
      try {
        const built = await api(`${base()}/activity/weekly/build-lock`, { method: 'POST', body: JSON.stringify({ weekKey: week?.submissionWeek || submissionWeekKeyAt(new Date()) }) });
        const weeks = (built?.targets || []).map((t) => t.week_key).filter(Boolean).sort();
        if (weeks.length) target = weeks[weeks.length - 1];
      } catch {}
      const listData = await api(`${base()}/rewards/campaigns`);
      // Prefer a campaign that is already open so a stray draft never
      // captures the new reward and hides it from members.
      const sameWeek = (listData?.campaigns || []).filter((c) => c.week_key === target && (c.status === 'draft' || c.status === 'open'));
      const existing = sameWeek.find((c) => c.status === 'open') || sameWeek[0];
      let campaignId = null;
      if (!existing) {
        const res = await api(`${base()}/rewards/campaigns`, {
          method: 'POST',
          body: JSON.stringify({ title: 'Guild Rewards', weekKey: target, opensAt: startsAtMs, closesAt: deadlineMs, allowMultipleRewards: true, items: [item] }),
        });
        if (res) campaignId = res.campaign.id;
      } else {
        // One shared window per round: editing the dates in the form updates
        // the campaign the new reward joins too.
        const dates = {};
        if (Number.isFinite(startsAtMs) && Number(existing.opens_at) !== startsAtMs) dates.opensAt = startsAtMs;
        if (Number.isFinite(deadlineMs) && Number(existing.closes_at) !== deadlineMs) dates.closesAt = deadlineMs;
        if (Object.keys(dates).length) {
          await api(`${base()}/rewards/campaigns/${encodeURIComponent(existing.id)}`, { method: 'PATCH', body: JSON.stringify(dates) });
        }
        const res = await api(`${base()}/rewards/campaigns/${encodeURIComponent(existing.id)}/items`, { method: 'POST', body: JSON.stringify(item) });
        if (res) campaignId = existing.id;
      }
      if (campaignId) {
        // Publish immediately: members can apply now, eligibility is
        // evaluated when the weekly snapshot locks.
        // Already-open campaigns just gain the new reward; only drafts need opening.
        const alreadyOpen = Boolean(existing && existing.status === 'open');
        // Retry the open call: a slow or busy server used to leave the reward
        // as a draft that members could not see.
        let opened = alreadyOpen;
        for (let attempt = 0; !opened && attempt < 3; attempt++) {
          const openRes = await api(`${base()}/rewards/campaigns/${encodeURIComponent(campaignId)}/open`, { method: 'POST', body: JSON.stringify({}) });
          opened = Boolean(openRes);
          if (!opened) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
        if (opened) toast('Reward added and now open for members.', 'success');
        else toast('Reward saved but members cannot see it yet. Open Manage > Rewards and press "Show to members".', 'warning');
      }
      loadCampaigns();
      if (!campaignId) return false;
    }
    return true;
    }


  }

  if (guildId) loadAll();
}
