import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import cookieParser from 'cookie-parser';
import { signAuthToken, verifyAuthToken } from './authTokens.js';
import { computeGuildClaims, permissionBits, PERM_ADMINISTRATOR, PERM_MANAGE_GUILD } from './guildClaims.js';
import { commandHistoryConditions, getCommandCount, getCommandDailyActivity, getRecentCommands, getCommandTotals, getTopCommands, getTopUsers } from '../utils/commandMetrics.js';
import { participantsInState, turnoutSummary } from '../utils/turnout.js';
import { effectiveHealerFlag } from '../utils/healerRole.js';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { LRUCache } from 'lru-cache';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import multer from 'multer';


import { probeMediaMetadata } from '../utils/mediaMetadata.js';
import { beginShutdown, armHardExit, flushAllBeforeExit } from '../utils/shutdown.js';
import { allowedExtension, ALLOWED_MEDIA_EXTS, ALLOWED_STICKER_EXTS, randomFilename, sanitizeName, resolveUploadedFile, UploadValidationError, safeServingType, safeMediaHeaders } from '../utils/uploadUtils.js';

import { createAuthMiddleware } from './middleware/auth.js';
import { AD_CSP_EXTRAS, injectAdsenseScript, isAppEmbedQuery } from './adsConfig.js';
import { SERVER_PAGE_REDIRECTS, querySuffix } from './public/js/route-redirects.js';
import { registerClusterRoutes } from './routes/cluster.js';
import { registerOwnerRoutes } from './routes/owner.js';
import { registerBetaRoutes, closeBetaStreams } from './routes/beta.js';
import { registerBetaVoiceRoutes, shutdownVoice, authorizeVoiceBridge } from './routes/betaVoice.js';
import { rejectUpgrade } from './routes/voiceUpgrade.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerInvitationRoutes } from './routes/invitations.js';
import { registerOwnerStorageRoutes } from './routes/ownerStorage.js';
import { registerUpdateRoutes } from './routes/updates.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerMessagingRoutes } from './routes/messaging.js';
import { registerGuildRewardRoutes } from './routes/guildRewards.js';
import { registerCodeRoutes } from './routes/codes.js';
import { registerWwmRoutes } from './routes/wwm.js';
import { createAppAuthMiddleware } from './middleware/appAuth.js';
import { initMessagingHub, getMessagingHub, closeMessagingHub } from '../services/messagingHub.js';
import { initGithubMediaStore, uploadMediaAsset, streamMediaAsset, deleteMediaAsset, getMediaConfig } from '../services/githubMediaStore.js';
import { createNotificationEngine } from '../services/notificationEngine.js';
import { isUserActive } from '../services/discordPresence.js';
import { createTracingMiddleware, tracingRecord } from '../utils/tracer.js';
import { APP_LINK_CODES_SCHEMA_SQL, APP_LINK_CODE_COLUMN_MIGRATIONS, MEDIA_CHUNKS_SCHEMA_SQL, WIKI_MEDIA_COLUMNS, CUSTOM_STICKER_COLUMNS } from '../database/schema/features.js';
import { createCompression } from '../utils/compression.js';
import { encryptApiKey, decryptApiKey, isEncryptionConfigured } from '../utils/crypto.js';



if (!BigInt.prototype._originalToJSON) {
  BigInt.prototype._originalToJSON = BigInt.prototype.toJSON;
  BigInt.prototype.toJSON = function() {
    const val = Number(this);
    return val <= Number.MAX_SAFE_INTEGER && val >= Number.MIN_SAFE_INTEGER ? val : this.toString();
  };
}


import { botBridge } from '../services/botBridge.js';
import { eventBus, Events } from '../services/eventBus.js';


import { db as memoryDb, triggerAsyncTursoSync } from '../database/memoryDb.js';
import { getDbMode, syncDatabases, invalidateTursoCache, memoryGet, memoryAll, memoryRun, memoryBatch, getSyncStatus } from '../database/turso.js';
import { getGithubDbSyncStatus, saveAllGithubTables, restoreFromGithubStructured, markTableDirty } from '../database/githubDbSync.js';
import { getRenderServiceHealth } from '../utils/renderApi.js';
import { fetchClusterTelemetry } from '../utils/clusterStatusTelemetry.js';
import { logger } from '../utils/logger.js';
import { getClientIp, trustedProxyHops } from '../utils/clientIp.js';
import { getClientInstance } from '../utils/clientInstance.js';





function loadEventsDb() {
  return import('../database/eventsDb.js');
}
function loadEventRolesDb() {
  return import('../database/eventRolesDb.js');
}
function safeModuleExport(mod, name) {
  try {
    const v = mod ? mod[name] : undefined;
    return typeof v === 'function' ? v : null;
  } catch {
    return null;
  }
}

function tokenGuildIdSet(user, ...keys) {
  const ids = new Set();
  for (const key of keys) {
    const list = user?.[key];
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      const id = typeof e === 'string' ? e : (e?.id || e?.guild_id || null);
      if (id) ids.add(String(id));
    }
  }
  return ids;
}

async function getSavedMainGuildId(userId) {
  try {
    const { getMainGuildId } = await import('../database/rewardDb.js');
    const main = getMainGuildId(userId);
    return main ? String(main) : null;
  } catch {
    return null;
  }
}

// Guild scope for member-facing event/tournament lists: an event is only
// shown in the guild selected on the user's profile (their main guild), so
// one server's events never appear in another server's view. Falls back to
// the guilds on the user's token. Null = no scope (owner, guest, legacy
// token without guild info) and everything is visible.
async function resolveEventGuildScope(user) {
  if (!user || user.role === 'owner') return null;
  const main = await getSavedMainGuildId(user.userId);
  if (main) return new Set([main]);
  const ids = tokenGuildIdSet(user, 'sharedGuilds', 'managedGuilds');
  return ids.size ? ids : null;
}

function eventInScope(scope, ev) {
  return !scope || (ev?.guild_id != null && scope.has(String(ev.guild_id)));
}







async function getEventWithPullRecovery(eventId) {
  const { getEvent } = await loadEventsDb();
  let event = await getEvent(eventId);
  if (!event) {
    const ci = getClientInstance() || clientInstance;
    if (ci && ci.isDummy) {
      try {
        const { pullFromGithubIfStale } = await import('../database/githubDbSync.js');
        await pullFromGithubIfStale(60000);
      } catch {}
      event = await getEvent(eventId);
    }
  }
  return event;
}

// G1: accept #RGB / #RRGGBB (with or without leading #) and return #RRGGBB.
function normaliseHex(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
  if (!m) return null;
  const hex = m[1];
  if (hex.length === 3) return '#' + hex.split('').map(ch => ch + ch).join('');
  return '#' + hex;
}

// G3: custom_messages_json accepts a plain object, null, or a JSON string
// encoding an object/null. Returns { ok, value } and never invent non-objects.
function parseCustomMessagesInput(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null) return { ok: true, value: null };
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed };
      return { ok: false };
    } catch {
      return { ok: false };
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, value: raw };
  return { ok: false };
}

// The app offers "daily". The scheduler knows weekly with chosen days, so daily
// is stored as every day of the week; it used to run once a week.
const EVERY_DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getEventWinnersForLock(event) {
  if (!event) return [];
  if (Array.isArray(event.winners)) return event.winners;
  if (Array.isArray(event.winners_json)) return event.winners_json;
  if (typeof event.winners_json === 'string' && event.winners_json.trim()) {
    try {
      const parsed = JSON.parse(event.winners_json);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  return [];
}

// Section 6.1 P3: matches made only of BYEs do not count as a started bracket.
function isBracketStartedFromMatches(matches) {
  return (matches || []).some(m => !(m.player_ids || []).every(p => String(p).toUpperCase().includes('BYE')));
}

function valuesEqualForLock(a, b) {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (typeof a === 'object' || typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return Boolean(Number(a) ? 1 : 0) === Boolean(Number(b) ? 1 : 0) || Boolean(a) === Boolean(b);
  }
  return String(a) === String(b);
}

function normalizeFieldForCompare(f, index = 0) {
  const toJsonString = (v, fallback) => {
    if (v === undefined || v === null) return JSON.stringify(fallback);
    if (typeof v === 'string') {
      try { return JSON.stringify(JSON.parse(v)); } catch { return JSON.stringify(v); }
    }
    try { return JSON.stringify(v); } catch { return JSON.stringify(fallback); }
  };
  return {
    id: f.id || null,
    field_key: f.field_key || `field_${index}`,
    label: f.label || `Field ${index + 1}`,
    field_type: f.field_type || 'text',
    options: toJsonString(f.options !== undefined ? f.options : f.options_json, []),
    required: (f.required ? 1 : 0),
    validation_rules: toJsonString(f.validation_rules !== undefined ? f.validation_rules : f.validation_rules_json, {})
  };
}

function customFieldsCoreEqual(existingFields, incomingFields) {
  const a = (existingFields || []).map(normalizeFieldForCompare);
  const b = (incomingFields || []).map(normalizeFieldForCompare);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (const k of ['field_key', 'label', 'field_type', 'options', 'required', 'validation_rules']) {
      if (String(a[i][k]) !== String(b[i][k])) return false;
    }
  }
  return true;
}

async function buildChannelsAndRolesForGuild(guildId) {
  try {
    const botClient = getClientInstance() || clientInstance;
    if (botClient && !botClient.isDummy && botClient.guilds) {
      const guild = botClient.guilds.cache?.get(guildId)
        || await (typeof botClient.guilds.fetch === 'function' ? botClient.guilds.fetch(guildId).catch(() => null) : null);
      if (guild) {
        let channelsList = [];
        if (guild.channels) {
          const cache = guild.channels.cache;
          channelsList = (cache && cache.size > 0)
            ? Array.from(cache.values())
            : Array.from(((typeof guild.channels.fetch === 'function' ? await guild.channels.fetch().catch(() => null) : null) || new Map()).values());
        }
        const channels = channelsList
          .filter(c => c && (typeof c.isTextBased === 'function' ? c.isTextBased() : c.isTextBased) && !(typeof c.isThread === 'function' ? c.isThread() : c.isThread))
          .map(c => ({ id: c.id, name: c.name }));
        // Voice/stage channels for the event editor's dedicated-voice picker (C10).
        const voiceChannels = channelsList
          .filter(c => c && (c.type === 2 || c.type === 13 || (typeof c.isVoiceBased === 'function' && c.isVoiceBased())))
          .map(c => ({ id: c.id, name: c.name, type: 2 }));
        let rolesList = [];
        if (guild.roles) {
          const cache = guild.roles.cache;
          rolesList = (cache && cache.size > 0)
            ? Array.from(cache.values())
            : Array.from(((typeof guild.roles.fetch === 'function' ? await guild.roles.fetch().catch(() => null) : null) || new Map()).values());
        }
        const roles = rolesList
          .filter(r => r && r.name !== '@everyone')
          .map(r => ({ id: r.id, name: r.name, color: r.hexColor }));
        return { channels, voiceChannels, roles };
      }
    }
    if (process.env.DISCORD_TOKEN) {
      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      const channelsData = await rest.get(Routes.guildChannels(guildId)).catch(() => []);
      const rolesData = await rest.get(Routes.guildRoles(guildId)).catch(() => []);
      const channels = (channelsData || [])
        .filter(c => [0, 5].includes(c.type))
        .map(c => ({ id: c.id, name: c.name }));
      const voiceChannels = (channelsData || [])
        .filter(c => [2, 13].includes(c.type))
        .map(c => ({ id: c.id, name: c.name, type: 2 }));
      const roles = (rolesData || [])
        .filter(r => r && r.name !== '@everyone')
        .map(r => ({ id: r.id, name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : '#99AAB5' }));
      return { channels, voiceChannels, roles };
    }
    return { channels: [], voiceChannels: [], roles: [] };
  } catch (e) {
    return { channels: [], voiceChannels: [], roles: [] };
  }
}





function maskSecret(value) {
  const s = String(value || '');
  if (s.length <= 10) return '••••';
  return s.slice(0, 4) + '••••••••' + s.slice(-4);
}








const GUEST_COOKIE = 'ms_guest';
const GUEST_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const GUEST_ID_RE = /^guest_[0-9a-f]{16}$/;


const MAX_CHAT_IMAGE_CHARS = 3 * 1024 * 1024;

function parseCookieHeader(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    out[key] = part.slice(i + 1).trim();
  }
  return out;
}

function guestSignature(id) {
  return crypto.createHmac('sha256', JWT_SECRET).update('guest|' + id).digest('base64url');
}


function readGuestId(req) {
  const raw = req?.cookies?.[GUEST_COOKIE]
    ?? parseCookieHeader(req?.headers?.cookie || '')[GUEST_COOKIE];
  if (typeof raw !== 'string') return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!GUEST_ID_RE.test(id) || !sig) return null;
  const expected = guestSignature(id);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return id;
}

function newGuestId() {
  return 'guest_' + crypto.randomBytes(8).toString('hex');
}

function guestIdentity(req, res) {
  let id = readGuestId(req);
  if (!id) {
    id = newGuestId();
    if (res && typeof res.cookie === 'function') {
      res.cookie(GUEST_COOKIE, id + '.' + guestSignature(id), {
        httpOnly: true,
        sameSite: 'lax',
        secure: Boolean(req.secure || req.headers?.['x-forwarded-proto'] === 'https'),
        maxAge: GUEST_COOKIE_MAX_AGE_MS,
        path: '/',
      });
    }
  }
  return { userId: id, username: 'Wanderer' };
}















async function loadEventForGuild(req, res) {
  const { guildId, eventId } = req.params;
  const event = await getEventWithPullRecovery(eventId);
  if (!event) {
    res.status(404).json({ error: 'Event not found' });
    return null;
  }


  if (req.user?.role === 'owner') return event;
  if (String(event.guild_id) !== String(guildId)) {
    res.status(404).json({ error: 'Event not found' });
    return null;
  }
  return event;
}
import { getBotState, getBotRole, getLastHeartbeatTime } from '../utils/syncManager.js';
import { clearDbCaches } from '../database/db.js';
import { getCachedPrimaryUrl, getCachedStatus, getSelf, getClusterStatus, getClusterConfig, startClusterMonitor, isSelfPrimary } from '../utils/instanceRegistry.js';
import { isSessionRevoked } from '../database/appChatDb.js';
import { isValidClusterSecret, isLocalRequestHost, requestHostMatchesPrimary, isClusterInfoRequestAllowed } from '../utils/clusterHosts.js';
import { INNER_WAYS_DB, WEAPONS_LIST, SECTS_LIST, findInnerWay } from '../utils/innerWays.js';
import { wwmCatalogue } from '../wwm/catalogue.js';
import { isSafeRedirectTarget } from '../utils/dashboardLinks.js';
import { generateChatStreamResponse } from '../utils/groqChat.js';
import { createBandwidthMiddleware, getBandwidthStats } from '../utils/bandwidthMeter.js';
import { reindexWikiKnowledge, processKnowledgeDiscovery, approveProposal, rejectProposal, indexSingleWikiPage, unindexWikiPage } from '../services/knowledgeEngine.js';
import { findWikiRecommendations, buildWikiGuideSynthesis, synthesizeWikiAnswerWithAI, findCoreKnowledgeRecommendations, extractQueryTokens } from '../services/wikiRecommender.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


const getPort = () => parseInt(process.env.PORT || process.env.SERVER_PORT || process.env.DASHBOARD_PORT || '9303', 10);
const JWT_SECRET = process.env.JWT_SECRET;



if (!JWT_SECRET || JWT_SECRET.length < 32) {
  logger.error('[Security] JWT_SECRET must be set and at least 32 characters long. Set a strong random value in .env.');
  process.exit(1);
}

if (process.env.DEV_MODE === 'true') {
  if (process.env.NODE_ENV === 'production') {
    logger.error('[Security] DEV_MODE=true is not allowed with NODE_ENV=production. Refusing to start.');
    process.exit(1);
  }
  console.warn('[Security] DEV_MODE=true is set: dev login and auth bypasses are ENABLED. Never enable this in production.');
}
if (!process.env.BOT_OWNER_ID || !process.env.BOT_OWNER_ID.trim()) {
  logger.error('[Security] BOT_OWNER_ID is empty. Set your Discord user ID in .env.');
  process.exit(1);
}
const OWNER_ID = process.env.BOT_OWNER_ID.trim();
let clientInstance = null;

// --- OAuth state (SA-06): the cookie holds the exact state sent to Discord,
// including the encoded next-target segment. The callback requires that
// cookie to match (every login flow runs in a real browser), the embedded
// issue time bounds its life, and each state is consumed once.
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export function createOAuthState(safeNext = '', now = Date.now()) {
  const raw = now.toString(16).padStart(12, '0') + crypto.randomBytes(10).toString('hex');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(raw + '|' + safeNext).digest('hex').slice(0, 32);
  const base = `${raw}.${sig}`;
  return safeNext ? `${base}.${Buffer.from(safeNext, 'utf8').toString('base64url')}` : base;
}

export function checkOAuthState(state, storedState, usedStates, now = Date.now()) {
  const fail = { ok: false, next: '' };
  if (typeof state !== 'string' || !state || typeof storedState !== 'string' || !storedState) return fail;
  const parts = state.split('.');
  const stateId = parts.slice(0, 2).join('.');
  const fresh = /^[0-9a-f]{32}\./.test(stateId)
    && Math.abs(now - parseInt(stateId.slice(0, 12), 16)) <= OAUTH_STATE_TTL_MS
    && !(usedStates && usedStates.has(stateId));
  if (!fresh) return fail;
  if (usedStates) usedStates.set(stateId, true);
  const a = Buffer.from(state);
  const b = Buffer.from(storedState);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail;
  let next = '';
  if (parts.length > 2) {
    try {
      const decoded = Buffer.from(parts.slice(2).join('.'), 'base64url').toString('utf8');
      if (decoded && isSafeRedirectTarget(decoded)) next = decoded;
    } catch {}
  }
  const expect = crypto.createHmac('sha256', JWT_SECRET).update((parts[0] || '') + '|' + next).digest('hex').slice(0, 32);
  const sig = parts[1] || '';
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return fail;
  return { ok: true, next };
}

export function hasValidClusterSecret(req) {
  return isValidClusterSecret(req?.headers?.['x-cluster-secret']);
}

export function requireSignedIn(req, res, next) {
  if (req.user) return next();
  return res.status(401).json({ error: 'Sign in required.' });
}

// Naive event times are wall-clock times in the client's zone (timeZone or
// utcOffsetMinutes when sent) and otherwise UTC - never the host timezone.
export function parseEventTimeValue(val, opts = {}) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Date) return val.getTime();
  const str = String(val).trim();
  if (!str) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly.map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
    return Date.UTC(y, mo - 1, d);
  }
  const naive = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(str);
  if (naive) {
    const y = Number(naive[1]); const mo = Number(naive[2]); const d = Number(naive[3]);
    const h = Number(naive[4]); const mi = Number(naive[5]);
    const s = naive[6] ? Number(naive[6]) : 0;
    const ms = naive[7] ? Number(naive[7].padEnd(3, '0')) : 0;
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 59) return null;
    const wallUtc = Date.UTC(y, mo - 1, d, h, mi, s, ms);
    const offsetMin = Number(opts.utcOffsetMinutes);
    if (opts.utcOffsetMinutes !== undefined && opts.utcOffsetMinutes !== null && opts.utcOffsetMinutes !== ''
      && Number.isFinite(offsetMin) && offsetMin >= -720 && offsetMin <= 840) {
      return wallUtc - offsetMin * 60000;
    }
    if (typeof opts.timeZone === 'string' && opts.timeZone) {
      try {
        const offsetAt = (utcMs) => {
          const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: opts.timeZone, hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          }).formatToParts(new Date(utcMs));
          const get = (t) => Number(parts.find((p) => p.type === t)?.value);
          return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
            - Math.floor(utcMs / 1000) * 1000;
        };
        let utc = wallUtc - offsetAt(wallUtc);
        utc = wallUtc - offsetAt(utc);
        return utc;
      } catch { return null; }
    }
    return wallUtc;
  }
  const parsed = new Date(str).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

const assetTextCache = new LRUCache({ max: 200, maxSize: 8 * 1024 * 1024, maxEntrySize: 2 * 1024 * 1024, sizeCalculation: (entry) => entry.text.length + 1 });

export async function readCachedTextFile(filePath) {
  const st = await fs.promises.stat(filePath);
  const hit = assetTextCache.get(filePath);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text;
  const text = await fs.promises.readFile(filePath, 'utf8');
  assetTextCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, text });
  return text;
}

// Render names the deployed commit. The same code keeps its version over the
// daily restart, so browsers keep their files and nobody is asked to reload.
const DEPLOYED_COMMIT = String(process.env.RENDER_GIT_COMMIT || '').slice(0, 12);
const BUILD_VERSION = DEPLOYED_COMMIT || String(Date.now());
let APP_CACHE_VERSION = BUILD_VERSION;



let PACKAGE_VERSION = '1.0.0';
try {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
  if (pkg?.version) PACKAGE_VERSION = String(pkg.version);
} catch {  }

export function getAppCacheVersion() {
  return APP_CACHE_VERSION;
}

export function bumpAppCacheVersion() {
  APP_CACHE_VERSION = String(Date.now());
  broadcastWS({ event: 'cache_bump', version: APP_CACHE_VERSION });
  return APP_CACHE_VERSION;
}
const discordAuthCache = new LRUCache({ max: 500, ttl: 1000 * 60 * 5 });
const metadataCache = new LRUCache({ max: 2, ttl: 1000 * 60 * 30 });
// Option lists come from the WWM catalogue; a scan that adds a name clears them.
wwmCatalogue.onChange(() => metadataCache.clear());

// Inner way rows for option/wiki endpoints: catalogue names (official site +
// scans + static) with the bot's static details where it has them.
async function wwmInnerWayRows() {
  let entries;
  try { entries = await wwmCatalogue.list('inner_way'); } catch { entries = null; }
  if (!entries || !entries.length) entries = Object.keys(INNER_WAYS_DB).map((name) => ({ name, officialId: null, iconUrl: null, source: 'static', aliases: [] }));
  return entries.map((e) => {
    const found = [e.name, ...(e.aliases || [])].map((n) => findInnerWay(n)).find(Boolean);
    const d = found?.data || null;
    return {
      name: e.name, type: d?.type || '', path: d?.path || '', weapons: d?.weapons || [],
      trigger_effect: d ? (d.trigger_effect || d.desc || '') : '',
      official_id: e.officialId || null, icon_url: e.iconUrl || null, source: e.source,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
async function wwmNames(type, fallback) {
  try { const names = await wwmCatalogue.listNames(type); if (names.length) return names; } catch { /* fall back */ }
  return [...fallback];
}
const guildCache = new LRUCache({ max: 100, ttl: 1000 * 30 });


let wss = null;
const WS_MAX_BUFFERED = 1024 * 1024;
function broadcastWS(payload) {
  if (!wss) return;
  let raw = null;
  try { raw = JSON.stringify(payload); } catch { return; }
  for (const client of wss.clients) {
    try {
      if (client.readyState !== 1) continue;
      if (client.bufferedAmount > WS_MAX_BUFFERED) {
        try { client.terminate(); } catch {}
        continue;
      }
      client.send(raw, (err) => { if (err) { try { client.terminate(); } catch {} } });
    } catch {
      try { client.terminate(); } catch {}
    }
  }
}


logger.on('log', (entry) => {
  broadcastWS({ event: 'log', data: entry });
});






const performanceHistory = {
  cpu: [],
  ram: [],
  timestamps: []
};

let startCpuUsage = process.cpuUsage();
let startCpuTime = process.hrtime();

const performanceTimer = setInterval(() => {
  const elapUsage = process.cpuUsage(startCpuUsage);
  const elapTime = process.hrtime(startCpuTime);
  startCpuUsage = process.cpuUsage();
  startCpuTime = process.hrtime();

  const elapTimeMs = elapTime[0] * 1000 + elapTime[1] / 1000000;
  const userMs = elapUsage.user / 1000;
  const systemMs = elapUsage.system / 1000;
  const cpuPercent = Math.min(100, Math.max(0, ((userMs + systemMs) / elapTimeMs) * 100));
  const ramPercent = (process.memoryUsage().heapUsed / process.memoryUsage().heapTotal) * 100;

  performanceHistory.cpu.push(cpuPercent);
  performanceHistory.ram.push(ramPercent);
  performanceHistory.timestamps.push(new Date().toLocaleTimeString());

  if (performanceHistory.cpu.length > 30) {
    performanceHistory.cpu.shift();
    performanceHistory.ram.shift();
    performanceHistory.timestamps.shift();
  }
}, 5000);
performanceTimer.unref?.();







async function computeUserRole(userId, guildsData) {
  const approvedRows = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
  const approvedGuildIds = (approvedRows || []).map(r => r.guild_id);
  const memberships = (Array.isArray(guildsData) ? guildsData : []).map((guild) => {
    const permissions = permissionBits(guild.permissions);
    return {
      id: guild.id,
      member: true,
      owner: Boolean(guild.owner),
      admin: (permissions & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR,
      manageGuild: (permissions & PERM_MANAGE_GUILD) === PERM_MANAGE_GUILD,
    };
  });
  return computeGuildClaims({ userId, ownerId: OWNER_ID, memberships, approvedGuildIds });
}

let isServerStarted = false;
// Set true only once HTTP is actually listening (all entry points complete
// DB hydration before binding). /health returns 503 until then.
let hydrationComplete = false;





export function setDashboardClient(clientInstanceParam) {
  if (clientInstanceParam) clientInstance = clientInstanceParam;
}





let _resourceManager = null;
try {
  _resourceManager = (await import('../utils/resourceManager.js')).default;
} catch {}






async function voiceStatus() {
  try {
    const mod = await import('../services/voiceBridge.js');
    const bindings = mod._test?.bindings;
    if (!bindings) return { available: false };
    const out = [];
    for (const b of bindings.values()) {
      out.push({
        guildId: b.guildId,
        channelId: b.channelId,
        status: b.connection?.state?.status ?? null,
        closeCode: b.connection?.state?.closeCode ?? null,
        reason: b.connection?.state?.reason ?? null,
        recoveryAttempts: b.recoveryAttempts ?? 0,
        rebuilding: !!b.rebuilding,
        selfLeaving: !!b.selfLeaving,
        mediaReady: !!b.media,
        recvStreams: b.media?.recv?.size ?? 0,
        speakingUsers: b.connection?.receiver?.speaking?.users?.size ?? 0,
      });
    }
    return { available: true, bindings: out };
  } catch (err) {
    console.error('[VoiceStatus] Failed to load voice bindings:', err);
    return { available: false, error: 'Voice status unavailable.' };
  }
}







export const API_RATE_LIMIT_CONFIG = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
});


export function createRateLimitKey() {
  return (req, res) => ipKeyGenerator(getClientIp(req), res);
}





export function createApiRateLimiter(keyGenerator = createRateLimitKey()) {
  const skipVoice = (req) => {
    const u = req.originalUrl || req.url || '';
    return u.startsWith('/api/beta/voice');
  };
  // Local dev gets a generous limit so dashboard preloads/reloads during
  // development do not burn the production 500/15min budget. The exported
  // API_RATE_LIMIT_CONFIG (production) is unchanged.
  if (process.env.DEV_MODE === 'true') {
    return rateLimit({
      windowMs: 60 * 1000,
      limit: 100000,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: API_RATE_LIMIT_CONFIG.message,
      keyGenerator,
      skip: skipVoice,
    });
  }
  return rateLimit({
    ...API_RATE_LIMIT_CONFIG,
    keyGenerator,
    skip: skipVoice,
  });
}

export function startDashboardServer(clientInstanceParam) {
  if (clientInstanceParam) clientInstance = clientInstanceParam;
  if (isServerStarted) {


    return;
  }
  isServerStarted = true;
  const PORT = getPort();

  // Encrypt any legacy plaintext Groq keys once the databases are up.
  // Readers accept both forms, so this is cleanup, not a migration gate.
  import('../services/guildService.js').then((m) => {
    let guildIds = null;
    try { guildIds = memoryDb.prepare('SELECT guild_id FROM guild_config').all().map((r) => r.guild_id); } catch {}
    return m.migratePlaintextGroqKeys(guildIds || undefined);
  }).catch(() => null);






  if (clientInstance && clientInstance.isDummy) {
    const parsedPullInterval = Number.parseInt(process.env.GITHUB_DB_PULL_INTERVAL_MS, 10);
    const pullIntervalMs = Number.isFinite(parsedPullInterval) && parsedPullInterval > 0
      ? parsedPullInterval
      : 5 * 60 * 1000;
    import('../database/githubDbSync.js').then(m => m.startGithubDbPullScheduler(pullIntervalMs)).catch(() => null);
  }


  const { requireAuth, optionalAuth, requireServerAdmin, requireOwner, requireGuildAccess, verifyGuildAdminLive, requireWikiRole, WIKI_ROLES } = createAuthMiddleware({

    JWT_SECRET,
    memoryDb,
    discordAuthCache,
    getClientInstance: () => clientInstance,
    OWNER_ID,
    tursoHelpers: { memoryGet }
  });
  const { requireAppAccount, optionalAppAccount } = createAppAuthMiddleware({ JWT_SECRET, OWNER_ID });
  const app = express();





  const demoLoginEnabled = () => process.env.DEMO_LOGIN_ENABLED === 'true';

  app.get('/api/dev/status', (req, res) => res.json({
    devMode: process.env.DEV_MODE === 'true',
    demoEnabled: demoLoginEnabled()
  }));



  app.post('/api/dev/login', express.json(), (req, res) => {
    if (process.env.DEV_MODE !== 'true') {
      return res.status(403).json({ error: 'Dev login is disabled in production.' });
    }
    const { role } = req.body || {};
    const validRoles = ['user', 'server_admin', 'owner'];
    const selectedRole = validRoles.includes(role) ? role : 'user';
    const devId = 'dev-' + crypto.randomBytes(4).toString('hex');
    let allCachedGuilds = [];
    try {
      const guildCache = clientInstance?.guilds?.cache;
      if (guildCache && typeof guildCache.keys === 'function') {
        allCachedGuilds = [...guildCache.keys()];
      } else if (guildCache instanceof Map) {
        allCachedGuilds = [...guildCache.keys()];
      } else {
        allCachedGuilds = [];
      }
    } catch {}
    const payload = {
      userId: selectedRole === 'owner' ? OWNER_ID : devId,
      username: `Dev-${selectedRole}`,
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: selectedRole,
      managedGuilds: selectedRole === 'server_admin' || selectedRole === 'owner' ? allCachedGuilds : [],
      sharedGuilds: allCachedGuilds
    };
    const token = signAuthToken(payload, { expiresIn: '4h', secret: JWT_SECRET });
    res.cookie('jwt_token', token, {
      httpOnly: true,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      maxAge: 4 * 60 * 60 * 1000
    });
    res.json({ success: true, role: selectedRole, userId: payload.userId, token, user: payload });
  });






  app.set('trust proxy', trustedProxyHops());



  app.use(cookieParser());

  app.use(createCompression());
  app.use(createBandwidthMiddleware());
  app.use(createTracingMiddleware());


  let _adsEnabled = false;
  let _adsEnabledLoadedAt = 0;
  const ADS_STATE_TTL_MS = 15 * 1000;

  async function getAdsEnabled({ force = false } = {}) {
    if (!force && _adsEnabledLoadedAt > 0 && (Date.now() - _adsEnabledLoadedAt) < ADS_STATE_TTL_MS) {
      return _adsEnabled;
    }
    try {
      const row = await memoryGet("SELECT stat_value FROM system_stats WHERE stat_key = 'ads_enabled'", [], { cacheable: false });
      _adsEnabled = Boolean(row && row.stat_value === 'true');
      _adsEnabledLoadedAt = Date.now();
    } catch {
      if (_adsEnabledLoadedAt === 0) _adsEnabled = false;
    }
    return _adsEnabled;
  }

  function setAdsEnabledCache(enabled) {
    _adsEnabled = Boolean(enabled);
    _adsEnabledLoadedAt = Date.now();
  }

  getAdsEnabled({ force: true }).catch(() => false);

  const DOC_ASSET_EXT_RE = /\.(?:js|mjs|wasm|onnx|gz|css|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|eot|json|map|txt|mp3|mp4|webm)(?:\?|$)/i;

  app.use(async (req, res, next) => {

    const isDynamic = req.path.startsWith('/api') || req.path.startsWith('/auth') || req.path === '/health';
    if (isDynamic) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (!DOC_ASSET_EXT_RE.test(req.path) || req.path.endsWith('.html')) {
      await getAdsEnabled();
    }

    const allowAdCsp = _adsEnabled &&
      !isAppEmbedQuery(req.query) &&
      !req.path.startsWith('/beta') &&
      !req.path.startsWith('/messages');
    const adCsp = allowAdCsp ? AD_CSP_EXTRAS : null;

    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval' blob: https://unpkg.com https://cdn.jsdelivr.net https://static.cloudflareinsights.com" + (adCsp ? ' ' + adCsp.scriptSrc : ''),
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob: https: https://cdn.discordapp.com https://media.discordapp.net",
      "font-src 'self' https://fonts.gstatic.com" + (adCsp ? ' ' + adCsp.fontSrc : ''),
      "connect-src 'self' wss: https://static.cloudflareinsights.com https://cdn.jsdelivr.net" + (adCsp ? ' ' + adCsp.connectSrc : ''),
      "frame-src 'self' https://www.youtube.com https://player.twitch.tv" + (adCsp ? ' ' + adCsp.frameSrc : ''),
      "frame-ancestors 'self'"
    ].join('; '));
    res.setHeader('X-Content-Type-Options', 'nosniff');



    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');



    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });




  const rumLimiter = new LRUCache({ max: 2000, ttl: 1000 * 60 * 60 });
  app.post('/api/rum', express.json({ limit: '8kb' }), (req, res) => {



    const ip = getClientIp(req);
    const hits = (rumLimiter.get(ip) || 0) + 1;
    if (hits > 120) return res.status(429).json({ error: 'Too many beacons' });
    rumLimiter.set(ip, hits);
    const rawBody = req.body || {};
    const samples = Array.isArray(rawBody) ? rawBody.slice(0, 20) : [rawBody];
    let accepted = 0;
    for (const sample of samples) {
      if (!sample || typeof sample !== 'object' || !sample.metric || typeof sample.value !== 'number') continue;
      tracingRecord({
        name: 'rum.' + String(sample.metric).slice(0, 64),
        kind: 'client',
        value: sample.value,
        path: String(sample.path || '').slice(0, 200),
        ua: req.headers['user-agent'] || ''
      });
      accepted++;
    }
    if (!accepted) return res.status(400).json({ error: 'bad sample' });
    res.status(204).end();
  });















  const rateLimitKey = createRateLimitKey();

  const apiLimiter = createApiRateLimiter(rateLimitKey);
  app.use('/api/', apiLimiter);








  const voiceLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 180,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    message: { error: 'Voice rate limit exceeded.' },
    skip: (req) => {
      const u = req.originalUrl || req.url || '';



      return u.includes('/events');
    }
  });
  app.use('/api/beta/voice', voiceLimiter);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    skip: (req) => req.path === '/user' || req.path === '/logout',
    message: { error: 'Too many authentication attempts. Please try again later.' }
  });
  app.use('/auth/', authLimiter);







  const chatRateLimitKey = (req, res) => {
    // Try Bearer first, then the session cookie: a stale Bearer header must
    // not shadow a valid cookie session.
    const candidates = [];
    if (req.headers.authorization?.startsWith('Bearer ')) candidates.push(req.headers.authorization.slice(7).trim());
    if (req.cookies?.jwt_token) candidates.push(req.cookies.jwt_token);
    for (const token of candidates) {
      try {
        const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
        if (decoded?.userId) return `user:${decoded.userId}`;
      } catch {}
    }
    const guestId = readGuestId(req);
    if (guestId) return `guest:${guestId}`;
    return rateLimitKey(req, res);
  };
  const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: chatRateLimitKey,
    message: { error: 'Chat rate limit exceeded. Please wait before sending more messages.' }
  });
  app.use('/api/user/chat', chatLimiter);
  // A guest can ask for a new guest cookie at any time, so guests also share a
  // limit per address.
  app.use('/api/user/chat', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    skip: (req, res) => req.method !== 'POST' || !String(chatRateLimitKey(req, res)).startsWith('guest:'),
    message: { error: 'Chat rate limit exceeded. Please wait before sending more messages.' }
  }));

  const server = http.createServer(app);

  initMessagingHub({ JWT_SECRET, OWNER_ID });


  wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });


  const bridgeWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const VOICE_BRIDGE_PORT = parseInt(process.env.VOICE_BRIDGE_PORT || '4571', 10);









  const WS_HEARTBEAT_MS = 25000;
  const WS_HEARTBEAT_MISSES = 2;
  const markAlive = (ws) => { ws._alive = true; ws._misses = 0; };
  const pipeBridge = (clientWs, upstream) => {

    const safeSend = (ws, data, isBinary) => {
      try {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > WS_MAX_BUFFERED) return;
        ws.send(data, { binary: isBinary });
      } catch {}
    };
    clientWs.on('message', (data, isBinary) => {
      markAlive(clientWs);
      safeSend(upstream, data, isBinary);
    });
    upstream.on('message', (data, isBinary) => {
      markAlive(upstream);
      safeSend(clientWs, data, isBinary);
    });

    const heartbeat = setInterval(() => {







      const keepalive = JSON.stringify({ t: 'keepalive', ts: Date.now() });
      for (const ws of [clientWs, upstream]) {
        try {
          if (ws.readyState !== WebSocket.OPEN) continue;
          if (ws._alive === false) {
            ws._misses = (ws._misses || 0) + 1;
            if (ws._misses >= WS_HEARTBEAT_MISSES) {
              console.warn(`[VoiceBridgeProxy] terminating unresponsive ${ws === clientWs ? 'app' : 'bridge'} socket after ${ws._misses} missed heartbeats`);
              try { ws.terminate(); } catch {}
            }
            continue;
          }
          ws._alive = false;
          ws.ping();
          try { ws.send(keepalive); } catch {}
        } catch {}
      }
    }, WS_HEARTBEAT_MS);
    heartbeat.unref?.();
    const stopBeat = () => clearInterval(heartbeat);
    for (const ws of [clientWs, upstream]) {
      ws._alive = true;
      ws._misses = 0;
      ws.on('pong', () => markAlive(ws));
    }

    upstream.on('close', (code, reason) => {
      console.log(`[VoiceBridgeProxy] bridge closed (${code}${reason?.length ? ` ${reason}` : ''})`);
      stopBeat();
      try { clientWs.close(); } catch {}
    });
    upstream.on('error', (err) => {
      console.warn('[VoiceBridgeProxy] bridge error:', err?.message || err);
      stopBeat();
      try { clientWs.terminate(); } catch {}
    });
    clientWs.on('close', (code, reason) => {
      console.log(`[VoiceBridgeProxy] app closed (${code}${reason?.length ? ` ${reason}` : ''})`);
      stopBeat();
      try { upstream.close(); } catch {}
    });
    clientWs.on('error', (err) => {
      console.warn('[VoiceBridgeProxy] app socket error:', err?.message || err);
      stopBeat();
      try { upstream.terminate(); } catch {}
    });
  };

  server.on('upgrade', async (request, socket, head) => {



    const origin = request.headers.origin;
    if (origin) {
      let originHost = null;
      try { originHost = new URL(origin).host; } catch {}
      if (!originHost || originHost !== request.headers.host) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }


    const reqPath = (request.url || '').split('?')[0];

    if (reqPath === '/ws/messages') {
      try {
        await getMessagingHub().handleUpgrade(request, socket, head);
      } catch (err) {
        console.warn('[Messages WS] upgrade failed:', err?.message || err);
        rejectUpgrade(socket, '500 Internal Server Error');
      }
      return;
    }


    if (reqPath === '/beta/voice/signal') {


      try {
        const { handleVoiceSignalUpgrade } = await import('./routes/betaVoice.js');
        handleVoiceSignalUpgrade(request, socket, head);
      } catch (err) {
        console.warn('[VoiceSignal] upgrade failed:', err?.message || err);
        rejectUpgrade(socket, '500 Internal Server Error');
      }
      return;
    }
    if (reqPath === '/beta/voice/bridge') {
      const bCookies = Object.fromEntries(
        (request.headers.cookie || '').split(';').map(v => { const [k, ...val] = v.trim().split('='); return [k, val.join('=')]; })
      );
      const decoded = (() => {
        if (!bCookies.jwt_token) return null;
        try {
          const claims = verifyAuthToken(bCookies.jwt_token, { secret: JWT_SECRET, ownerId: OWNER_ID });
          return isSessionRevoked(claims, bCookies.jwt_token) ? null : claims;
        } catch { return null; }
      })();
      if (!decoded) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }


      const targetGuildId = new URLSearchParams((request.url || '').split('?')[1] || '').get('guildId');
      if (!targetGuildId) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\nMissing guildId');
        socket.destroy();
        return;
      }





      const botClient = getClientInstance() || clientInstance;
      const verdict = await authorizeVoiceBridge(botClient, targetGuildId, decoded, { ownerId: OWNER_ID });
      if (!verdict.ok) {
        const statusText = verdict.status === 401 ? 'Unauthorized'
          : verdict.status === 404 ? 'Not Found'
          : verdict.status === 403 ? 'Forbidden'
            : 'Service Unavailable';
        socket.write(`HTTP/1.1 ${verdict.status} ${statusText}\r\n\r\n${verdict.error || ''}`);
        socket.destroy();
        return;
      }



      let bridgeToken = '';



      try {
        const { startBridgeServer, getBridgeToken } = await import('../services/voiceBridge.js');
        startBridgeServer();
        bridgeToken = getBridgeToken();
      } catch {}
      const upstream = new WebSocket(`ws://127.0.0.1:${VOICE_BRIDGE_PORT}/?guildId=${encodeURIComponent(targetGuildId)}&userId=${encodeURIComponent(decoded.userId)}&canSpeak=${verdict.canSpeak ? '1' : '0'}&bridgeToken=${encodeURIComponent(bridgeToken)}`);
      let upstreamOpened = false;

      const dialTimer = setTimeout(() => {
        if (!upstreamOpened) {
          try { upstream.terminate(); } catch {}
          try { socket.write('HTTP/1.1 504 Gateway Timeout\r\n\r\n'); socket.destroy(); } catch {}
        }
      }, 8000);
      dialTimer.unref?.();





      const onClientGone = () => {
        if (upstreamOpened) return;
        clearTimeout(dialTimer);
        try { upstream.terminate(); } catch {}
      };
      socket.once('close', onClientGone);
      socket.once('error', onClientGone);
      upstream.on('open', () => {
        upstreamOpened = true;
        clearTimeout(dialTimer);
        socket.removeListener('close', onClientGone);
        socket.removeListener('error', onClientGone);
        if (socket.destroyed) {

          try { upstream.terminate(); } catch {}
          return;
        }
        bridgeWss.handleUpgrade(request, socket, head, (clientWs) => pipeBridge(clientWs, upstream));
      });
      upstream.on('error', () => {
        if (upstreamOpened) return;
        clearTimeout(dialTimer);
        try { socket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n'); socket.destroy(); } catch {}
      });
      return;
    }

    const cookieHeader = request.headers.cookie || '';
    const cookies = Object.fromEntries(cookieHeader.split(';').map(v => { const [key, ...val] = v.trim().split('='); return [key, val.join('=')]; }));

    const token = cookies.jwt_token;
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    try {
      const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
      if (decoded.role !== 'owner' || String(decoded.userId) !== String(OWNER_ID) || isSessionRevoked(decoded, token)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch (err) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => { try { ws.terminate(); } catch {} });
    try {
      ws.send(JSON.stringify({ event: 'logHistory', data: logger.getHistory() }));
      ws.send(JSON.stringify({ event: 'perfHistory', data: performanceHistory }));
    } catch {
      try { ws.terminate(); } catch {}
    }
  });



  const wsHeartbeat = setInterval(() => {
    if (!wss) return;
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        try { ws.terminate(); } catch {}
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch {
        try { ws.terminate(); } catch {}
      }
    }
  }, 30000);
  wsHeartbeat.unref?.();


  let telemetryRunning = false;
  const telemetryTimer = setInterval(async () => {
    if (telemetryRunning || wss.clients.size === 0) return;
    telemetryRunning = true;

    let memDbLatency = 0;
    try {
      let t0 = performance.now();
      await memoryGet('SELECT 1');
      memDbLatency = Math.round((performance.now() - t0) * 100) / 100;

    } catch {}

    const tStart = Date.now();
    setTimeout(() => {
      const latency = Date.now() - tStart;
      const ci = getClientInstance() || clientInstance;
      broadcastWS({
        event: 'telemetry',
        data: {
          uptime: Math.round(process.uptime()),
          ping: ci?.ws?.ping != null ? Number(ci.ws.ping) : 0,
          dbLatency: { memory: memDbLatency },
          eventLoopLatency: latency,
          memory: process.memoryUsage(),
          cpu: performanceHistory.cpu[performanceHistory.cpu.length - 1] || 0
        }
      });
      telemetryRunning = false;
    }, 0);
  }, 3000);
  telemetryTimer.unref?.();











  app.use('/api/user/chat', (req, res, next) => {
    if (req.method !== 'POST' || (req.path !== '/' && req.path !== '')) return next();
    const candidates = [];
    if (req.headers.authorization?.startsWith('Bearer ')) candidates.push(req.headers.authorization.slice(7).trim());
    if (req.cookies?.jwt_token) candidates.push(req.cookies.jwt_token);
    for (const token of candidates) {
      try {
        const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
        if (isSessionRevoked(decoded, token)) continue;
        req.user = decoded;
        return next();
      } catch {}
    }
    if (readGuestId(req)) return next();
    return res.status(401).json({ error: 'Start a chat session before sending messages.' });
  });


  app.use('/api/user/chat', express.json({ limit: '5mb' }));



  app.use('/api/wiki/media/upload', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ limit: '2mb', extended: true }));


  app.use((err, req, res, next) => {
    console.error('[Server Error] Unhandled error:', err);


    if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err))) {
      return res.status(400).json({ error: 'Malformed JSON in request body.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large.' });
    }
    res.status(err.status || 500).json({ error: 'Internal server error' });
  });

  const getOAuth2URI = (hostURI, state) => {
    const redirectURI = `${hostURI}/auth/callback`;
    return `https://discord.com/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectURI)}&response_type=code&scope=identify%20guilds%20guilds.join&state=${encodeURIComponent(state)}`;
  };



  app.get('/auth/login', (req, res) => {
    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const hostURI = `${protocol}://${req.get('host')}`;





    const next = typeof req.query.next === 'string' ? req.query.next : '';
    const safeNext = next && isSafeRedirectTarget(next) ? next : '';
    // The cookie holds the exact state sent to Discord (including any
    // encoded next segment), so the callback can require an exact match.
    const state = createOAuthState(safeNext);
    res.cookie('oauth_state', state, { maxAge: OAUTH_STATE_TTL_MS, httpOnly: true, secure: protocol === 'https', sameSite: 'lax' });




    if (safeNext) {
      res.cookie('oauth_next', safeNext, { maxAge: 1000 * 60 * 10, httpOnly: true, secure: protocol === 'https', sameSite: 'lax' });
    } else {
      res.clearCookie('oauth_next');
    }
    const prompt = req.query.prompt === 'consent' ? '&prompt=consent' : '';
    res.redirect(getOAuth2URI(hostURI, state) + prompt);
  });

  const usedOauthStates = new LRUCache({ max: 5000, ttl: OAUTH_STATE_TTL_MS });

  app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    if (!code) return res.status(400).send('Missing authorization code');

    const storedState = req.cookies?.oauth_state;

    console.log('[OAuth] callback cookie-state:', storedState ? 'present' : 'MISSING',
      '| param-state:', state ? 'present' : 'MISSING',
      '| ua:', String(req.headers['user-agent'] || '').slice(0, 90));
    // Every login flow runs in a browser that carries the oauth_state
    // cookie, so a missing or mismatched cookie is rejected - there is no
    // stateless fallback.
    const checked = checkOAuthState(state, storedState, usedOauthStates);
    const stateOk = checked.ok;
    const stateNext = checked.next;
    console.log('[OAuth] state check:', stateOk ? 'cookie OK' : 'FAIL',
      '| return-to:', stateNext || '(cookie-or-root)');
    if (!stateOk) {
      return res.status(403).send('Invalid state parameter (CSRF attempt detected). Please try logging in again.');
    }
    res.clearCookie('oauth_state');

    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const hostURI = `${protocol}://${req.get('host')}`;
    const redirectURI = `${hostURI}/auth/callback`;

    try {
      const tokenResp = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.DISCORD_CLIENT_ID,
          client_secret: process.env.DISCORD_CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectURI
        })
      });

      if (!tokenResp.ok) {
        const errDetails = await tokenResp.text();
        console.error('OAuth2 token exchange error:', errDetails);
        return res.status(500).send('OAuth2 token exchange failed');
      }

      const tokenData = await tokenResp.json();

      const userResp = await fetch('https://discord.com/api/v10/users/@me', {
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const userData = await userResp.json();

      const guildsResp = await fetch('https://discord.com/api/v10/users/@me/guilds', {
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const guildsData = await guildsResp.json();
      if (!userResp.ok || !guildsResp.ok || !Array.isArray(guildsData)) {
        console.error('[OAuth] Discord profile request failed:', userResp.status, guildsResp.status);
        return res.status(502).send('Discord did not answer in time. Please try signing in again.');
      }

      const { role, managedGuilds, sharedGuilds, allowed } = await computeUserRole(userData.id, guildsData);

      if (!allowed) {
        return res.status(403).send(`<!DOCTYPE html>
<html><head><title>Access Denied - MoonStomper</title>
<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:flex;align-items:center;justify-content:center;min-height:100vh}
.box{text-align:center;padding:3rem;border:1px solid #30363d;border-radius:16px;background:#161b22;max-width:480px;width:90%}
.icon{font-size:3.5rem;margin-bottom:1rem}h1{color:#f85149;margin-bottom:.5rem;font-size:1.5rem}
p{color:#8b949e;margin-bottom:1.5rem;line-height:1.6}
.btn-group{display:flex;flex-direction:column;gap:10px;margin-top:20px;}
a{display:inline-block;padding:.75rem 1.5rem;background:#238636;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;transition:background .2s}
a:hover{background:#2ea043}
.btn-disabled{background:#21262d;color:#8b949e;cursor:not-allowed;}
.btn-disabled:hover{background:#21262d;}</style></head>
<body><div class="box"><div class="icon">🚫</div><h1>Access Denied</h1>
<p>You must be a member of an approved MoonStomper server to access this dashboard. Join the official server or add the bot to your own!</p>
<div class="btn-group">
  <a href="/auth/login" style="background:transparent;border:1px solid #30363d;margin-top:10px;">← Try Another Account</a>
</div>
</div></body></html>`);
      }

      const payload = {
        userId: userData.id,
        username: userData.username,
        discordUsername: userData.username,
        avatar: userData.avatar
          ? `https://cdn.discordapp.com/avatars/${userData.id}/${userData.avatar}.png`
          : 'https://cdn.discordapp.com/embed/avatars/0.png',
        role,
        managedGuilds,
        sharedGuilds
      };

      try {
        const { ensureAccountForSession } = await import('../services/appAccounts.js');
        await ensureAccountForSession(payload);
      } catch {}

      // Store Discord OAuth token (guilds.join) encrypted so the bot can add
      // this user to a guild directly when a discovery join is approved.
      // Non-fatal: without it, approvals fall back to a single-use invite.
      try {
        if (isEncryptionConfigured() && tokenData.access_token) {
          const tokenNow = Date.now();
          memoryDb.prepare(`
            INSERT INTO user_discord_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              access_token_enc = excluded.access_token_enc,
              refresh_token_enc = excluded.refresh_token_enc,
              expires_at = excluded.expires_at,
              scopes = excluded.scopes,
              updated_at = excluded.updated_at
          `).run(
            userData.id,
            encryptApiKey(tokenData.access_token),
            tokenData.refresh_token ? encryptApiKey(tokenData.refresh_token) : '',
            tokenNow + ((Number(tokenData.expires_in) || 0) * 1000),
            tokenData.scope || 'identify guilds guilds.join',
            tokenNow
          );
        }
      } catch (tokenStoreErr) {
        console.warn('[OAuth] Failed to store Discord token for guild join:', tokenStoreErr.message);
      }

      const token = signAuthToken(payload, { expiresIn: '7d', secret: JWT_SECRET });

      res.cookie('jwt_token', token, {
        httpOnly: true,
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000
      });





      const afterLogin = req.cookies?.oauth_next;
      res.clearCookie('oauth_next');
      const landing = (afterLogin && isSafeRedirectTarget(afterLogin)) ? afterLogin : (stateNext || '/');
      console.log('[OAuth] login ok, redirecting:', landing);
      res.redirect(landing);
    } catch (err) {
      console.error('Authentication callback error:', err);
      res.status(500).send('Authentication processing failed');
    }
  });

  async function getUserFeatures(role, sharedGuilds, managedGuilds) {
    if (role === 'owner') return { ai: true, nameplate: true };
    let ai = false, nameplate = false;


    const allGuilds = [...new Set([...(sharedGuilds || []), ...(managedGuilds || [])])];
    for (const gid of allGuilds) {
      const approval = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [gid]);
      if (approval) {
        try {
          const mods = JSON.parse(approval.modules || '{}');
          if (mods.ai) ai = true;
          if (mods.nameplate) nameplate = true;
        } catch {}
      }
    }
    return { ai, nameplate };
  }
  app.get('/auth/user', async (req, res) => {
    let token = req.cookies?.jwt_token || req.cookies?.token;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.slice(7).trim();
    }
    if (!token) return res.json({ loggedIn: false });
    try {
      const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
      if (isSessionRevoked(decoded, token)) return res.json({ loggedIn: false });
      const features = decoded.isTestUser ? { ai: true, nameplate: true } : await getUserFeatures(decoded.role, decoded.sharedGuilds, decoded.managedGuilds);

      const { getProfile } = await import('../database/db.js');
      const profile = getProfile(decoded.userId);
      const game_username = profile?.game_username || null;
      const game_uid = profile?.game_uid || null;

      // Canonical identity is the Discord account: `username` is the Discord
      // handle no matter whether this session came from Discord OAuth or
      // ID/password login (legacy password tokens carry the app username).
      let displayUsername = decoded.discordUsername || decoded.username;
      let appUsername = decoded.appUsername || null;
      let discordUsername = decoded.discordUsername || null;
      try {
        const { getAppUser } = await import('../services/appAccounts.js');
        const appUser = await getAppUser(decoded.userId).catch(() => null);
        if (appUser) {
          displayUsername = appUser.discord_username || displayUsername;
          discordUsername = appUser.discord_username || discordUsername;
          appUsername = appUser.username || appUsername;
        }
      } catch {}

      let resolvedAvatar = decoded.avatar;
      try {
        const { loadUserAvatarSettings } = await import('../services/profileAvatar.js');
        const avatarInfo = await loadUserAvatarSettings(decoded.userId, { fallbackDiscordAvatar: decoded.avatar || '' });
        if (avatarInfo.url) resolvedAvatar = avatarInfo.url;
      } catch {}

      return res.json({
        loggedIn: true,
        user: {
          userId: decoded.userId,
          username: displayUsername,
          appUsername,
          discordUsername,
          avatar: resolvedAvatar,
          role: decoded.role,
          game_username,
          game_uid,
          managedGuilds: decoded.managedGuilds || [],
          sharedGuilds: decoded.sharedGuilds || [],
          features,
          isTestUser: decoded.isTestUser || false,
          testExpiresAt: decoded.isTestUser ? decoded.exp * 1000 : null
        }
      });
    } catch (e) {
      return res.json({ loggedIn: false });
    }
  });

  app.get('/auth/logout', async (req, res) => {
    const token = req.cookies?.jwt_token;
    res.clearCookie('jwt_token');
    try {
      const claims = token ? verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID }) : null;
      if (claims) {
        const { revokeSessionToken } = await import('../database/appChatDb.js');
        await revokeSessionToken(token, claims);
        const { closeSessionConnections } = await import('../services/messagingHub.js');
        closeSessionConnections(claims, token);
      }
    } catch { /* an expired or invalid token needs no sign-out */ }


    const next = typeof req.query.next === 'string' ? req.query.next : '';
    res.redirect(next && isSafeRedirectTarget(next) ? next : '/');
  });






  async function ensureAppLinkSchema() {
    await memoryRun(APP_LINK_CODES_SCHEMA_SQL);
    const cols = await memoryAll('PRAGMA table_info(app_link_codes)', [], { cacheable: false });
    const names = new Set((cols || []).map(c => c.name));
    for (const migration of APP_LINK_CODE_COLUMN_MIGRATIONS) {
      if (names.has(migration.col)) continue;
      try {
        await memoryRun(migration.sql);
      } catch (e) {
        if (!/duplicate column name/i.test(String(e.message || e))) throw e;
      }
    }
  }



  async function mintAppLinkCode(user) {
    for (let i = 0; i < 5; i++) {
      const code = String(crypto.randomInt(100000000000, 1000000000000));
      try {
        await memoryRun(
          `INSERT INTO app_link_codes (code, user_id, username, avatar, role, managed, shared, created_at, device_id, host)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
          [code, user.userId, user.username || 'Member', user.avatar || null,
            user.role || 'user', JSON.stringify(user.managedGuilds || []),
            JSON.stringify(user.sharedGuilds || []), Date.now()]
        );

        memoryRun('DELETE FROM app_link_codes WHERE created_at < ?', [Date.now() - 60 * 1000]).catch(() => {});
        return code;
      } catch {}
    }
    return null;
  }






  const deviceAttempts = new LRUCache({ max: 5000, ttl: 5 * 60 * 1000 });
  function deviceRateLimited(req) {
    const key = getClientIp(req);
    const now = Date.now();
    const rec = deviceAttempts.get(key);
    if (!rec || now - rec.start > 5 * 60 * 1000) {
      deviceAttempts.set(key, { count: 1, start: now });
      return false;
    }
    rec.count += 1;
    return rec.count > 60;
  }

  function readSessionUser(req) {
    let token = req.cookies?.jwt_token || req.cookies?.token;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.slice(7).trim();
    }
    if (!token) return null;
    try {
      const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
      return isSessionRevoked(decoded, token) ? null : decoded;
    } catch {
      return null;
    }
  }





  app.get('/auth/app-login', async (req, res) => {
    await ensureAppLinkSchema();
    const me = readSessionUser(req);
    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const hostURI = `${protocol}://${req.get('host')}`;
    const port = req.query.port ? parseInt(req.query.port, 10) : null;
    const portParam = port && port > 1024 && port < 65535 ? `&port=${port}` : '';
    if (!me) {



      if (req.query.from !== 'login') {
        const promptParam = req.query.prompt === 'consent' ? '&prompt=consent' : '';
        return res.redirect('/auth/login?next=' + encodeURIComponent(`/auth/app-login?from=login${portParam}`) + promptParam);
      }
      return res.send(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>MoonStomper App Login</title>
<style>*{margin:0;box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}.box{text-align:center;padding:2rem;border:1px solid #30363d;border-radius:16px;background:#161b22;max-width:420px;width:100%}h1{margin-bottom:.5rem}p{color:#8b949e;margin-bottom:1.25rem}a{display:inline-block;padding:.75rem 1.5rem;background:#5865F2;color:#fff;text-decoration:none;border-radius:10px;font-weight:700}</style></head>
<body><div class="box"><div style="font-size:3rem">🌙</div><h1>MoonStomper Chat</h1><p>Log in with Discord first, then return to the app.</p><a href="/auth/login?prompt=consent&next=${encodeURIComponent('/auth/app-login?from=login' + portParam)}">Login with Discord</a></div></body></html>`);
    }
    const code = await mintAppLinkCode(me).catch(() => null);
    if (!code) return res.status(500).send('Could not create login code. Please retry.');
    const safeName = String(me.username || 'Member').replace(/[<>&"]/g, '');
    const deepLink = `moonstomper://auth?code=${encodeURIComponent(code)}&host=${encodeURIComponent(hostURI)}`;


    res.send(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>MoonStomper App Login</title>
<style>*{margin:0;box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}.box{text-align:center;padding:2.5rem 2rem;border:1px solid #30363d;border-radius:16px;background:#161b22;max-width:440px;width:100%}h1{margin-bottom:.25rem;font-size:1.4rem}.sub{color:#8b949e;margin-bottom:1.5rem;font-size:.92rem}.status-pill{background:#1f6feb22;color:#58a6ff;border:1px solid #1f6feb;border-radius:20px;padding:8px 16px;display:inline-block;font-size:0.9rem;margin-bottom:1.5rem}.btn{display:block;padding:.85rem 1.4rem;border-radius:10px;font-weight:700;text-decoration:none;margin-bottom:.8rem;border:0;width:100%;font-size:0.95rem;cursor:pointer;text-align:center}.go{background:#fbbf24;color:#111;transition:background .2s}.go:hover{background:#f59e0b}.keep{background:transparent;border:1px solid #30363d;color:#e6edf3}.keep:hover{background:#21262d}.fb{color:#8b949e;font-size:.82rem;margin:14px 0 8px}.code-row{display:flex;gap:8px;align-items:center;justify-content:center}.code-row #code-val{font-family:monospace;font-size:1.05rem;letter-spacing:2px;color:#58a6ff}.keep.sm{display:inline-block;width:auto;padding:.5rem .9rem;font-size:.85rem}.switch{display:inline-block;margin-top:16px;color:#8b949e;font-size:.82rem;text-decoration:none}.switch:hover{color:#e6edf3}</style></head>
<body><div class="box" id="app-login-root" data-code="${encodeURIComponent(code)}" data-host="${encodeURIComponent(hostURI)}" data-port="${port && port > 1024 && port < 65535 ? port : ''}"><div style="font-size:3.5rem;margin-bottom:0.5rem">🌙</div><h1>Welcome, ${safeName}!</h1><p class="sub">Discord authentication succeeded.</p><div class="status-pill" id="redir-status">⟳ Returning to MoonStomper app…</div><a class="btn go" href="${deepLink}">📱 Open MoonStomper App</a><p class="fb">Didn't come back automatically? Copy this code and paste it on the app's login screen:</p><div class="code-row"><span id="code-val">${code}</span><button class="keep sm" id="copy-btn" type="button">📋 Copy code</button></div><a class="switch" href="/auth/logout?next=${encodeURIComponent('/auth/login?prompt=consent&next=' + encodeURIComponent('/auth/app-login' + portParam))}">Switch / log in with a different account</a></div>
<script src="/js/app-login.js"></script></body></html>`);
  });





  async function lookupAppLinkCode(code) {
    let row = null;
    try {
      row = await memoryGet('SELECT * FROM app_link_codes WHERE code = ?', [code]);
    } catch {}
    if (!row || Date.now() - Number(row.created_at || 0) > 60 * 1000) return null;
    return row;
  }

  function deviceSameOrigin(req) {
    const origin = req.headers.origin || req.headers.referer;
    if (!origin) return false;
    try { return new URL(origin).host === String(req.headers.host || ''); } catch { return false; }
  }

  app.get('/auth/device', async (req, res) => {
    await ensureAppLinkSchema();
    const fail = (why) => {
      console.log('[applink] redeem failed (' + (why || 'bad code') + ')');
      if (req.headers.accept?.includes('application/json') || req.query.format === 'json') {
        return res.status(401).json({ error: 'Code invalid or expired', status: 401 });
      }
      return res.redirect('/?login=expired');
    };
    if (deviceRateLimited(req)) return fail('rate-limited');
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    if (!code || code.length > 80) return fail('missing');
    const row = await lookupAppLinkCode(code);
    if (!row) {
      return fail('used/expired');
    }
    // Following a link in a browser always gets the page below, also with
    // format=json in the link: only the app itself may finish without asking.
    const openedAsPage = req.headers['sec-fetch-mode'] === 'navigate';
    const wantsJson = !openedAsPage && (req.headers.accept?.includes('application/json') || req.query.format === 'json');
    if (!wantsJson) {
      // Browser visit: do not sign in from a bare link (login CSRF). Show
      // who this code belongs to and let the same-origin POST finish it.
      const safeName = String(row.username || 'Member').replace(/[<>&"]/g, '');
      const safeNext = typeof req.query.next === 'string' && isSafeRedirectTarget(req.query.next) ? req.query.next : '/';
      const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      return res.send(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm sign-in</title>
<style>*{margin:0;box-sizing:border-box}body{font-family:'Segoe UI',system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}.box{text-align:center;padding:2rem;border:1px solid #30363d;border-radius:16px;background:#161b22;max-width:420px;width:100%}h1{margin-bottom:.75rem;font-size:1.3rem}p{color:#8b949e;margin-bottom:1.25rem}button{padding:.7rem 1.4rem;border-radius:10px;font-weight:700;border:0;width:100%;background:#5865F2;color:#fff;font-size:1rem;cursor:pointer}</style></head>
<body><div class="box"><h1>Sign in to MoonStomper?</h1><p>This code signs this browser in as <b>${safeName}</b>. Only confirm if you just asked for it.</p><form method="POST" action="/auth/device/confirm"><input type="hidden" name="code" value="${esc(code)}"><input type="hidden" name="next" value="${esc(safeNext)}"><button type="submit">Sign in as ${safeName}</button></form></div></body></html>`);
    }
    // The row this request deleted is the one it may use, so two requests with
    // the same code cannot both sign in.
    const spent = await memoryRun('DELETE FROM app_link_codes WHERE code = ?', [code]).catch(() => null);
    if (!spent?.rowsAffected) return fail('used/expired');
    let managed = [], shared = [];
    try { managed = JSON.parse(row.managed || '[]'); } catch {}
    try { shared = JSON.parse(row.shared || '[]'); } catch {}
    const devicePayload = {
      userId: row.user_id,
      username: row.username,
      avatar: row.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: row.role || 'user',
      managedGuilds: managed,
      sharedGuilds: shared
    };
    try {
      const { ensureAccountForSession } = await import('../services/appAccounts.js');
      await ensureAccountForSession(devicePayload);
    } catch {}
    const token = signAuthToken(devicePayload, { expiresIn: '7d', secret: JWT_SECRET });
    res.cookie('jwt_token', token, {
      httpOnly: true,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    const next = typeof req.query.next === 'string' ? req.query.next : '/';
    console.log('[applink] redeem ok for user', String(row.username || ''));
    if (req.headers.accept?.includes('application/json') || req.query.format === 'json') {
      return res.json({
        success: true,
        token,
        user: {
          userId: row.user_id,
          username: row.username,
          avatar: row.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png',
          role: row.role || 'user',
          managedGuilds: managed,
          sharedGuilds: shared
        }
      });
    }
    res.redirect(isSafeRedirectTarget(next) ? next : '/');
  });

  app.post('/auth/device/confirm', async (req, res) => {
    await ensureAppLinkSchema();
    if (!deviceSameOrigin(req)) {
      return res.status(403).send('This sign-in must be confirmed on the MoonStomper site.');
    }
    if (deviceRateLimited(req)) return res.redirect('/?login=expired');
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!code || code.length > 80) return res.redirect('/?login=expired');
    const row = await lookupAppLinkCode(code);
    if (!row) return res.redirect('/?login=expired');
    const spent = await memoryRun('DELETE FROM app_link_codes WHERE code = ?', [code]).catch(() => null);
    if (!spent?.rowsAffected) return res.redirect('/?login=expired');
    let managed = [], shared = [];
    try { managed = JSON.parse(row.managed || '[]'); } catch {}
    try { shared = JSON.parse(row.shared || '[]'); } catch {}
    const devicePayload = {
      userId: row.user_id,
      username: row.username,
      avatar: row.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: row.role || 'user',
      managedGuilds: managed,
      sharedGuilds: shared
    };
    try {
      const { ensureAccountForSession } = await import('../services/appAccounts.js');
      await ensureAccountForSession(devicePayload);
    } catch {}
    const token = signAuthToken(devicePayload, { expiresIn: '7d', secret: JWT_SECRET });
    res.cookie('jwt_token', token, {
      httpOnly: true,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    const next = typeof req.body?.next === 'string' ? req.body.next : '/';
    return res.redirect(isSafeRedirectTarget(next) ? next : '/');
  });








  app.post('/auth/test-login', (req, res) => {
    if (!demoLoginEnabled()) {
      return res.status(403).json({ error: 'Demo mode is disabled.' });
    }
    const testId = 'test-' + crypto.randomBytes(4).toString('hex');
    const payload = {
      userId: testId,
      username: testId,
      avatar: 'https://cdn.discordapp.com/embed/avatars/0.png',
      role: 'user',
      isTestUser: true,
      managedGuilds: [],



      sharedGuilds: []
    };
    const token = signAuthToken(payload, { expiresIn: '10m', secret: JWT_SECRET });
    res.cookie('jwt_token', token, {
      httpOnly: true,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000
    });
    res.json({ success: true, testId, token, user: payload });
  });




  const DEMO_ALLOWED_WRITES = new Set(['/api/user/chat', '/api/user/chat/clear']);
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {



      // Both places are checked: with a broken Bearer header the sign-in check
      // falls back to the cookie, so the header alone does not say who writes.
      const bearer = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null;
      for (const token of [bearer, req.cookies.jwt_token]) {
        if (!token) continue;
        try {
          const decoded = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
          if (decoded.isTestUser && !DEMO_ALLOWED_WRITES.has(req.originalUrl.split('?')[0])) {
            return res.status(403).json({
              error: 'This action is not available in demo mode.',
              isTestUser: true
            });
          }
        } catch {}
      }
    }
    next();
  });


  app.get('/health', async (req, res) => {
    if (!hydrationComplete) {
      return res.status(503).json({ status: 'starting', hydrated: false });
    }




    const clusterInfoAllowed = isClusterInfoRequestAllowed(req);
    const healthOrigin = req.headers.origin;
    if (healthOrigin && clusterInfoAllowed) {
      res.setHeader('Access-Control-Allow-Origin', healthOrigin);
      res.setHeader('Vary', 'Origin');
    }
    try {
      let memDbOk = false;
      try { await memoryGet('SELECT 1'); memDbOk = true; } catch {}



      const botActive = typeof clientInstance?.isReady === 'function'
        ? clientInstance.isReady()
        : false;
      const bwStats = getBandwidthStats();
      const selfNode = getSelf() || { id: 'self', priority: 99, url: null };


      // /health stays public, but a warm-up pull needs the cluster secret:
      // anyone can call this route, and a pull still costs GitHub quota.
      const wantsWarmup = (req.query.warmup === '1' || /Staging|Prewarm/.test(req.get('user-agent') || ''))
        && hasValidClusterSecret(req);
      if (wantsWarmup && Date.now() - lastWarmupPull > 5 * 60 * 1000) {
        lastWarmupPull = Date.now();
        import('../database/githubDbSync.js').then(m => m.pullFromGithub()).catch(() => null);
      }

      const healthPayload = {
        status: memDbOk ? 'ok' : 'degraded',
        uptime: Math.round(process.uptime()),
        databases: { memory: memDbOk },
        discord: botActive,
        instance: {
          id: selfNode.id,
          priority: selfNode.priority,
          primary: isSelfPrimary()
        },
        timestamp: new Date().toISOString()
      };
      if (clusterInfoAllowed) {
        healthPayload.instance.url = selfNode.url || null;
        healthPayload.cluster = getClusterConfig();
        healthPayload.bandwidth = bwStats;
        healthPayload.isDepleting = bwStats.isDepleting;
        healthPayload.sync = getSyncStatus();
        healthPayload.githubDb = getGithubDbSyncStatus();
      } else {
        healthPayload.redacted = true;
      }
      res.json(healthPayload);
    } catch (e) {
      res.status(503).json({ status: 'error', error: 'Health check failed' });
    }
  });




  let lastWarmupPull = 0;
  app.get('/readiness', async (req, res) => {
    try {
      const { getMemorySnapshot, summarizeSnapshot } = await import('../utils/memoryTelemetry.js');
      const { getMemoryState, activeHeavyJobs, thresholdsMb } = await import('../utils/memoryPressure.js');
      const snap = getMemorySnapshot();
      const state = getMemoryState();
      const degraded = state === 'RED' || state === 'CRITICAL' || state === 'ORANGE';
      res.status(degraded ? 503 : 200).json({
        ready: !degraded,
        memoryState: state,
        memory: summarizeSnapshot(snap),
        thresholdsMb: thresholdsMb(),
        heavy: activeHeavyJobs(),
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch (e) {
      res.status(503).json({ ready: false, error: 'readiness failed' });
    }
  });


  app.get('/metrics', async (req, res) => {
    try {
      const { getMemorySnapshot, summarizeSnapshot, getWindowMax, getAllOperationMax, getKernelPeakRss, getPeakRss } = await import('../utils/memoryTelemetry.js');
      const { getMemoryState, activeHeavyJobs, thresholdsMb } = await import('../utils/memoryPressure.js');
      const snap = getMemorySnapshot();
      const kernelPeak = getKernelPeakRss();
      const thresholds = thresholdsMb();





      const rm = _resourceManager;
      res.json({
        memory: summarizeSnapshot(snap),
        window5min: summarizeSnapshot(getWindowMax()),
        operationMax: getAllOperationMax(),
        memoryState: getMemoryState(),
        thresholdsMb: thresholds,
        eventLoop: rm ? {
          lagMs: rm.eventLoopLag,
          zone: rm.zone,
          queueLength: rm.queueLength,
          cpuPercent: rm.cpu,
          rssMb: rm.ramMb,
        } : null,
        // Names servers and channels, so only the owner and cluster peers see it.
        voice: isClusterInfoRequestAllowed(req) ? await voiceStatus() : null,


        peakRssMb: kernelPeak ? Math.round(kernelPeak / 1048576) : null,
        overCeiling: kernelPeak ? kernelPeak / 1048576 > (thresholds.CEILING ?? 450) : false,
        heavy: activeHeavyJobs(),
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch (e) {
      res.status(500).json({ error: 'metrics failed' });
    }
  });


  app.get('/api/instance', async (req, res) => {
    try {
      const selfNode = getSelf() || { id: 'self', priority: 99 };
      if (!isClusterInfoRequestAllowed(req)) {
        return res.json({ servedBy: selfNode.id, selfIsPrimary: isSelfPrimary(), redacted: true });
      }
      const status = await getClusterStatus();
      res.json({
        ...status,
        selfIsPrimary: isSelfPrimary(),
        sync: getSyncStatus(),
        githubDb: getGithubDbSyncStatus(),
        servedBy: selfNode.id,
        bandwidth: getBandwidthStats(),
        cluster: getClusterConfig()
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch cluster status' });
    }
  });



  app.get('/api/bot/metadata', requireAuth, async (req, res) => {
    try {
      const isPrivileged = req.user.role === 'owner' || req.user.role === 'server_admin';

      let data = metadataCache.get('metadata_privileged_' + isPrivileged);
      if (!data) {
        const { getBasicMetadataList } = await import('../database/db.js');
        const innerRows = await wwmInnerWayRows();

        const registeredUsers = getBasicMetadataList().map(u => ({
          id: u.user_id,
          game_username: u.game_username,
          game_uid: u.game_uid || null,
          username: u.username || 'Unknown'
        }));

        data = {
          success: true,
          weapons: await wwmNames('martial_art', WEAPONS_LIST),
          sects: await wwmNames('sect', SECTS_LIST),
          inner_ways: innerRows.map(function(r) { return r.name; }),
          inner_ways_full: innerRows,
          users: isPrivileged ? registeredUsers : []
        };
        metadataCache.set('metadata_privileged_' + isPrivileged, data);
      }

      res.json(data);
    } catch (e) {
      console.error('Metadata fetch error:', e);
      res.status(500).json({ error: 'Failed to fetch metadata' });
    }
  });

  app.get('/api/user/profile', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const usedRow = await memoryGet(
        "SELECT COUNT(*) AS cnt FROM code_usage WHERE account_id = ? AND state = 'used'",
        [userId]
      );
      const redeemCodesUsed = Number(usedRow?.cnt || 0);
      const row = await memoryGet('SELECT profile_data, username, updated_at FROM profiles WHERE user_id = ?', [userId]);
      if (!row) return res.json({ exists: false, profile: null, redeemCodesUsed });
      try {
        const parsedProfile = JSON.parse(row.profile_data);
        if (parsedProfile && parsedProfile.loadout) {
          if (!parsedProfile.primary_weapon && parsedProfile.loadout.primary) parsedProfile.primary_weapon = parsedProfile.loadout.primary;
          if (!parsedProfile.secondary_weapon && parsedProfile.loadout.secondary) parsedProfile.secondary_weapon = parsedProfile.loadout.secondary;
        }
        try {
          const { loadUserAvatarSettings } = await import('../services/profileAvatar.js');
          const avatarInfo = await loadUserAvatarSettings(userId, { fallbackDiscordAvatar: req.user?.avatar || '' });
          parsedProfile.avatar = avatarInfo.url;
          parsedProfile.avatar_source = avatarInfo.preference;
          parsedProfile.avatar_resolved_source = avatarInfo.source;
          parsedProfile.avatar_options = {
            discord: avatarInfo.discordAvatar,
            wwm: avatarInfo.wwmAvatar,
            wwm_linked: avatarInfo.wwmLinked,
          };
        } catch {}
        return res.json({ exists: true, profile: parsedProfile, username: row.username, updatedAt: row.updated_at, redeemCodesUsed });
      } catch (e) {
        return res.json({ exists: false, profile: null, redeemCodesUsed });
      }
    } catch (e) {
      res.status(500).json({ error: 'Failed to load profile' });
    }
  });


  app.post('/api/user/profile/update', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { updateNameplate } = await import('../services/profileService.js');
      const result = await updateNameplate(userId, username, req.body || {});
      if (!result.success) return res.status(400).json({ error: result.error });
      try {
        const { syncPlayerCardToAppUser } = await import('../services/appAccounts.js');
        await syncPlayerCardToAppUser(userId, {
          gameUsername: req.body?.game_username,
          bio: req.body?.bio,
          username
        });
      } catch {}
      res.json({ success: true, warning: result.warning || null });
    } catch (e) {
      console.error('❌ Error updating profile:', e);
      res.status(500).json({ error: 'Failed to update profile' });
    }
  });


  app.post('/api/user/vacation/start', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { duration, reason = '', isPrivate = false } = req.body || {};
      if (!duration) return res.status(400).json({ error: 'Missing vacation duration.' });
      const { startVacation } = await import('../services/vacationService.js');
      const result = await startVacation(userId, username, duration, reason, !!isPrivate);
      res.json({ success: true, message: 'Vacation filed!', ...result });
    } catch (e) {
      console.error('❌ Error starting vacation:', e);
      res.status(500).json({ error: 'Failed to start vacation' });
    }
  });


  app.post('/api/user/vacation/end', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { getProfile, clearVacationStatus } = await import('../database/db.js');
      const profile = getProfile(userId);
      if (!profile || !(profile.vacation?.on_vacation || profile.leave_status?.on_leave)) {
        return res.status(400).json({ error: 'You are not currently on an active vacation.' });
      }
      clearVacationStatus(userId, username || 'Member');
      const { botBridge } = await import('../services/botBridge.js');
      await botBridge.syncMemberProfile(userId);
      const { eventBus, Events } = await import('../services/eventBus.js');
      eventBus.emit(Events.VACATION_ENDED, { userId });
      res.json({ success: true, message: 'Vacation ended — welcome back!' });
    } catch (e) {
      console.error('❌ Error ending vacation:', e);
      res.status(500).json({ error: 'Failed to end vacation' });
    }
  });


  app.post('/api/user/vacation/extend', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { duration } = req.body || {};
      if (!duration) return res.status(400).json({ error: 'Missing extension duration.' });
      const { extendVacation } = await import('../services/vacationService.js');
      const result = await extendVacation(userId, username, duration);
      if (!result.success) return res.status(400).json({ error: result.error });
      res.json({ success: true, message: 'Vacation extended!', ...result });
    } catch (e) {
      console.error('❌ Error extending vacation:', e);
      res.status(500).json({ error: 'Failed to extend vacation' });
    }
  });



  app.get('/api/guild/:guildId/commands', requireGuildAccess, async (req, res) => {
    try {
      const { guildId } = req.params;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const search = String(req.query.search || '').trim();

      const { conditions, args } = commandHistoryConditions({ guildId, window: 'all' });

      let queryStr = `
        SELECT command_name, user_id, username, execution_time, success, error_message, timestamp
        FROM command_history
      `;
      if (search) {
        conditions.push(`(command_name LIKE ? OR username LIKE ? OR user_id LIKE ?)`);
        const wild = `%${search}%`;
        args.push(wild, wild, wild);
      }
      if (conditions.length) queryStr += ` WHERE ${conditions.join(' AND ')}`;

      queryStr += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`;
      args.push(limit, offset);

      const history = await memoryAll(queryStr, args);
      res.json({ success: true, history });
    } catch (e) {
      console.error('❌ Get Guild Command Logs Error:', e);
      res.status(500).json({ error: 'Failed to retrieve command logs.' });
    }
  });


  app.post('/api/guild/:guildId/vacation/clear', requireGuildAccess, async (req, res) => {
    try {
      const { guildId } = req.params;
      const { targetUserId } = req.body;

      if (!targetUserId) return res.status(400).json({ error: 'Target user ID is required.' });

      const { clearVacationStatus } = await import('../database/db.js');


      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const member = guild?.members?.cache?.get(String(targetUserId))
        || await guild?.members?.fetch(String(targetUserId)).catch(() => null);
      if (!member && req.user.role !== 'owner') {
        return guild
          ? res.status(404).json({ error: 'That player is not a member of this server.' })
          : res.status(503).json({ error: 'Server members cannot be checked right now. Try again in a minute.' });
      }
      const row = await memoryGet('SELECT username FROM profiles WHERE user_id = ?', [String(targetUserId)]);
      const updatedProfile = clearVacationStatus(String(targetUserId), member?.user?.username || row?.username || 'Member', true);


      if (clientInstance) {
        await botBridge.syncMemberProfile(targetUserId);
        eventBus.emit(Events.VACATION_ENDED, { userId: targetUserId, guildId });
      }

      res.json({ success: true, message: `Successfully cleared vacation status for member.`, profile: updatedProfile });
    } catch (e) {
      console.error('❌ Admin Clear Vacation Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });



  app.post('/api/user/chat', optionalAuth, async (req, res) => {
    let clientGone = false;
    let sseHeartbeat = null;
    try {
      const user = req.user || guestIdentity(req, res);
      const { userId, username } = user;
      const { message, model, image, mode } = req.body;
      if (typeof image === 'string' && image.length > MAX_CHAT_IMAGE_CHARS) {
        return res.status(413).json({
          error: 'Image is too large. Please use an image under about 2 MB.'
        });
      }
      const chatStartMs = Date.now();








      const generationController = new AbortController();
      const { trackClientGone } = await import('../utils/clientGone.js');
      trackClientGone(req, res, () => { clientGone = true; generationController.abort(); });
      const sseWrite = (payload) => {
        if (clientGone || res.writableEnded) return false;
        try {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);



          if (typeof res.flush === 'function') res.flush();
          return true;
        } catch { clientGone = true; return false; }
      };






      const chatMode = mode === 'chat' ? 'chat' : 'wiki';

      if (message !== undefined && message !== null && typeof message !== 'string') {
        return res.status(400).json({ error: 'Message must be text.' });
      }
      if ((!message || !message.trim()) && !image) {
        return res.status(400).json({ error: 'Message or image required' });
      }





      const { resolveUserChatChannel } = await import('../utils/userChatChannel.js');
      const [contributorKeys, channelId] = await Promise.all([
        memoryGet("SELECT COUNT(*) as count FROM contributed_keys WHERE owner_id = ? AND status = 'ACTIVE'", [userId]),
        resolveUserChatChannel(getClientInstance() || clientInstance, userId)
      ]);
      const isContributor = (userId === OWNER_ID) || (contributorKeys && contributorKeys.count > 0);


      const requestedModel = (isContributor && model) ? model : null;

      const historyRows = await memoryAll(`
        SELECT role, content
        FROM chat_history
        WHERE channel_id = ?
        ORDER BY timestamp DESC
        LIMIT 10
      `, [channelId]);
      const history = historyRows.reverse().map(msg => ({
        role: msg.role,
        content: msg.content
      }));





      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();




      sseHeartbeat = setInterval(() => {
        if (clientGone || res.writableEnded) return;
        try {
          res.write(`: ping\n\n`);
          if (typeof res.flush === 'function') res.flush();
        } catch {}
      }, 15000);
      if (sseHeartbeat.unref) sseHeartbeat.unref();

      let effectiveMessage = message || '';
      let imageDescription = '';


      if (image && typeof image === 'string' && image.startsWith('data:image/')) {
        sseWrite({ type: 'chunk', text: '📸 *Scanning game screenshot with Wuxia vision...*\n\n' });
        try {
          const { analyzeImage } = await import('../utils/mediaHandlers.js');
          imageDescription = await analyzeImage(image);
          if (imageDescription) {
            effectiveMessage = effectiveMessage
              ? `${effectiveMessage}\n\n[Attached Screenshot / Guide Analysis:\n${imageDescription}]`
              : `[Attached Screenshot / Guide Analysis:\n${imageDescription}]\n\nPlease analyze this uploaded guide chart or game screenshot in detail, breaking down the gear slots, recommended affixes, and optimal combat tuning.`;
          }
        } catch (imgErr) {
          console.warn('[Web Chat] Vision analysis error:', imgErr.message);
          sseWrite({ type: 'chunk', text: '⚠️ *Vision analysis encountered an issue reading the image. Please describe the item or ask a question directly.*\n\n' });
        }
      }




      let replyText = null;
      let modelUsed = chatMode === 'chat' ? 'moonstomper-chatbot' : 'wiki-ai-synthesizer';
      let wikiRecommendations = [];

      if (chatMode === 'chat') {

        try {
          const chatResult = await generateChatStreamResponse(
            userId,
            username,
            channelId,
            effectiveMessage,
            history,
            'Web Dashboard',
            null,
            (delta) => {
              if (delta) {
                sseWrite({ type: 'chunk', text: delta });
              }
            },
            requestedModel,
            generationController.signal
          );
          replyText = chatResult.text;
          modelUsed = chatResult.modelUsed || 'moonstomper-chatbot';
        } catch (chatErr) {
          if (generationController.signal.aborted || chatErr?.name === 'AbortError') {


            replyText = null;
          } else {
            console.warn('[Web Chat] Chatbot pipeline error:', chatErr.message);
            replyText = '⚔️ My inner energy is in turmoil. Please try again in a moment.';
          }
        }
      } else {

        try {
          wikiRecommendations = await findWikiRecommendations(effectiveMessage, { limit: 5 });
        } catch (rErr) {
          console.warn('[Wiki Recommender] Search error:', rErr.message);
        }

        if (!wikiRecommendations || wikiRecommendations.length === 0) {
          const fallbackRcmds = findCoreKnowledgeRecommendations(effectiveMessage.toLowerCase(), extractQueryTokens(effectiveMessage), 3);
          if (fallbackRcmds && fallbackRcmds.length > 0) {
            wikiRecommendations = fallbackRcmds;
          }
        }

        try {
          replyText = await synthesizeWikiAnswerWithAI(effectiveMessage, wikiRecommendations);
        } catch (aiErr) {
          console.warn('[Wiki AI Synthesis] Fallback:', aiErr.message);
        }

        if (!replyText) {
          replyText = buildWikiGuideSynthesis(effectiveMessage, wikiRecommendations);
          modelUsed = 'wiki-knowledge-engine';
        }
      }





      if (chatMode !== 'chat') {
        sseWrite({ type: 'chunk', text: replyText });
      }
      const response = { text: replyText, modelUsed, noWikiMatch: chatMode !== 'chat' && (!wikiRecommendations || wikiRecommendations.length === 0) };


      if (imageDescription && !String(userId).startsWith('guest_')) {
        (async () => {
          try {
            const factsMatch = imageDescription.match(/(?:Attack|Crit|Affinity|Momentum|Tier|Breakthrough|Rarity|Level)[^.,;\n]+/gi);
            if (factsMatch && factsMatch.length > 0) {
              const facts = factsMatch.map(f => {
                const parts = f.split(/[:=]/);
                return {
                  entityName: 'Where Winds Meet Gear',
                  fieldName: parts[0]?.trim() || 'Stat',
                  observedValue: parts[1]?.trim() || f.trim(),
                  // Read by an AI from a picture: needs a second person to agree.
                  confidence: 0.8,
                  rawReason: `Discovered from web chat screenshot by @${username}`
                };
              });
              await processKnowledgeDiscovery({
                facts,
                sourceMeta: {
                  sourceType: 'screenshot',
                  userId,
                  username,
                  channelId,
                  imageUrl: 'web-upload'
                }
              });
            }
          } catch (dErr) {
            console.warn('[Web Chat] Background discovery error:', dErr.message);
          }
        })();
      }






      const now = Date.now();
      const rows = [
        [channelId, userId, username, 'user', message?.trim() ? message : '[image]', now - 1000, response.modelUsed || 'groq', response.category || 'general']
      ];
      if (response.text && response.text.trim() && !response.noWikiMatch) {
        rows.push([channelId, userId, 'MoonStomper', 'assistant', response.text, now, response.modelUsed || 'groq', response.category || 'general']);
      }
      const placeholders = rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
      await memoryRun(`
        INSERT INTO chat_history (channel_id, user_id, username, role, content, timestamp, model_used, category)
        VALUES ${placeholders}
      `, rows.flat());

      if (clientInstance && !String(userId).startsWith('guest_')) {
        const { syncMemberProfileInAllGuilds } = await import('../utils/activeMemberSync.js');
        syncMemberProfileInAllGuilds(clientInstance, userId).catch(err =>
          console.error(`[Web Chat Profile Sync] Error for ${userId}:`, err.message)
        );
      }

      if (sseHeartbeat) { clearInterval(sseHeartbeat); sseHeartbeat = null; }
      if (!clientGone) {
        sseWrite({ type: 'done', reply: response.text, modelUsed: response.modelUsed, recommendations: wikiRecommendations });
      }
      if (!clientGone && !res.writableEnded) {
        try { res.end(); } catch {  }
      }
      if (!clientGone) {
        console.log(`[Web Chat] ${chatMode} reply completed in ${Date.now() - chatStartMs}ms (model: ${response.modelUsed || 'unknown'}, replyChars: ${(response.text || '').length})`);
      } else {
        console.log(`[Web Chat] ${chatMode} reply abandoned by client after ${Date.now() - chatStartMs}ms`);
      }
    } catch (e) {
      if (sseHeartbeat) { clearInterval(sseHeartbeat); sseHeartbeat = null; }
      console.error('❌ Web Chat Stream Error:', e);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Operation failed' });
      } else if (!clientGone && !res.writableEnded) {

        try { res.write(`data: ${JSON.stringify({ type: 'error', error: 'Operation failed' })}\n\n`); } catch {  }
        res.end();
      }
    }
  });


  app.get('/api/user/chat/history', optionalAuth, async (req, res) => {
    try {
      const user = req.user || guestIdentity(req, res);
      const { userId } = user;
      const { resolveUserChatChannel } = await import('../utils/userChatChannel.js');
      const channelId = await resolveUserChatChannel(getClientInstance() || clientInstance, userId);



      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const before = parseInt(req.query.before, 10);
      const history = Number.isFinite(before)
        ? await memoryAll(`
            SELECT role, content, timestamp, model_used
            FROM chat_history
            WHERE channel_id = ? AND timestamp < ?
            ORDER BY timestamp DESC
            LIMIT ?
          `, [channelId, before, limit + 1])
        : await memoryAll(`
            SELECT role, content, timestamp, model_used
            FROM chat_history
            WHERE channel_id = ?
            ORDER BY timestamp DESC
            LIMIT ?
          `, [channelId, limit + 1]);
      const hasMore = history.length > limit;
      const page = history.slice(0, limit).reverse();


      const contributorKeys = await memoryGet("SELECT COUNT(*) as count FROM contributed_keys WHERE owner_id = ? AND status = 'ACTIVE'", [userId]);
      const isContributor = (userId === OWNER_ID) || (contributorKeys && contributorKeys.count > 0);


      let TEXT_MODEL_CHAIN = [];
      try {
        const groqModule = await import('../utils/groqChat.js');
        TEXT_MODEL_CHAIN = groqModule.TEXT_MODEL_CHAIN || [];
      } catch (importErr) {
        console.warn('[Chat History] Could not import groqChat.js:', importErr.message);
      }


      const lowLimitModels = [
        'groq/compound',
        'groq/compound-mini'
      ];
      const dashboardModels = TEXT_MODEL_CHAIN.filter(m => !lowLimitModels.includes(m));

      res.json({
        success: true,
        history: page,
        hasMore,
        isContributor,
        models: dashboardModels
      });
    } catch (e) {
      console.error('Error fetching chat history:', e);
      res.status(500).json({ error: 'Failed to load chat history' });
    }
  });


  app.post('/api/user/chat/clear', optionalAuth, async (req, res) => {
    try {
      const user = req.user || guestIdentity(req, res);
      const { userId } = user;
      const { resolveUserChatChannel } = await import('../utils/userChatChannel.js');
      const channelId = await resolveUserChatChannel(getClientInstance() || clientInstance, userId);
      await memoryRun('DELETE FROM chat_history WHERE channel_id = ?', [channelId]);
      res.json({ success: true, message: 'Chat history cleared' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to clear chat history' });
    }
  });

  app.get('/api/user/memory', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const row = await memoryGet('SELECT facts, updated_at FROM user_memories WHERE user_id = ?', [userId]);
      if (!row) return res.json({ memories: [], updatedAt: null });
      let memories = [];
      try { memories = JSON.parse(row.facts); } catch {}
      res.json({ memories: Array.isArray(memories) ? memories : [], updatedAt: row.updated_at });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load memories' });
    }
  });

  app.get('/api/user/keys', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const keys = await memoryAll('SELECT key_id, provider, status, requests_helped, tokens_contributed, added_at FROM contributed_keys WHERE owner_id = ?', [userId]);


      if (userId === OWNER_ID && process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'YOUR_GROQ_API_KEY_HERE') {
        const envKeyExists = keys.some(k => k.key_id === 'DEFAULT');
        if (!envKeyExists) {
          keys.unshift({
            key_id: 'DEFAULT',
            provider: 'groq (System Env)',
            status: 'ACTIVE',
            requests_helped: 0,
            tokens_contributed: 0,
            added_at: Date.now()
          });
        }
      }
      res.json({ keys });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load keys' });
    }
  });

  app.post('/api/user/keys/submit', requireAuth, async (req, res) => {
    try {
      const { userId, username } = req.user;
      const { apiKey, provider } = req.body;

      const { validateAndSaveKey } = await import('../services/keyService.js');
      const result = await validateAndSaveKey(userId, username, apiKey);
      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }

      res.json({ success: true, keyId: result.keyId });
    } catch (e) {
      console.error('❌ Error submitting key:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // The AI key pool caches decrypted keys for minutes. Without this a revoked
  // or deleted key keeps being used.
  async function refreshKeyPool() {
    invalidateTursoCache('contributed_keys');
    const { clearKeysCache } = await import('../database/memoryDb.js');
    clearKeysCache();
  }

  app.post('/api/user/keys/toggle', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { keyId, status } = req.body;

      if (!keyId || !status) {
        return res.status(400).json({ error: 'Missing keyId or status.' });
      }

      if (status !== 'ACTIVE' && status !== 'DISABLED') {
        return res.status(400).json({ error: 'Invalid status value. Must be ACTIVE or DISABLED.' });
      }

      const result = await memoryRun("UPDATE contributed_keys SET status = ? WHERE key_id = ? AND owner_id = ? AND status <> 'REVOKED'", [status, keyId, userId]);
      if (result?.rowsAffected > 0) {
        await refreshKeyPool();
        res.json({ success: true });
      } else {
        res.status(400).json({ error: 'This key could not be changed. It is not yours, or the bot owner revoked it.' });
      }
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.delete('/api/user/keys/:keyId', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const { keyId } = req.params;

      if (!keyId) {
        return res.status(400).json({ error: 'Missing keyId.' });
      }

      const result = await memoryRun('DELETE FROM contributed_keys WHERE key_id = ? AND owner_id = ?', [keyId, userId]);
      if (result?.rowsAffected > 0) {
        await refreshKeyPool();
        res.json({ success: true });
      } else {
        res.status(400).json({ error: 'Failed to delete key. You might not be the owner.' });
      }
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.get('/api/user/commands', requireAuth, async (req, res) => {
    try {
      const { userId } = req.user;
      const history = await getRecentCommands(memoryAll, { userId, window: 'all', limit: 50 });
      const { total, successCount } = await getCommandTotals(memoryGet, { userId, window: 'all' });
      const top = await getTopCommands(memoryAll, { userId, window: 'all', limit: 5 });
      res.json({
        history,
        totals: { total, successes: successCount },
        topCommands: top.map(({ command_name, count }) => ({ command_name, count }))
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load command history' });
    }
  });


  app.get('/api/users/names', requireAuth, async (req, res) => {
    try {
      const ids = [...new Set(String(req.query.ids || '').split(',').map(id => id.trim()).filter(Boolean))].slice(0, 200);
      if (ids.length === 0) return res.json({});

      const mapping = {};
      const missingIds = [];


      const placeholders = ids.map(() => '?').join(',');
      const rows = await memoryAll(`SELECT user_id, username FROM profiles WHERE user_id IN (${placeholders})`, ids);
      for (const row of rows) {
        mapping[row.user_id] = row.username;
      }

      for (const id of ids) {
        if (!mapping[id] && /^\d{15,22}$/.test(id) && missingIds.length < 50) {
          missingIds.push(id);
        }
      }


      if (clientInstance && missingIds.length > 0) {
        for (const id of missingIds) {
          try {
            const cachedUser = clientInstance.users.cache.get(id);
            if (cachedUser) {
              mapping[id] = cachedUser.tag || cachedUser.username;
            } else {
              const fetchedUser = await clientInstance.users.fetch(id).catch(() => null);
              if (fetchedUser) {
                mapping[id] = fetchedUser.tag || fetchedUser.username;
              }
            }
          } catch (err) {

          }
        }
      }


      for (const id of ids) {
        if (!mapping[id]) {
          mapping[id] = `User-${id.slice(-4)}`;
        }
      }

      res.json(mapping);
    } catch (e) {
      console.error('❌ User Lookup Error:', e);
      res.status(500).json({ error: 'Operation failed' });
    }
  });






  function escapeLike(s) {
    return String(s).replace(/[\\%_]/g, (c) => '\\' + c);
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const curr = [i];
      for (let j = 1; j <= b.length; j++) {
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = curr;
    }
    return prev[b.length];
  }

  function scoreField(cleanQuery, rawValue) {
    if (!rawValue) return Infinity;
    const val = String(rawValue).toLowerCase().replace(/\s+/g, '');
    if (!val) return Infinity;
    if (val === cleanQuery) return 0;
    if (val.startsWith(cleanQuery)) return 1;
    if (val.includes(cleanQuery)) return 2;

    const maxDist = Math.max(1, Math.floor(cleanQuery.length / 4));
    if (cleanQuery.length >= 3 && levenshtein(cleanQuery, val.slice(0, cleanQuery.length)) <= maxDist) return 3;
    if (cleanQuery.length >= 4 && levenshtein(cleanQuery, val) <= maxDist) return 3;
    return Infinity;
  }

  app.get('/api/player-search', requireAuth, async (req, res) => {
    try {
      const query = (req.query.q || '').trim().toLowerCase();
      const limit = Math.min(parseInt(req.query.limit, 10) || 60, 200);
      const cleanQuery = query.replace(/\s+/g, '');
















      const fields = `
        SELECT p.user_id, p.username,
               d.avatar_url, d.ign AS du_ign, d.game_uid AS du_uid,
               json_extract(p.profile_data, '$.game_username')  AS p_ign,
               json_extract(p.profile_data, '$.game_uid')      AS p_uid,
               json_extract(p.profile_data, '$.sect')          AS p_sect,
               json_extract(p.profile_data, '$.vacation.on_vacation')  AS p_vac,
               json_extract(p.profile_data, '$.leave_status.on_leave') AS p_leave
        FROM profiles p
        LEFT JOIN discord_users d ON d.user_id = p.user_id`;







      const rows = cleanQuery
        ? await memoryAll(
            `${fields}
             WHERE p.username LIKE ? ESCAPE '\\'
                OR json_extract(p.profile_data, '$.game_username') LIKE ? ESCAPE '\\'
                OR p.user_id LIKE ? ESCAPE '\\'
             ORDER BY p.username COLLATE NOCASE ASC
             LIMIT 2000`,
            [`${escapeLike(cleanQuery)}%`, `%${escapeLike(cleanQuery)}%`, `${escapeLike(cleanQuery)}%`]
          )
        : await memoryAll(`${fields} ORDER BY p.username COLLATE NOCASE ASC LIMIT 2000`);

      let entries = [];

      for (const row of rows) {
        const ign = row.p_ign || row.du_ign || '';
        const entry = {
          userId: row.user_id,
          username: row.username || 'Unknown',
          game_username: ign || null,
          game_uid: row.p_uid || row.du_uid || null,
          sect: row.p_sect && row.p_sect !== 'None' ? row.p_sect : null,
          avatar: row.avatar_url || null,
          onVacation: !!row.p_vac,
          onLeave: !!row.p_leave
        };

        if (!cleanQuery) {
          entries.push({ score: 10, entry });
          continue;
        }


        const best = Math.min(
          scoreField(cleanQuery, row.username),
          scoreField(cleanQuery, ign),
          scoreField(cleanQuery, row.user_id)
        );
        if (best !== Infinity) entries.push({ score: best, entry });
      }

      entries.sort((a, b) => a.score - b.score || a.entry.username.localeCompare(b.entry.username));
      const results = entries.slice(0, limit).map(e => e.entry);

      res.json({ results, total: entries.length, shown: results.length });
    } catch (e) {
      console.error('❌ Player Search Error:', e);
      res.status(500).json({ error: 'Failed to search players' });
    }
  });



  app.get('/api/my-guilds', requireServerAdmin, async (req, res) => {
    try {
      const { role, managedGuilds } = req.user;
      const guildIds = role === 'owner'
        ? (await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'")).map(r => r.guild_id)
        : managedGuilds;




      const { pooledMap } = await import('../utils/bounded.js');
      const list = await pooledMap(guildIds, async (guildId) => {
        const appRow = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]);
        const guild = clientInstance?.guilds?.cache?.get(guildId);
        return {
          id: guildId,
          name: guild ? guild.name : (appRow?.guild_name || 'Unknown'),
          icon: guild?.iconURL() || appRow?.guild_icon || null,
          memberCount: guild?.memberCount || 0,
          status: appRow?.status || 'unknown',
          modules: appRow ? JSON.parse(appRow.modules) : {},
          joinedAt: guild?.joinedAt || null,
          ownerId: guild?.ownerId || null
        };
      }, 6);

      res.json(list);
    } catch (e) {
      res.status(500).json({ error: 'Failed to retrieve guilds' });
    }
  });

  app.get('/api/guild/:guildId/overview', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const cacheKey = `overview_${guildId}`;
      const cached = guildCache.get(cacheKey);
      if (cached) return res.json(cached);

      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const appRow = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]) || { status: 'unapproved', modules: '{}', guild_name: guild?.name || 'Unknown' };

      const guildConfig = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let config = {};
      try { config = guildConfig ? JSON.parse(guildConfig.config_data) : {}; } catch {}

      const cmdStats = await getCommandTotals(memoryGet, { guildId, window: '7d' });

      const vacationRows = await memoryAll("SELECT user_id FROM profiles WHERE json_extract(profile_data, '$.vacation.on_vacation') = 1");
      const vacationingMembers = guild ? vacationRows.filter(r => guild.members.cache.has(r.user_id)).length : 0;
      const registeredRow = await memoryGet("SELECT COUNT(*) AS cnt FROM guild_memberships WHERE guild_id = ? AND status = 'approved'", [guildId]);
      const { groq_api_key: storedKey, ...publicConfig } = config;

      const data = {
        guild: {
          id: guildId,
          name: guild?.name || appRow.guild_name,
          icon: guild?.iconURL() || appRow?.guild_icon || null,
          memberCount: guild?.memberCount || 0,
          ownerId: guild?.ownerId || null,
          joinedAt: guild?.joinedAt || null
        },
        approval: {
          status: appRow.status,
          modules: JSON.parse(appRow.modules),
          approvedBy: appRow.approved_by
        },
        config: { ...publicConfig, groq_api_key_set: Boolean(storedKey) },
        stats: {
          commandsLast7d: cmdStats.total,
          commandSuccessRate: cmdStats.total ? Math.round((cmdStats.successCount / cmdStats.total) * 100) : 100,
          vacationingMembers,
          registeredMembers: registeredRow?.cnt || 0
        }
      };

      guildCache.set(cacheKey, data);
      res.json(data);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load guild overview' });
    }
  });

  app.get('/api/guild/:guildId/settings', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const approval = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]) || { status: 'unapproved', modules: '{}', guild_name: guild?.name || 'Unknown' };
      const confRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let config = {};
      try { config = confRow ? JSON.parse(confRow.config_data) : {}; } catch {}



      let storedKey = '';
      try { storedKey = (decryptApiKey(config.groq_api_key) || '').trim(); } catch { storedKey = config.groq_api_key ? '(encrypted)' : ''; }
      res.json({
        guildId,
        status: approval.status,
        modules: JSON.parse(approval.modules),
        config: {
          leave_channel_id: config.leave_channel_id || '',
          prefix: config.prefix || '!',
          language: config.language || 'en',
          welcomeChannel: config.welcomeChannel || '',
          logChannel: config.logChannel || '',
          welcomeMessage: config.welcomeMessage || 'Welcome {user} to the server!',
          groq_api_key_set: Boolean(storedKey),
          groq_api_key_hint: storedKey ? maskSecret(storedKey) : '',
          module_requests: config.module_requests || []
        }
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to load settings' });
    }
  });

  app.post('/api/guild/:guildId/settings', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { modules, config, status } = req.body;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);

      if (status && req.user.role === 'owner') {
        const current = await memoryGet('SELECT status, modules FROM guild_approval WHERE guild_id = ?', [guildId]);
        if (current) {
          await memoryRun('UPDATE guild_approval SET status = ?, updated_at = ? WHERE guild_id = ?', [status, Date.now(), guildId]);
        } else {
          await memoryRun('INSERT INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, ?, ?, ?, ?)', [guildId, guild?.name || 'Unknown', status, '{}', Date.now()]);
        }
      }

      if (modules) {
        let finalModules = { ...modules };
        if (req.user.role !== 'owner') {
          const existingRow = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [guildId]);
          let existingModules = {};
          if (existingRow) {
            try { existingModules = JSON.parse(existingRow.modules); } catch {}
          }
          // Server admins switch profiles themselves. Every other module goes
          // through a request to the bot owner.
          finalModules = { ai: false, ...existingModules };
          if (typeof modules.nameplate === 'boolean') finalModules.nameplate = modules.nameplate;
        } else {

          const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
          let currentConf = {};
          try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch {}

          if (currentConf.module_requests && currentConf.module_requests.length > 0) {
            currentConf.module_requests = [];
            await memoryRun(`
              INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
            `, [guildId, JSON.stringify(currentConf), Date.now()]);
            clearDbCaches();
          }
        }

        const current = await memoryGet('SELECT modules FROM guild_approval WHERE guild_id = ?', [guildId]);
        if (current) {
          await memoryRun('UPDATE guild_approval SET modules = ?, updated_at = ? WHERE guild_id = ?', [JSON.stringify(finalModules), Date.now(), guildId]);
        } else {
          await memoryRun('INSERT INTO guild_approval (guild_id, guild_name, status, modules, updated_at) VALUES (?, ?, ?, ?, ?)', [guildId, guild?.name || 'Unknown', 'pending', JSON.stringify(finalModules), Date.now()]);
        }
      }
      if (config) {





        const incomingKey = typeof config.groq_api_key === 'string' ? config.groq_api_key.trim() : '';
        const looksMasked = incomingKey.includes('•');
        if (config.groq_api_key_clear === true) {
          config.groq_api_key = '';
          delete config.groq_api_key_clear;
        } else if (!incomingKey || looksMasked) {
          delete config.groq_api_key;
        } else if (!isEncryptionConfigured()) {
          return res.status(503).json({ error: 'API keys cannot be saved right now because encryption is not set up on this server.' });
        }
        const { updateGuildSettings } = await import('../services/guildService.js');
        await updateGuildSettings(guildId, config);
      }
      guildCache.delete(`overview_${guildId}`);
      res.json({ success: true, message: 'Settings saved successfully!' });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  });

  const MODULE_REQUEST_LABELS = { ai: 'AI chat', nameplate: 'Profiles' };

  app.post('/api/guild/:guildId/request-module', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const moduleKey = typeof req.body?.moduleKey === 'string' ? req.body.moduleKey.trim() : '';
    if (!Object.prototype.hasOwnProperty.call(MODULE_REQUEST_LABELS, moduleKey)) return res.status(400).json({ error: 'Unknown module.' });
    // Label comes from the server allowlist, never from the request body.
    const moduleLabel = MODULE_REQUEST_LABELS[moduleKey];
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);


      const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let currentConf = {};
      try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch {}

      const moduleRequests = currentConf.module_requests || [];
      if (moduleRequests.includes(moduleKey)) {
        return res.json({ success: true, message: 'This request was already sent.' });
      }
      if (moduleRequests.length >= 20) return res.status(429).json({ error: 'Too many open module requests.' });
      moduleRequests.push(moduleKey);
      currentConf.module_requests = moduleRequests;

      await memoryRun(`
        INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
      `, [guildId, JSON.stringify(currentConf), Date.now()]);
      clearDbCaches();

      const ownerUser = clientInstance ? await clientInstance.users.fetch(OWNER_ID).catch(() => null) : null;

      const requestMessage =
        `🔔 **MODULE ACCESS REQUEST**\n\n` +
        `**Server Admin:** <@${req.user.userId}> (${req.user.username})\n` +
        `**Server:** ${guild?.name || 'Unknown'}\n` +
        `**Server ID:** \`${guildId}\`\n\n` +
        `They are requesting access to the **${moduleLabel}** module for their server.\n` +
        `You can approve this request directly from the Dashboard Modules page!`;

      if (ownerUser) await ownerUser.send({ content: requestMessage, allowedMentions: { parse: [] } }).catch(() => {});
      res.json({ success: true, message: 'Request sent successfully!' });
    } catch (e) {
      console.error("Failed to send module request to owner:", e);
      res.status(500).json({ error: 'Failed to send request' });
    }
  });

  app.post('/api/guild/:guildId/resolve-module-request', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { moduleKey, approve } = req.body;

    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    try {

      const currentConfRow = await memoryGet('SELECT config_data FROM guild_config WHERE guild_id = ?', [guildId]);
      let currentConf = {};
      try { if (currentConfRow) currentConf = JSON.parse(currentConfRow.config_data); } catch {}

      if (currentConf.module_requests) {
        currentConf.module_requests = currentConf.module_requests.filter(k => k !== moduleKey);
        await memoryRun(`
          INSERT INTO guild_config (guild_id, config_data, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET config_data = excluded.config_data, updated_at = excluded.updated_at
        `, [guildId, JSON.stringify(currentConf), Date.now()]);
      }


      const approval = await memoryGet('SELECT * FROM guild_approval WHERE guild_id = ?', [guildId]);
      if (approval && Object.prototype.hasOwnProperty.call(MODULE_REQUEST_LABELS, moduleKey)) {
        const modules = JSON.parse(approval.modules);
        modules[moduleKey] = approve;
        guildCache.delete(`overview_${guildId}`);
        await memoryRun('UPDATE guild_approval SET modules = ?, updated_at = ? WHERE guild_id = ?', [JSON.stringify(modules), Date.now(), guildId]);
      }

      clearDbCaches();
      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to resolve request' });
    }
  });

  app.get('/api/guild/:guildId/members', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const guild = clientInstance?.guilds?.cache?.get(guildId);
      const vacRows = await memoryAll(`
        SELECT user_id, username, profile_data, updated_at FROM profiles
        WHERE json_extract(profile_data, '$.vacation.on_vacation') = 1
           OR json_extract(profile_data, '$.leave_status.on_leave') = 1
      `);

      const members = vacRows
        .filter(row => guild?.members.cache.has(row.user_id))
        .map(row => {
        let profile = {};
        try { profile = JSON.parse(row.profile_data); } catch {}
        return {
          userId: row.user_id,
          username: row.username,
          avatar: guild?.members?.cache?.get(row.user_id)?.user?.displayAvatarURL() || null,
          vacation: profile.vacation || {},
          leaveStatus: profile.leave_status || {},
          onVacation: profile.vacation?.on_vacation || false,
          onLeave: profile.leave_status?.on_leave || false,
          updatedAt: row.updated_at
        };
      });
      res.json({ members });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to load members' });
    }
  });

  app.get('/api/guild/:guildId/analytics', requireGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    try {
      const totals = await getCommandTotals(memoryGet, { guildId, window: 'all' });
      const today = await getCommandCount(memoryGet, { guildId, window: 'today' });
      const mostUsed = await getTopCommands(memoryAll, { guildId, window: 'all', limit: 10 });
      const topUsers = await getTopUsers(memoryAll, { guildId, window: 'all', limit: 10 });
      const dailyActivity = (await getCommandDailyActivity(memoryGet, { guildId, days: 7 })).map(b => ({
        label: new Date(b.timestampStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        total: b.total,
        fails: b.fails
      }));

      res.json({
        total: totals.total,
        successRate: totals.total ? Math.round((totals.successCount / totals.total) * 100) : 100,
        failures: totals.failCount,
        today,
        mostUsed,
        dailyActivity,
        topUsers
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
  });




  app.get('/api/owner/keys', requireOwner, async (req, res) => {
    try {
      const keys = await memoryAll(`
        SELECT key_id as id, owner_id, owner_username, provider, status,
               requests_helped, added_at as created_at, api_key
        FROM contributed_keys
        ORDER BY added_at DESC
      `);
      res.json({
        success: true,
        keys: keys.map(({ api_key, ...key }) => {
          let hint = '****';
          try { hint = maskSecret(decryptApiKey(api_key)); } catch {}
          return { ...key, key_hint: hint };
        })
      });
    } catch (e) {
      console.error('Error fetching contributed keys:', e);
      res.status(500).json({ error: 'Failed to fetch keys' });
    }
  });

  const changedNothing = (result) => Number(result?.changes ?? result?.rowsAffected ?? 1) === 0;

  app.post('/api/owner/keys/:keyId/revoke', requireOwner, async (req, res) => {
    try {
      const { keyId } = req.params;
      const changed = await memoryRun("UPDATE contributed_keys SET status = 'REVOKED' WHERE key_id = ?", [keyId]);
      if (changedNothing(changed)) return res.status(404).json({ error: 'Key not found.' });
      await refreshKeyPool();
      res.json({ success: true, message: 'Key revoked successfully.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to revoke key' });
    }
  });

  app.post('/api/owner/keys/:keyId/restore', requireOwner, async (req, res) => {
    try {
      const { keyId } = req.params;
      const changed = await memoryRun("UPDATE contributed_keys SET status = 'ACTIVE' WHERE key_id = ?", [keyId]);
      if (changedNothing(changed)) return res.status(404).json({ error: 'Key not found.' });
      await refreshKeyPool();
      res.json({ success: true, message: 'Key restored successfully.' });
    } catch (e) {
      res.status(500).json({ error: 'Failed to restore key' });
    }
  });



  app.get('/api/bot/status', requireOwner, async (req, res) => {
    try {
      const totalGuilds = clientInstance?.guilds?.cache?.size || 0;
      const totalMembers = clientInstance?.guilds?.cache ? clientInstance.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0) : 0;
      const totalChannels = clientInstance?.channels?.cache?.size || 0;
      let maintenanceMode = false;
      try {
        const mRow = await memoryGet("SELECT stat_value FROM system_stats WHERE stat_key = 'maintenance_mode'");
        maintenanceMode = mRow ? mRow.stat_value === 'true' : false;
      } catch {}
      let silentMode = false;
      try {
        const sRow = await memoryGet("SELECT stat_value FROM system_stats WHERE stat_key = 'silent_mode'");
        silentMode = sRow ? sRow.stat_value === 'true' : false;
      } catch {}
      res.json({
        status: clientInstance ? 'online' : 'standalone',
        botUser: clientInstance?.user ? {
          username: clientInstance.user.username,
          avatar: clientInstance.user.displayAvatarURL(),
          id: clientInstance.user.id
        } : { username: 'MoonStomper', avatar: null, id: '0' },
        uptime: Math.round(process.uptime()),
        ping: clientInstance?.ws?.ping != null ? Number(clientInstance.ws.ping) : 0,
        version: PACKAGE_VERSION,
        environment: process.env.NODE_ENV || 'production',
        hosting: process.env.BOT_ROLE === 'PRIMARY' ? 'Render Primary' : 'Render Standby',
        shards: { current: 0, total: 1 },
        counts: { guilds: totalGuilds, members: totalMembers, channels: totalChannels },
        state: getBotState(),
        serverRole: getBotRole(),
        lastHeartbeatTime: getLastHeartbeatTime(),
        dbMode: getDbMode ? getDbMode() : 'sqlite',
        githubDb: getGithubDbSyncStatus ? getGithubDbSyncStatus() : null,
        standaloneTursoMode: false,
        fullSync: { running: false },
        renderHealth: await getRenderServiceHealth().catch(() => null),
        clusterTelemetry: await fetchClusterTelemetry().catch(() => null),
        maintenanceMode,
        silentMode,
        adsEnabled: await getAdsEnabled({ force: true })
      });
    } catch (err) {
      console.error('[/api/bot/status] ERROR:', err);
      res.status(500).json({ error: 'Operation failed' });
    }
  });




  registerClusterRoutes(app, {
    requireOwner,
    fetchClusterTelemetry,
    // Same choice as memoryDb.js: a web-only host keeps its data in another file.
    dbPath: process.env.MEM_DB_PATH
      || path.resolve(__dirname, `../database/${process.env.IS_WEB === 'true' ? 'memory.web.db' : 'memory.db'}`)
  });



  app.get('/api/bot/analytics', requireOwner, async (req, res) => {
    try {
      const totals = await getCommandTotals(memoryGet, { window: 'all' });
      const today = await getCommandCount(memoryGet, { window: 'today' });
      const mostUsed = await getTopCommands(memoryAll, { window: 'all', limit: 10 });
      const topUsers = await getTopUsers(memoryAll, { window: 'all', limit: 10 });

      const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const failuresHistory = (await getCommandDailyActivity(memoryGet, { days: 7 })).map(b => {
        const d = new Date(b.timestampStart);
        return { label: `${MONTHS[d.getMonth()]} ${d.getDate()}`, fails: Number(b.fails), total: Number(b.total) };
      });

      res.json({
        total: totals.total ? Number(totals.total) : 0,
        successRate: totals.total ? Math.round((Number(totals.successCount) / Number(totals.total)) * 100) : 100,
        failures: totals.failCount ? Number(totals.failCount) : 0,
        today: today ? Number(today) : 0,
        mostUsed: mostUsed.map(c => ({ ...c, count: Number(c.count), avgTime: Number(c.avgTime), successRate: Number(c.successRate) })),
        failuresHistory,
        topUsers: topUsers.map(u => ({ ...u, count: Number(u.count), lastUsed: Number(u.lastUsed) }))
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
  });


  app.get('/api/servers', requireOwner, async (req, res) => {
    try {
      const approved = await memoryAll('SELECT * FROM guild_approval');
      const list = approved.map(appRow => {
        const guild = clientInstance?.guilds?.cache?.get(appRow.guild_id);

        let modulesObj = {};
        try {
          if (appRow.modules) modulesObj = JSON.parse(appRow.modules);
        } catch (parseErr) {
          console.error(`[API /api/servers] Failed to parse modules for guild ${appRow.guild_id}:`, parseErr.message);
        }

        return {
          id: appRow.guild_id,
          name: guild ? guild.name : appRow.guild_name,
          icon: (guild && typeof guild.iconURL === 'function') ? guild.iconURL() : (appRow?.guild_icon || null),
          memberCount: guild ? guild.memberCount : 0,
          status: appRow.status,
          modules: modulesObj,
          joinedAt: guild ? guild.joinedAt : null,
          ownerId: guild ? guild.ownerId : null
        };
      });
      res.json(list);
    } catch (e) {
      console.error('[API /api/servers] Error retrieving servers list:', e);
      res.status(500).json({ error: 'Failed to retrieve servers list' });
    }
  });




  app.get('/api/database/stats', requireOwner, async (req, res) => {
    let memorySize = 0;
    try {
      const isWeb = process.env.IS_WEB === 'true';
      const memoryPath = path.resolve(__dirname, '../database/' + (isWeb ? 'memory.web.db' : 'memory.db'));
      memorySize = fs.existsSync(memoryPath) ? fs.statSync(memoryPath).size : 0;
    } catch {}
    const memoryTables = (await memoryAll("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).map(t => t.name);
    res.json({ dbType: 'SQLite / Turso sync replica', connection: 'connected', memory: { size: memorySize, tables: memoryTables } });
  });

  const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

  app.get('/api/database/tables/:dbType/:tableName', requireOwner, async (req, res) => {
    const { dbType, tableName } = req.params;
    if (dbType !== 'memory') return res.status(400).json({ error: 'Invalid database' });

    const activeDb = memoryDb;
    try {
      const tables = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
      if (!tables.includes(tableName)) return res.status(400).json({ error: 'Invalid table name' });
      const columns = activeDb.pragma(`table_info(${quoteIdent(tableName)})`).map(c => c.name);
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit) || 10));
      const offset = (page - 1) * limit;
      const search = req.query.search || '';
      const sortBy = req.query.sortBy || '';
      const sortOrder = req.query.sortOrder === 'desc' ? 'DESC' : 'ASC';
      let query = `SELECT * FROM ${quoteIdent(tableName)}`;
      let countQuery = `SELECT COUNT(*) as cnt FROM ${quoteIdent(tableName)}`;
      const params = [];
      if (search && columns.length > 0) {
        const likeClauses = columns.map(col => `${quoteIdent(col)} LIKE ?`).join(' OR ');
        query += ` WHERE ${likeClauses}`;
        countQuery += ` WHERE ${likeClauses}`;
        for (let i = 0; i < columns.length; i++) params.push(`%${search}%`);
      }
      if (sortBy && columns.includes(sortBy)) query += ` ORDER BY ${quoteIdent(sortBy)} ${sortOrder}`;
      query += ` LIMIT ${limit} OFFSET ${offset}`;
      const rows = activeDb.prepare(query).all(...params);
      const countResult = activeDb.prepare(countQuery).get(...params);
      res.json({ columns, rows, totalRows: countResult?.cnt || 0, page, totalPages: Math.ceil((countResult?.cnt || 0) / limit) });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  // Spreadsheet programs run cells that start with these characters as formulas.
  const csvCell = (val) => {
    const s = String(val ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  app.get('/api/database/export/:dbType/:tableName', requireOwner, async (req, res) => {
    const { dbType, tableName } = req.params;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    if (dbType !== 'memory') return res.status(400).send('Invalid db type');

    const activeDb = memoryDb;
    try {
      const tables = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
      if (!tables.includes(tableName)) return res.status(400).send('Invalid table');
      // Stop work as soon as the client goes away; yields between batches
      // keep the event loop (and the close event) moving on large tables.
      let clientGone = false;
      req.on('close', () => { clientGone = true; });
      // A slow download must not pile the whole table up in memory.
      const yieldToLoop = () => new Promise((resolve) => {
        if (!res.writableNeedDrain || clientGone) return setImmediate(resolve);
        const go = () => { res.off('drain', go); res.off('close', go); resolve(); };
        res.on('drain', go);
        res.on('close', go);
      });
      if (format === 'json') {
        res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.json`);
        res.setHeader('Content-type', 'application/json');
        const stmt = activeDb.prepare(`SELECT * FROM ${quoteIdent(tableName)}`);
        res.write('[\n');
        let first = true;
        let batch = 0;
        for (const row of stmt.iterate()) {
          if (clientGone) return res.end();
          if (!first) res.write(',\n');
          res.write('  ' + JSON.stringify(row));
          first = false;
          if (++batch >= 100) { batch = 0; await yieldToLoop(); }
        }
        if (clientGone) return res.end();
        res.write('\n]');
        return res.end();
      }
      res.setHeader('Content-disposition', `attachment; filename=${tableName}_export_${Date.now()}.csv`);
      res.setHeader('Content-type', 'text/csv');
      const columns = activeDb.pragma(`table_info(${quoteIdent(tableName)})`).map(c => c.name);
      res.write(columns.map((c) => csvCell(c)).join(',') + '\n');
      const stmt = activeDb.prepare(`SELECT * FROM ${quoteIdent(tableName)}`);
      let batch = 0;
      for (const row of stmt.iterate()) {
        if (clientGone) return res.end();
        const line = columns.map(col => {
          const val = row[col];
          if (val === null || val === undefined) return '';
          const strVal = typeof val === 'object' ? JSON.stringify(val) : String(val);
          return csvCell(strVal);
        }).join(',') + '\n';
        res.write(line);
        if (++batch >= 100) { batch = 0; await yieldToLoop(); }
      }
      return res.end();
    } catch (e) {
      if (!res.headersSent) res.status(500).send('Export failed');
      else { try { res.end(); } catch {} }
    }
  });



  registerOwnerRoutes(app, {
    requireAuth,
    requireOwner,
    botBridge,
    eventBus,
    Events,
    memoryRun,
    memoryAll,
    saveAllGithubTables,
    restoreFromGithubStructured,
    syncDatabases,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} },
    onAdsToggled: (enabled) => {
      setAdsEnabledCache(enabled);
      bumpAppCacheVersion();
      broadcastWS({ event: 'ads_toggled', enabled: Boolean(enabled) });
    },
    onDbRestored: async () => {
      const enabled = await getAdsEnabled({ force: true });
      broadcastWS({ event: 'ads_toggled', enabled: Boolean(enabled) });
    }
  });






  const notificationEngine = createNotificationEngine({
    memoryGet,
    memoryAll,
    memoryRun,
    getClientInstance: () => getClientInstance() || clientInstance,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} },
    isUserActive
  });

  registerAccountRoutes(app, {
    JWT_SECRET,
    OWNER_ID,
    getClientInstance: () => getClientInstance() || clientInstance
  });

  registerMessagingRoutes(app, { requireAppAccount, engine: notificationEngine });

  registerBetaRoutes(app, {
    requireAuth,
    optionalAuth,
    memoryGet,
    memoryAll,
    memoryRun,
    engine: notificationEngine,
    getClientInstance: () => getClientInstance() || clientInstance,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} }
  });



  registerBetaVoiceRoutes(app, {
    requireAuth,
    getClientInstance: () => getClientInstance() || clientInstance,

    verifyToken: (token) => token ? verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID }) : null,
  });


  registerNotificationRoutes(app, {
    requireAuth,
    optionalAuth,
    requireGuildAccess,
    memoryGet,
    memoryAll,
    memoryRun,
    engine: notificationEngine,
    getClientInstance: () => getClientInstance() || clientInstance,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} }
  });

  // M3/A11: partner/disciple invitation inbox. Guild join approvals stay on
  // the existing notifications routes; the inbox only reads them.
  registerInvitationRoutes(app, {
    requireAuth,
    verifyGuildAdminLive,
    memoryGet,
    memoryAll,
    memoryRun,
    getClientInstance: () => getClientInstance() || clientInstance,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} }
  });


  initGithubMediaStore({
    memoryRun,
    memoryAll,
    memoryGet,
    memoryBatch: memoryRun ? memoryBatch : null
  });

  registerOwnerStorageRoutes(app, {
    requireAuth,
    memoryRun,
    memoryAll,
    memoryGet,
    memoryBatch: memoryRun ? memoryBatch : null,
    markTableDirty: (t) => { try { markTableDirty(t); } catch {} }
  });


  registerUpdateRoutes(app);

  registerGuildRewardRoutes(app, {
    requireAuth,
    optionalAuth,
    requireGuildAccess,
    getClientInstance: () => getClientInstance() || clientInstance,
  });

  registerCodeRoutes(app, {
    requireAppAccount,
    optionalAppAccount,
    requireOwner,
  });

  // Where Winds Meet build DPS API. Engine modules are loaded lazily, so a
  // missing engine never blocks dashboard boot.
  registerWwmRoutes(app, { requireAuth });







  function getPcExePath(v) {
    const pcDirs = [
      path.resolve(__dirname, '../../beta/pc'),
      path.resolve(__dirname, '../../moonstomper_app/dist')
    ];
    let allExes = [];
    for (const d of pcDirs) {
      if (fs.existsSync(d)) {
        try {
          const files = fs.readdirSync(d).filter(f => f.endsWith('.exe')).map(f => path.join(d, f));
          allExes.push(...files);
        } catch {}
      }
    }
    const runnerDir = path.resolve(__dirname, '../../moonstomper_app/build/windows/x64/runner/Release');
    if (fs.existsSync(runnerDir)) {
      try {
        const files = fs.readdirSync(runnerDir).filter(f => f.endsWith('.exe')).map(f => path.join(runnerDir, f));
        allExes.push(...files);
      } catch {}
    }
    allExes = [...new Set(allExes)];


    const nativeSetups = allExes.filter(p => {
      const bn = path.basename(p).toLowerCase();
      return !bn.includes('webpage') && (bn.includes('setup') || bn.includes('installer'));
    });
    if (nativeSetups.length > 0) return nativeSetups[0];


    const nativeExes = allExes.filter(p => !path.basename(p).toLowerCase().includes('webpage'));
    if (nativeExes.length > 0) return nativeExes[0];


    const webpageExes = allExes.filter(p => path.basename(p).toLowerCase().includes('webpage'));
    if (webpageExes.length > 0) return webpageExes[0];

    return path.resolve(__dirname, '../../beta/pc/MoonStomper-Setup.exe');
  }

  function getMobileApkPath(v) {
    const mobileDirs = [
      path.resolve(__dirname, '../../beta/mobile'),
      path.resolve(__dirname, '../../moonstomper_app/build/app/outputs/flutter-apk')
    ];
    let allApks = [];
    for (const d of mobileDirs) {
      if (fs.existsSync(d)) {
        try {
          const files = fs.readdirSync(d).filter(f => f.endsWith('.apk')).map(f => path.join(d, f));
          allApks.push(...files);
        } catch {}
      }
    }
    allApks = [...new Set(allApks)];


    const nativeApks = allApks.filter(p => !path.basename(p).toLowerCase().includes('webpage'));
    if (nativeApks.length > 0) {
      if (v) {
        const match = nativeApks.find(p => path.basename(p).includes(v));
        if (match) return match;
      }
      return nativeApks[nativeApks.length - 1];
    }


    const webpageApks = allApks.filter(p => path.basename(p).toLowerCase().includes('webpage'));
    if (webpageApks.length > 0) return webpageApks[webpageApks.length - 1];

    return path.resolve(__dirname, '../../beta/mobile/MoonStomperChat-v0.1.34 (webpage based).apk');
  }

  let downloadsInfoCache = null;

  app.get('/api/downloads/info', (req, res) => {
    const o = req.headers.origin;
    if (o && /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost|ionic:\/\/localhost)$/.test(o)) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    // Version files and asset stats change rarely; a short server-side
    // cache keeps bursts of this endpoint off the synchronous filesystem.
    if (downloadsInfoCache && Date.now() - downloadsInfoCache.at < 60000) {
      return res.json(downloadsInfoCache.info);
    }
    let versions = {};
    try {
      versions = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../beta/version.json'), 'utf8'));
    } catch {}

    const pcFile = getPcExePath(versions.pc);
    const mobileFile = getMobileApkPath(versions.mobile);

    const statSafe = (filePath, defaultName, version) => {
      try {
        const st = fs.statSync(filePath);
        const isWebpage = path.basename(filePath).toLowerCase().includes('webpage');
        return {
          file: path.basename(filePath),
          bytes: st.size,
          mtime: st.mtimeMs,
          version: version || '1.0.0',
          isWebpageBased: isWebpage,
          isNative: !isWebpage
        };
      } catch {
        return {
          file: defaultName,
          bytes: 0,
          missing: true,
          version: version || '1.0.0',
          isWebpageBased: false,
          isNative: true
        };
      }
    };

    const info = {
      pc: statSafe(pcFile, 'MoonStomper-Setup.exe', versions.pc || '1.0.0'),
      mobile: statSafe(mobileFile, 'MoonStomper.apk', versions.mobile || '0.1.34')
    };
    downloadsInfoCache = { at: Date.now(), info };

    res.json(info);
  });

  function serveDownload(k, req, res) {
    let versions = {};
    try {
      versions = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../beta/version.json'), 'utf8'));
    } catch {}

    let targetFile;
    let contentType;
    if (k === 'pc') {
      targetFile = getPcExePath(versions.pc);
      contentType = 'application/x-msdownload';
    } else if (k === 'mobile') {
      targetFile = getMobileApkPath(versions.mobile);
      contentType = 'application/vnd.android.package-archive';
    }

    if (!targetFile || !fs.existsSync(targetFile)) {
      return res.status(404).json({ error: 'Build not published yet' });
    }

    const downloadName = path.basename(targetFile);
    try {
      const st = fs.statSync(targetFile);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('Content-Length', st.size);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('ETag', `"${Math.floor(st.mtimeMs).toString(16)}-${st.size.toString(16)}"`);
    } catch {}
    res.sendFile(targetFile, (err) => {
      if (err && !res.headersSent) {
        try { res.status(500).json({ error: 'Download failed' }); } catch {}
      }
    });
  }

  const CF_DOWNLOAD_BASE = 'https://moonstepdownload.voltz-01.workers.dev';

  app.get('/downloads/pc', (req, res) => {
    const localTarget = getPcExePath();
    if (fs.existsSync(localTarget)) {
      return serveDownload('pc', req, res);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.redirect(302, `${CF_DOWNLOAD_BASE}/pc`);
  });

  app.get('/downloads/mobile', (req, res) => {
    const localTarget = getMobileApkPath();
    if (fs.existsSync(localTarget)) {
      return serveDownload('mobile', req, res);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.redirect(302, `${CF_DOWNLOAD_BASE}/mobile`);
  });

  app.get('/downloads/direct/:target', (req, res) => {
    serveDownload(req.params.target, req, res);
  });









  function resolveDownloadTarget(root, name) {
    if (typeof name !== 'string' || !name || name.includes('\0')) return null;


    if (name.split(/[\\/]/).some((segment) => segment.startsWith('.'))) return null;
    let absRoot;
    try {
      absRoot = fs.realpathSync(path.resolve(root));
    } catch {
      return null;
    }
    const candidate = path.resolve(absRoot, name);
    const inside = (p) => p === absRoot || p.startsWith(absRoot + path.sep);
    if (!inside(candidate)) return null;
    try {
      const real = fs.realpathSync(candidate);
      if (!inside(real)) return null;
      return fs.statSync(real).isFile() ? real : null;
    } catch {
      return null;
    }
  }


  app.get('/downloads/:filename', (req, res, next) => {
    const fn = req.params.filename;
    if (fn === 'mobile' || fn === 'pc') return next();

    const downloadRoots = [
      path.resolve(__dirname, '../../beta/pc'),
      path.resolve(__dirname, '../../beta/mobile')
    ];
    for (const root of downloadRoots) {
      const target = resolveDownloadTarget(root, fn);
      if (target) return res.download(target, path.basename(target));
    }



    const isPlainName = !fn.includes('/') && !fn.includes('\\');
    if (isPlainName && fn.endsWith('.apk')) {
      return res.redirect(302, `${CF_DOWNLOAD_BASE}/mobile`);
    }
    if (isPlainName && fn.endsWith('.exe')) {
      return res.redirect(302, `${CF_DOWNLOAD_BASE}/pc`);
    }


    return res.status(404).json({ error: 'Not found' });
  });




  function bustAssetCache(html) {
    if (!html) return html;
    const currentBuildTs = BUILD_VERSION;
    return html.replace(/(href|src)=["'](?!\/\/|http|data:)([^"']+\.(?:css|js))(?:\?[^"']*)?["']/gi, (match, attr, filePath) => {
      return `${attr}="${filePath}?v=${currentBuildTs}"`;
    });
  }

  async function sendIndexHtml(res, req = null) {
    const htmlPath = path.join(__dirname, 'public', 'index.html');
    let html = await readCachedTextFile(htmlPath);
    html = bustAssetCache(html);
    const adsEnabled = await getAdsEnabled();
    html = injectAdsenseScript(html, {
      enabled: adsEnabled,
      reqPath: req?.path || '/',
      query: req?.query || {},
      htmlName: 'index.html'
    });
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  }










  const REDIRECT_SKIP_PREFIXES = ['/api', '/auth', '/health', '/downloads'];
  const ASSET_EXT_RE = /\.(?:js|css|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|eot|json|map|txt|mp3|mp4|webm)(?:\?|$)/i;

  function renderClusterInterstitial(target, originalUrl) {
    const targetAttr = String(target + originalUrl).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>MoonStomper — Redirecting…</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #0e1013; color: #e8eaf0; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
  .card { background: #171a20; border: 1px solid #262b33; border-radius: 14px; padding: 36px 40px; max-width: 460px; width: 90%; text-align: center; box-shadow: 0 12px 40px rgba(0,0,0,.45); }
  .bolt { font-size: 40px; margin-bottom: 12px; }
  h1 { font-size: 20px; margin-bottom: 10px; }
  p { color: #9aa2af; font-size: 14px; line-height: 1.5; margin-bottom: 8px; }
  .count { font-size: 34px; font-weight: 700; color: #4cc38a; margin: 12px 0 20px; }
  .btns { display: flex; gap: 10px; justify-content: center; }
  button { flex: 1; padding: 11px 14px; border: none; border-radius: 9px; font-size: 14px; font-weight: 600; cursor: pointer; transition: opacity .15s; }
  button:hover { opacity: .85; }
  .go { background: #4cc38a; color: #0e1013; }
  .stay { background: #262b33; color: #c9cfd9; }
</style>
</head>
<body data-cluster-target="${targetAttr}">
<div class="card">
  <div class="bolt">⚡</div>
  <h1>A faster MoonStomper site is active</h1>
  <p>Redirecting you to the primary instance…</p>
  <div class="count" id="count">5</div>
  <div class="btns">
    <button class="go" id="go">Go now →</button>
    <button class="stay" id="stay">Stay here</button>
  </div>
</div>
<script src="/js/cluster-interstitial.js"></script>
</body>
</html>`;
  }

  app.use((req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (REDIRECT_SKIP_PREFIXES.some(p => req.path === p || req.path.startsWith(p + '/'))) return next();
      if (ASSET_EXT_RE.test(req.path) && !req.path.endsWith('.html')) return next();
      if (isSelfPrimary()) return next();
      const host = req.get('host') || '';
      if (isLocalRequestHost(host) || process.env.DEV_MODE === 'true') {
        return next();
      }
      const status = getCachedStatus();
      if (!status.primaryAlive || !status.primaryUrl) return next();
      const target = status.primaryUrl;
      if (requestHostMatchesPrimary(host, target)) return next();


      if (req.cookies?.cluster_skip === '1') return next();

      if (req.query.skip_cluster === '1') {
        res.setHeader('Set-Cookie', 'cluster_skip=1; Max-Age=604800; Path=/; SameSite=Lax');
        return next();
      }






      if (req.method === 'GET' && req.get('sec-fetch-dest') === 'document' && !req.path.startsWith('/beta')) {
        console.log(`[Cluster] Serving redirect interstitial for ${req.originalUrl} -> ${target}`);
        res.status(200)
          .setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
          .send(renderClusterInterstitial(target, req.originalUrl));
        return;
      }
      console.log(`[Cluster] Redirecting ${req.originalUrl} to primary ${target}`);
      res.redirect(302, target + req.originalUrl);
    } catch (e) {
      console.error('[Cluster] Redirect middleware error:', e.message);
      next();
    }
  });








  // SH1: the beta shell now lives on the website; old PC/APK wrappers land here.
  app.get('/beta/shell.html', (req, res) => res.redirect(302, req.query.dm ? '/messages' : '/'));
  const BETA_DIR = path.resolve(__dirname, '../../beta/shared');
  if (fs.existsSync(BETA_DIR)) {
    app.use('/beta', express.static(BETA_DIR, {
      etag: true,
      lastModified: true,
      maxAge: 0,
      setHeaders(res, filePath) {



        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
        } else if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else if (filePath.endsWith('.css')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          res.setHeader('Content-Type', 'text/css; charset=utf-8');
        }
      }
    }));
  }

  app.get('/', (req, res) => {
    sendIndexHtml(res, req);
  });

  // Self-hosted browser OCR assets (Tesseract.js, core WASM, tessdata, ONNX Runtime).
  // Mounted before the public rewrite middleware so minified bundles and .wasm/.mjs/.gz
  // files are never rewritten and get long-lived cache + strict MIME headers.
  {
    const nodeRequire = createRequire(import.meta.url);
    const ocrStaticOpts = {
      etag: true,
      lastModified: true,
      maxAge: '7d',
      dotfiles: 'ignore',
      setHeaders(res, filePath) {
        res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
        res.removeHeader('Pragma');
        res.removeHeader('Expires');
        if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        } else if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (filePath.endsWith('.gz')) {
          res.setHeader('Content-Type', 'application/gzip');
        } else if (filePath.endsWith('.json')) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    };
    try {
      const tesseractDistDir = path.join(path.dirname(nodeRequire.resolve('tesseract.js/package.json')), 'dist');
      app.use('/vendor/ocr/tesseract', express.static(tesseractDistDir, ocrStaticOpts));
    } catch {}
    try {
      const tesseractCoreDir = path.dirname(nodeRequire.resolve('tesseract.js-core/package.json'));
      app.use('/vendor/ocr/tesseract-core', express.static(tesseractCoreDir, ocrStaticOpts));
    } catch {}
    app.use('/vendor/ocr/ort', express.static(path.join(__dirname, 'public', 'vendor', 'ocr', 'ort'), ocrStaticOpts));
    const localTessdataDir = path.join(__dirname, 'public', 'vendor', 'ocr', 'tessdata');
    app.get('/vendor/ocr/tessdata/:file', (req, res) => {
      const m = /^([a-z0-9_]+)\.traineddata\.gz$/i.exec(String(req.params.file || ''));
      if (!m) return res.status(404).json({ error: 'Not found' });
      const lang = m[1];
      let target = path.join(localTessdataDir, `${lang}.traineddata.gz`);
      if (!fs.existsSync(target)) {
        try {
          const pkgDir = path.dirname(nodeRequire.resolve(`@tesseract.js-data/${lang}/package.json`));
          const cand = path.join(pkgDir, '4.0.0_best_int', `${lang}.traineddata.gz`);
          if (fs.existsSync(cand)) target = cand;
        } catch {}
      }
      if (!fs.existsSync(target)) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // A root keeps "send" from refusing installs under a dot folder.
      return res.sendFile(path.basename(target), { root: path.dirname(target) });
    });
  }




  app.use(async (req, res, next) => {
    const isHtml = req.path.endsWith('.html');
    const isSw = req.path === '/sw.js';
    const isJs = req.path.endsWith('.js') && !isSw;
    if (!isHtml && !isJs && !isSw) return next();




    const publicRoot = path.resolve(__dirname, 'public');
    const filePath = path.resolve(publicRoot, '.' + path.posix.normalize('/' + req.path));
    if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
      return next();
    }
    let src;
    try {
      src = await readCachedTextFile(filePath);
    } catch {
      return next();
    }
    if (isSw) {




      src = src.replace(/__BUILD_VERSION__/g, String(APP_CACHE_VERSION));
      res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      return res.send(src);
    }
    if (isHtml) {
      src = bustAssetCache(src);
      const adsEnabled = await getAdsEnabled();
      src = injectAdsenseScript(src, {
        enabled: adsEnabled,
        reqPath: req.path,
        query: req.query,
        htmlName: path.basename(filePath)
      });
      res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
    } else {






      src = src.replace(
        /((?:from\s+|import\s*\(\s*|import\s+))(['"])(\.{0,2}\/[^'"]+\.js)(['"])/g,
        (match, prefix, q1, file, q2) => {
          if (/\?/.test(file)) return match;
          return `${prefix}${q1}${file}?v=${BUILD_VERSION}${q2}`;
        }
      );





      // An address with the deployed commit always means this very file. During
      // development files change while the server runs, so nothing is kept.
      res.setHeader('Cache-Control', DEPLOYED_COMMIT && req.query.v === DEPLOYED_COMMIT
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, must-revalidate');
    }
    res.setHeader('Content-Type', isHtml ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8');
    res.send(src);
  });



  app.use(express.static(path.join(__dirname, 'public'), {
    etag: true,
    lastModified: true,
    maxAge: '7d',
    setHeaders: function(res, filePath, stat) {
      if (filePath.endsWith('sw.js') || filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else {

        res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
        res.removeHeader('Pragma');
        res.removeHeader('Expires');
      }
      if (filePath.endsWith('.html')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
      else if (filePath.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      else if (filePath.endsWith('.css')) res.setHeader('Content-Type', 'text/css; charset=utf-8');
      else if (filePath.endsWith('.svg')) res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      else if (filePath.endsWith('.json')) res.setHeader('Content-Type', 'application/json; charset=utf-8');





      res.setHeader('X-Content-Type-Options', 'nosniff');
      const uploadsRoot = path.join(__dirname, 'public', 'uploads') + path.sep;
      // On case-insensitive filesystems the casing in the URL/path can
      // differ from the on-disk root; compare lowercased there.
      const isUpload = process.platform === 'win32'
        ? filePath.toLowerCase().startsWith(uploadsRoot.toLowerCase())
        : filePath.startsWith(uploadsRoot);
      if (isUpload) {
        const { mime, inline } = safeServingType({ filename: filePath });
        res.setHeader('Content-Type', mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime);
        res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${path.basename(filePath)}"`);
      }
    }
  }));



  async function resolveWikiPage(slugOrId) {
    if (!slugOrId) return null;
    return await memoryGet('SELECT * FROM guide_pages WHERE id = ? OR slug = ? LIMIT 1', [slugOrId, slugOrId]);
  }



  // Runs the normal role check (including the live Discord check) without
  // answering the request, for routes that show more to some people.
  function hasWikiRole(req, minRole) {
    return new Promise((resolve) => {
      const quiet = { status: () => quiet, clearCookie: () => quiet, json: () => { resolve(false); return quiet; } };
      Promise.resolve(requireWikiRole(minRole)(req, quiet, () => resolve(true))).catch(() => resolve(false));
    });
  }

  async function wikiReader(req) {
    const user = readSessionUser(req);
    if (!user) return { userId: null, isModerator: false };
    return { userId: user.userId, isModerator: await hasWikiRole(req, 'moderator') };
  }

  const canReadWikiPage = (page, reader) => page.status === 'published' || reader.isModerator
    || Boolean(reader.userId && page.created_by === reader.userId);

  // Adds the rule above to a query on guide_pages.
  function wikiVisibility(reader) {
    if (reader.isModerator) return { sql: '1=1', params: [] };
    if (reader.userId) return { sql: "(status = 'published' OR created_by = ?)", params: [reader.userId] };
    return { sql: "status = 'published'", params: [] };
  }

  app.get('/api/wiki/categories', async (req, res) => {
    try {
      const rows = await memoryAll('SELECT * FROM wiki_categories ORDER BY sort_order, name');
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/categories', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { name, description, icon } = req.body;
      if (!name || !name.trim()) return res.status(400).json({error: 'Name is required'});
      const id = globalThis.crypto.randomUUID();
      await memoryRun('INSERT INTO wiki_categories (id, name, description, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, name.trim(), description || '', icon || '', req.user.userId, Date.now()]);
      res.json({ success: true, id });
    } catch(e) {
      if (e.message?.includes('UNIQUE')) return res.status(409).json({error: 'Category already exists'});
      res.status(500).json({error: 'Operation failed'});
    }
  });

  app.delete('/api/wiki/categories/:id', requireAuth, requireWikiRole('admin'), async (req, res) => {
    try {
      const changed = await memoryRun('DELETE FROM wiki_categories WHERE id = ?', [req.params.id]);
      if (changedNothing(changed)) return res.status(404).json({ error: 'Category not found.' });
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/categories/:id', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { name, description, icon, sort_order } = req.body;
      const changed = await memoryRun('UPDATE wiki_categories SET name = COALESCE(?, name), description = COALESCE(?, description), icon = COALESCE(?, icon), sort_order = COALESCE(?, sort_order) WHERE id = ?', [name || null, description !== undefined ? description : null, icon !== undefined ? icon : null, sort_order !== undefined ? sort_order : null, req.params.id]);
      if (changedNothing(changed)) return res.status(404).json({ error: 'Category not found.' });
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/categories/bulk/reorder', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { updates } = req.body;
      if (!Array.isArray(updates)) return res.status(400).json({ error: 'updates must be an array' });
      await memoryBatch(updates.map(item => ({ sql: 'UPDATE wiki_categories SET sort_order = ? WHERE id = ?', args: [item.sort_order, item.id] })));
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  function blocksToMarkdown(blocks) {
    if (!Array.isArray(blocks)) return '';
    return blocks.map(b => {
      if (!b) return '';
      const d = b.data || {};
      switch (b.type) {
        case 'heading': {
          const hashes = '#'.repeat(Math.max(1, Math.min(6, d.level || 2)));
          return `${hashes} ${d.text || ''}\n`;
        }
        case 'text':
        case 'paragraph':
          return `${d.content || d.text || ''}\n`;
        case 'callout':
          return `> ${d.content || d.text || ''}\n`;
        case 'image':
          return `![${d.caption || 'image'}](${d.url || ''})\n`;
        case 'list': {
          const items = Array.isArray(d.items) ? d.items : [];
          return items.map(it => `• ${it}`).join('\n') + '\n';
        }
        default:
          return `${d.content || d.text || ''}\n`;
      }
    }).join('\n').trim();
  }

  app.get('/api/wiki/pages', async (req, res) => {
    try {
      const { category, tag, status } = req.query;
      const reader = await wikiReader(req);

      let sql = 'SELECT id, slug, title, category, page_type, tags, game_version, summary, version, status, is_pinned, locked, needs_update, patch_version, last_verified_at, created_by_name, created_at, updated_at, content_blocks FROM guide_pages WHERE 1=1';
      const params = [];
      if (category) { sql += ' AND category = ?'; params.push(category); }
      if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }

      if (status) { sql += ' AND status = ?'; params.push(status); }
      const visible = wikiVisibility(reader);
      sql += ` AND ${visible.sql}`;
      params.push(...visible.params);

      sql += ' ORDER BY category, is_pinned DESC, sort_order, title';
      const rows = await memoryAll(sql, params);
      rows.forEach(r => {
        if ((!r.summary || r.summary.trim() === '') && r.content_blocks) {
          try {
            const parsed = typeof r.content_blocks === 'string' ? JSON.parse(r.content_blocks) : r.content_blocks;
            if (Array.isArray(parsed)) {
              const firstText = parsed.find(b => b.type === 'text' || b.type === 'paragraph');
              if (firstText?.data?.content) {
                r.summary = firstText.data.content.slice(0, 160).trim() + '...';
              }
            }
          } catch {}
        }
        delete r.content_blocks;
      });
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/pages/:slug', async (req, res) => {
    try {
      const reader = await wikiReader(req);

      const page = await resolveWikiPage(req.params.slug);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (!canReadWikiPage(page, reader)) return res.status(403).json({error: 'This page is a draft and pending approval.'});


      if (page.content_blocks && typeof page.content_blocks === 'string') {
        try { page.content_blocks = JSON.parse(page.content_blocks); } catch {}
      }
      if ((!page.content || page.content.trim() === '') && Array.isArray(page.content_blocks)) {
        page.content = blocksToMarkdown(page.content_blocks);
      }


      page.contributor_count = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors WHERE page_id = ?', [page.id]))?.count || 0;


      page.revision_count = (await memoryGet('SELECT COUNT(*) as count FROM guide_versions WHERE guide_id = ?', [page.id]))?.count || 0;

      res.json(page);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages', requireAuth, requireWikiRole('contributor'), express.json(), async (req, res) => {
    try {
      const { title, category, tags, game_version, summary, page_type, content_blocks, content, status } = req.body;
      if (!title || !title.trim()) return res.status(400).json({error: 'Title is required'});

      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'page-' + Date.now();
      const id = globalThis.crypto.randomUUID();
      const now = Date.now();


      const existing = await memoryGet('SELECT id, title FROM guide_pages WHERE slug = ?', [slug]);
      if (existing) return res.status(409).json({error: 'A page with this title already exists', slug, existingTitle: existing.title});

      const blocksJson = content_blocks ? JSON.stringify(content_blocks) : null;
      const normalizedTags = Array.isArray(tags) ? tags.join(', ') : (tags || '');

      // Everyone else's page starts as a draft, whatever status they ask for.
      const canPublishDirectly = await hasWikiRole(req, 'moderator');
      const initialStatus = canPublishDirectly && status !== 'draft' ? 'published' : 'draft';

      const maxSortRow = await memoryGet('SELECT MAX(sort_order) as maxSort FROM guide_pages WHERE category = ?', [category || 'General']);
      const newSortOrder = (maxSortRow?.maxSort || 0) + 10;

      const createStatements = [
        { sql: `
          INSERT INTO guide_pages (id, slug, title, category, content, content_blocks, page_type, tags, game_version, summary, version, sort_order, status, created_by, created_by_name, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
        `, args: [id, slug, title.trim(), category || 'General', content || '', blocksJson, page_type || 'standard', normalizedTags, game_version || '', summary || '', newSortOrder, initialStatus, req.user.userId, req.user.username, now, now] },

        { sql: `
          INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, reason, created_at)
          VALUES (?, ?, 1, ?, ?, ?, ?, 'Page created', ?)
        `, args: [globalThis.crypto.randomUUID(), id, content || '', blocksJson, req.user.username, req.user.userId, now] },

        { sql: `
          INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
          VALUES (?, ?, 1, 0, 0, ?)
          ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, last_edit_time = ?
        `, args: [req.user.userId, id, now, now] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(createStatements);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }


      invalidateTursoCache('guide_pages');
      invalidateTursoCache('wiki_categories');


      indexSingleWikiPage(id).catch(err => console.warn('[Wiki Sync] Error indexing new page:', err.message));

      res.json({ success: true, id, slug, status: initialStatus });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/pages/:id', requireAuth, requireWikiRole('trusted_editor'), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (!canReadWikiPage(page, await wikiReader(req))) return res.status(403).json({ error: 'This page is a draft of another author.' });
      if (page.locked) return res.status(403).json({error: 'Page is locked'});

      const { title, category, tags, game_version, summary, content, content_blocks, patch_version, reason, expected_version } = req.body;
      const normalizedTags = tags !== undefined
        ? (Array.isArray(tags) ? tags.join(', ') : (tags !== null ? String(tags) : null))
        : null;



      if (expected_version !== undefined && expected_version !== null && Number(expected_version) !== page.version) {
        return res.status(409).json({ error: 'Page was modified by someone else. Reload and reapply your changes.', current_version: page.version });
      }
      const now = Date.now();
      const newVersion = page.version + 1;
      const blocksJson = content_blocks ? JSON.stringify(content_blocks) : null;
      const finalContent = content !== undefined && content !== null ? content : page.content;

      const updateStatements = [
        { sql: `
          UPDATE guide_pages SET title = COALESCE(?, title), category = COALESCE(?, category), tags = COALESCE(?, tags), game_version = COALESCE(?, game_version), summary = COALESCE(?, summary), content = COALESCE(?, content), content_blocks = COALESCE(?, content_blocks), patch_version = COALESCE(?, patch_version), version = ?, updated_at = ? WHERE id = ? AND version = ?
        `, args: [title || null, category || null, normalizedTags, game_version !== undefined ? game_version : null,
          summary !== undefined ? summary : null, content !== undefined ? content : null, blocksJson,
          patch_version !== undefined ? patch_version : null, newVersion, now, page.id, page.version], mustChange: true },
        { sql: `
          INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, reason, game_version, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, args: [globalThis.crypto.randomUUID(), page.id, newVersion, finalContent, blocksJson || page.content_blocks || null, req.user.username, req.user.userId, reason || 'Direct edit', game_version || '', now] },
        { sql: `
          INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
          VALUES (?, ?, 1, 0, 1, ?)
          ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, total_edits = total_edits + 1, last_edit_time = ?
        `, args: [req.user.userId, page.id, now, now] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(updateStatements);
          break;
        } catch (dbErr) {
          if (dbErr.code === 'NOTHING_CHANGED') {
            return res.status(409).json({ error: 'Page was modified by someone else. Reload and reapply your changes.' });
          }
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      invalidateTursoCache('guide_pages');

      indexSingleWikiPage(page.id).catch(err => console.warn('[Wiki Sync] Error updating page index:', err.message));

      res.json({ success: true, version: newVersion });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.post('/api/wiki/pages/:id/edit-request', requireAuth, express.json(), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (!canReadWikiPage(page, await wikiReader(req))) return res.status(403).json({ error: 'This page is a draft of another author.' });
      if (page.locked) return res.status(403).json({error: 'Page is locked'});

      // W1: version-conflict guard for member submissions. Clients may send
      // base_version (expected_version accepted as an alias); when present it
      // must match the live page version, otherwise the submit is stale.
      const statedBaseRaw = req.body.base_version !== undefined && req.body.base_version !== null
        ? req.body.base_version
        : (req.body.expected_version !== undefined && req.body.expected_version !== null ? req.body.expected_version : null);
      const statedBase = statedBaseRaw !== null ? Number(statedBaseRaw) : null;
      if (statedBase !== null && statedBase !== page.version) {
        return res.status(409).json({ error: 'This page changed since you started editing. Your draft is safe - review the latest version, then submit again.', current_version: page.version, base_version: statedBase });
      }
      const storedBaseVersion = statedBase !== null ? statedBase : page.version;

      const lastEdit = await memoryGet('SELECT MAX(created_at) as last FROM guide_changes WHERE user_id = ?', [req.user.userId]);
      if (lastEdit?.last && (Date.now() - lastEdit.last) < 30000) {
        return res.status(429).json({error: 'Please wait 30 seconds between edit requests.'});
      }

      const changeId = globalThis.crypto.randomUUID();
      const blocksJson = req.body.new_content_blocks ? JSON.stringify(req.body.new_content_blocks) : null;
      const normalizedNewTags = req.body.new_tags !== undefined
        ? (Array.isArray(req.body.new_tags) ? req.body.new_tags.join(', ') : (req.body.new_tags !== null ? String(req.body.new_tags) : null))
        : null;

      await memoryRun(`
        INSERT INTO guide_changes (id, guide_id, user_id, username, old_content, new_content, new_content_blocks, new_title, new_category, new_tags, new_game_version, new_summary, change_reason, status, base_version, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
      `, [changeId, page.id, req.user.userId, req.user.username, page.content, req.body.new_content || '', blocksJson, req.body.new_title || null, req.body.new_category || null, normalizedNewTags, req.body.new_game_version !== undefined ? req.body.new_game_version : null, req.body.new_summary !== undefined ? req.body.new_summary : null, req.body.reason || '', storedBaseVersion, Date.now()]);

      res.json({ success: true, message: 'Edit request submitted for review', change_id: changeId, base_version: storedBaseVersion });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/changes', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const rows = await memoryAll(`
        SELECT c.*, p.title as guide_title, p.slug as guide_slug, p.content_blocks as old_content_blocks
        FROM guide_changes c
        JOIN guide_pages p ON c.guide_id = p.id
        WHERE c.status = 'PENDING'
        ORDER BY c.created_at DESC
      `);
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/changes/:id/approve', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const change = await memoryGet('SELECT * FROM guide_changes WHERE id = ?', [req.params.id]);
      if (!change) return res.status(404).json({error: 'Not found'});
      if (change.status !== 'PENDING') return res.status(409).json({ error: `This change was already ${String(change.status).toLowerCase()}.` });

      const page = await memoryGet('SELECT * FROM guide_pages WHERE id = ?', [change.guide_id]);
      if (!page) return res.status(404).json({error: 'Not found'});

      // W1: re-check the submitted base against the live version before any
      // write. A stale change stays PENDING; a null base_version (legacy rows
      // submitted before this column existed) keeps the old approve path.
      if (change.base_version !== null && change.base_version !== undefined && Number(change.base_version) !== page.version) {
        return res.status(409).json({ error: 'This page changed since the edit was submitted. The change stays pending - ask the submitter to re-check against the latest version.', current_version: page.version, base_version: Number(change.base_version), change_id: change.id });
      }

      const newVersion = page.version + 1;
      const now = Date.now();

      const blocksJson = change.new_content_blocks || null;
      const newContent = change.new_content || page.content;

      // All or nothing, and only once: a second approval or an edit saved in
      // the meantime makes the first two statements change no row.
      try {
        await memoryBatch([
          {
            sql: "UPDATE guide_changes SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'PENDING'",
            args: [req.user.username, now, change.id],
            mustChange: true
          },
          {
            sql: `UPDATE guide_pages SET
              title = COALESCE(?, title), category = COALESCE(?, category), tags = COALESCE(?, tags),
              game_version = COALESCE(?, game_version), summary = COALESCE(?, summary),
              content = ?, content_blocks = COALESCE(?, content_blocks), version = ?, updated_at = ?
              WHERE id = ? AND version = ?`,
            args: [change.new_title || null, change.new_category || null, change.new_tags || null,
              change.new_game_version || null, change.new_summary || null,
              newContent, blocksJson, newVersion, now, page.id, page.version],
            mustChange: true
          },
          {
            sql: `INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, approved_by, reason, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [globalThis.crypto.randomUUID(), page.id, newVersion, newContent, blocksJson || page.content_blocks || null,
              change.username, change.user_id, req.user.username, change.change_reason, now]
          },
          {
            sql: `INSERT INTO guide_contributors (user_id, page_id, approved_changes, rejected_changes, total_edits, last_edit_time)
              VALUES (?, ?, 1, 0, 1, ?)
              ON CONFLICT(user_id, page_id) DO UPDATE SET approved_changes = approved_changes + 1, total_edits = total_edits + 1, last_edit_time = ?`,
            args: [change.user_id, page.id, now, now]
          }
        ]);
      } catch (dbErr) {
        if (dbErr.code !== 'NOTHING_CHANGED') throw dbErr;
        return res.status(409).json({ error: 'This change or its page was updated by someone else. Reload and check again.' });
      }
      invalidateTursoCache('guide_pages');


      indexSingleWikiPage(page.id).catch(err => console.warn('[Wiki Sync] Error indexing approved change:', err.message));

      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/changes/:id/reject', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const now = Date.now();
      const result = await memoryRun("UPDATE guide_changes SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, moderator_notes = ? WHERE id = ? AND status = 'PENDING'", [req.user.username, now, req.body?.notes || '', req.params.id]);
      if (result.rowsAffected === 0) return res.status(409).json({ error: 'This change was not found or was already reviewed.' });
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/pages/:id/versions', async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page || !canReadWikiPage(page, await wikiReader(req))) return res.status(404).json({error: 'Not found'});
      const guideId = page.id;
      const versions = await memoryAll(`
        SELECT id, version, changed_by, approved_by, reason, game_version, created_at
        FROM guide_versions WHERE guide_id = ? ORDER BY version DESC
      `, [guideId]);
      res.json(versions);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.get('/api/wiki/versions/:id', async (req, res) => {
    try {
      const version = await memoryGet('SELECT * FROM guide_versions WHERE id = ?', [req.params.id]);
      const versionPage = version ? await resolveWikiPage(version.guide_id) : null;
      if (!versionPage || !canReadWikiPage(versionPage, await wikiReader(req))) return res.status(404).json({error: 'Not found'});
      if (version.snapshot_blocks && typeof version.snapshot_blocks === 'string') {
        try { version.snapshot_blocks = JSON.parse(version.snapshot_blocks); } catch {}
      }
      res.json(version);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/rollback', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const { target_version } = req.body;
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});

      const target = await memoryGet('SELECT * FROM guide_versions WHERE guide_id = ? AND version = ?', [page.id, target_version]);
      if (!target) return res.status(404).json({error: 'Version not found'});

      const newVersion = page.version + 1;
      const now = Date.now();
      // Older versions stored the blocks encoded twice. Written back like that, the page would not open.
      let blocksJson = target.snapshot_blocks || null;
      try {
        const once = blocksJson ? JSON.parse(blocksJson) : null;
        if (typeof once === 'string') blocksJson = once;
      } catch {}

      try {
        await memoryBatch([
          {
            sql: 'UPDATE guide_pages SET content = ?, content_blocks = COALESCE(?, content_blocks), version = ?, updated_at = ? WHERE id = ? AND version = ?',
            args: [target.snapshot, blocksJson, newVersion, now, page.id, page.version],
            mustChange: true
          },
          {
            sql: `INSERT INTO guide_versions (id, guide_id, version, snapshot, snapshot_blocks, changed_by, changed_by_id, approved_by, reason, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [globalThis.crypto.randomUUID(), page.id, newVersion, target.snapshot, blocksJson, req.user.username, req.user.userId, req.user.username, `Rollback to v${target_version}`, now]
          }
        ]);
      } catch (dbErr) {
        if (dbErr.code !== 'NOTHING_CHANGED') throw dbErr;
        return res.status(409).json({ error: 'Page was modified by someone else. Reload and try again.' });
      }
      invalidateTursoCache('guide_pages');

      indexSingleWikiPage(page.id).catch(err => console.warn('[Wiki Sync] Error updating rollback index:', err.message));

      res.json({ success: true, version: newVersion });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/pages/:id/comments', async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (page && !canReadWikiPage(page, await wikiReader(req))) return res.status(404).json({error: 'Not found'});
      const pageId = page ? page.id : req.params.id;
      const after = parseInt(req.query.after || req.query.since || '0', 10) || 0;
      const comments = after > 0
        ? await memoryAll(`
            SELECT id, user_id, username, content, parent_id, type, created_at
            FROM wiki_comments WHERE page_id = ? AND created_at > ? ORDER BY created_at ASC
          `, [pageId, after])
        : await memoryAll(`
            SELECT id, user_id, username, content, parent_id, type, created_at
            FROM wiki_comments WHERE page_id = ? ORDER BY created_at ASC
          `, [pageId]);

      const lastTs = comments.length > 0 ? comments[comments.length - 1].created_at : 0;
      const etag = `W/"wiki-comments-${pageId}-${comments.length}-${lastTs}"`;
      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', page?.status === 'published' ? 'public, max-age=5, must-revalidate' : 'private, no-store');
      res.json(comments);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/comments', requireAuth, express.json(), async (req, res) => {
    try {
      const { content, parent_id, type } = req.body;
      if (!content || !content.trim()) return res.status(400).json({error: 'Comment cannot be empty'});
      const page = await resolveWikiPage(req.params.id);
      if (!page || !canReadWikiPage(page, await wikiReader(req))) return res.status(404).json({error: 'Not found'});
      const pageId = page.id;


      const recent = await memoryGet('SELECT COUNT(*) as count FROM wiki_comments WHERE user_id = ? AND created_at > ?', [req.user.userId, Date.now() - 10000]);
      if (recent?.count >= 5) return res.status(429).json({error: 'Too many comments. Please slow down.'});

      const id = globalThis.crypto.randomUUID();
      await memoryRun('INSERT INTO wiki_comments (id, page_id, user_id, username, content, parent_id, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, pageId, req.user.userId, req.user.username, content.trim(), parent_id || null, type || 'comment', Date.now()]);
      res.json({ success: true, id });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.delete('/api/wiki/comments/:id', requireAuth, async (req, res) => {
    try {
      const comment = await memoryGet('SELECT * FROM wiki_comments WHERE id = ?', [req.params.id]);
      if (!comment) return res.status(404).json({error: 'Not found'});
      if (comment.user_id !== req.user.userId && !(await hasWikiRole(req, 'moderator'))) {
        return res.status(403).json({error: 'Not authorized'});
      }
      await memoryRun('DELETE FROM wiki_comments WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/pages/:id/reactions', optionalAuth, async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      const pageId = page ? page.id : req.params.id;
      const counts = await memoryAll(`
        SELECT reaction, COUNT(*) as count FROM wiki_page_reactions
        WHERE page_id = ? GROUP BY reaction
      `, [pageId]);
      let userReactions = [];
      if (req.user) {
        userReactions = (await memoryAll('SELECT reaction FROM wiki_page_reactions WHERE page_id = ? AND user_id = ?', [pageId, req.user.userId])).map(r => r.reaction);
      }
      res.json({ counts, userReactions });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/reactions', requireAuth, express.json(), async (req, res) => {
    try {
      const { reaction } = req.body;
      const allowed = ['like', 'dislike', 'heart'];
      if (!allowed.includes(reaction)) return res.status(400).json({error: 'Invalid reaction'});
      const page = await resolveWikiPage(req.params.id);
      const pageId = page ? page.id : req.params.id;
      const existing = await memoryGet('SELECT id FROM wiki_page_reactions WHERE page_id = ? AND user_id = ? AND reaction = ?', [pageId, req.user.userId, reaction]);
      if (existing) {
        await memoryRun('DELETE FROM wiki_page_reactions WHERE id = ?', [existing.id]);
        res.json({ success: true, action: 'removed' });
      } else {
        const id = globalThis.crypto.randomUUID();
        await memoryRun('INSERT INTO wiki_page_reactions (id, page_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?, ?)', [id, pageId, req.user.userId, reaction, Date.now()]);
        res.json({ success: true, action: 'added' });
      }
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.post('/api/wiki/pages/:id/lock', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      const pageId = page.id;
      await memoryRun('UPDATE guide_pages SET locked = ? WHERE id = ?', [req.body.locked ? 1 : 0, pageId]);
      if (req.body.locked) {
        await memoryRun('INSERT OR REPLACE INTO wiki_page_locks (page_id, locked_by, locked_at, reason) VALUES (?, ?, ?, ?)', [pageId, req.user.userId, Date.now(), req.body.reason || '']);
      } else {
        await memoryRun('DELETE FROM wiki_page_locks WHERE page_id = ?', [pageId]);
      }
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });


  const wikiApprovalRequests = new LRUCache({ max: 500, ttl: 60 * 60 * 1000 });
  app.post('/api/wiki/pages/:id/request-approval', requireAuth, express.json(), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Page not found'});
      if (page.status !== 'draft') return res.status(400).json({error: 'Page is not a draft'});


      const pageAuthor = page.created_by || page.author_id;
      if (!pageAuthor || pageAuthor !== req.user.userId) return res.status(403).json({error: 'Only the author can request approval'});

      const lastRequest = wikiApprovalRequests.get(page.id) || 0;
      if (Date.now() - lastRequest < 60 * 60 * 1000) {
        return res.status(429).json({ error: 'Approval was already requested. You can ask again in an hour.' });
      }
      wikiApprovalRequests.set(page.id, Date.now());

      if (clientInstance && !clientInstance.isDummy) {
        const ownerId = OWNER_ID;
        const ownerUser = await clientInstance.users.fetch(ownerId).catch(() => null);
        if (ownerUser) {
          const baseUrl = getCachedPrimaryUrl().replace(/\/+$/, '');
          const wikiUrl = baseUrl ? `${baseUrl}/wiki/?page=${encodeURIComponent(page.slug)}` : 'the dashboard wiki';
          const dmText = (v) => String(v ?? '').replace(/[`*_~|>\\]/g, '').replace(/[\r\n]+/g, ' ').slice(0, 120);
          await ownerUser.send({
            content: `📝 **Wiki Approval Requested**\n\n` +
              `**Page:** ${dmText(page.title)}\n` +
              `**Author:** <@${req.user.userId}> (${dmText(req.user.username || 'Unknown')})\n` +
              `**Category:** ${dmText(page.category || 'General')}\n\n` +
              `➡️ Review: ${wikiUrl}`,
            allowedMentions: { parse: [] }
          }).catch(() => {});
        }
      }

      res.json({ success: true, message: 'Approval request sent to admin' });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/status', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const { status } = req.body;
      if (status !== 'published' && status !== 'draft') {
        return res.status(400).json({error: 'Invalid status'});
      }
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      const pageId = page.id;
      await memoryRun('UPDATE guide_pages SET status = ? WHERE id = ?', [status, pageId]);
      invalidateTursoCache('guide_pages');


      indexSingleWikiPage(pageId).catch(err => console.warn('[Wiki Sync] Error updating status index:', err.message));

      res.json({ success: true, status });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/pin', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      const pageId = page.id;
      await memoryRun('UPDATE guide_pages SET is_pinned = ? WHERE id = ?', [req.body.pinned ? 1 : 0, pageId]);
      invalidateTursoCache('guide_pages');
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/verify', requireAuth, requireWikiRole('trusted_editor'), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      const pageId = page.id;
      await memoryRun('UPDATE guide_pages SET last_verified_at = ?, last_verified_by = ?, needs_update = 0 WHERE id = ?', [Date.now(), req.user.username, pageId]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.post('/api/wiki/pages/:id/needs-update', requireAuth, requireWikiRole('contributor'), express.json(), async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Not found'});
      if (!canReadWikiPage(page, await wikiReader(req))) return res.status(403).json({ error: 'This page is a draft of another author.' });
      const pageId = page.id;
      await memoryRun('UPDATE guide_pages SET needs_update = ? WHERE id = ?', [req.body.needs_update ? 1 : 0, pageId]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/pages/bulk/reorder', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { updates } = req.body;
      if (!Array.isArray(updates)) return res.status(400).json({ error: 'updates must be an array' });
      await memoryBatch(updates.map(item => item.category !== undefined
        ? { sql: 'UPDATE guide_pages SET sort_order = ?, category = ? WHERE id = ?', args: [item.sort_order, item.category, item.id] }
        : { sql: 'UPDATE guide_pages SET sort_order = ? WHERE id = ?', args: [item.sort_order, item.id] }
      ));
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.delete('/api/wiki/pages/:id', requireAuth, async (req, res) => {
    try {
      const page = await resolveWikiPage(req.params.id);
      if (!page) return res.status(404).json({error: 'Page not found'});

      const isAdmin = await hasWikiRole(req, 'admin');



      const pageAuthor = page.created_by || page.author_id;
      if (!isAdmin && (!pageAuthor || pageAuthor !== req.user.userId)) {
         return res.status(403).json({error: 'Forbidden. You can only delete your own pages.'});
      }

      const deleteStatements = [
        { sql: 'DELETE FROM wiki_comments WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_page_reactions WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_knowledge_proposals WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM guide_versions WHERE guide_id = ?', args: [page.id] },
        { sql: 'DELETE FROM guide_contributors WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM guide_changes WHERE guide_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_page_locks WHERE page_id = ?', args: [page.id] },
        { sql: 'DELETE FROM wiki_page_relations WHERE from_page_id = ? OR to_page_id = ?', args: [page.id, page.id] },
        { sql: 'DELETE FROM guide_pages WHERE id = ?', args: [page.id] }
      ];

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryBatch(deleteStatements);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      invalidateTursoCache('guide_pages');

      unindexWikiPage(page.id).catch(err => console.warn('[Wiki Sync] Error unindexing deleted page:', err.message));

      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/admin/stats', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const totalPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages'))?.count || 0;
      const pendingEdits = (await memoryGet("SELECT COUNT(*) as count FROM guide_changes WHERE status = 'PENDING'"))?.count || 0;
      const outdatedPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages WHERE needs_update = 1'))?.count || 0;
      const activeContributors = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors WHERE last_edit_time > ?', [Date.now() - 30 * 24 * 60 * 60 * 1000]))?.count || 0;
      const totalContributors = (await memoryGet('SELECT COUNT(DISTINCT user_id) as count FROM guide_contributors'))?.count || 0;
      const totalEdits = (await memoryGet('SELECT COUNT(*) as count FROM guide_versions'))?.count || 0;
      const lockedPages = (await memoryGet('SELECT COUNT(*) as count FROM guide_pages WHERE locked = 1'))?.count || 0;
      const categories = (await memoryGet('SELECT COUNT(*) as count FROM wiki_categories'))?.count || 0;

      res.json({
        totalPages, pendingEdits, outdatedPages, activeContributors, totalContributors,
        totalEdits, lockedPages, categories,
        recentChanges: await memoryAll(`
          SELECT c.*, p.title as guide_title, p.slug as guide_slug
          FROM guide_changes c JOIN guide_pages p ON c.guide_id = p.id
          ORDER BY c.created_at DESC LIMIT 20
        `),
        pageBreakdown: await memoryAll('SELECT category, COUNT(*) as count FROM guide_pages GROUP BY category ORDER BY count DESC'),
      });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/ai/stats', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const totalEntities = (await memoryGet('SELECT COUNT(*) as count FROM wiki_knowledge_entities'))?.count || 0;
      const totalObservations = (await memoryGet("SELECT COUNT(*) as count FROM wiki_knowledge_observations WHERE status = 'accumulating'"))?.count || 0;
      const pendingProposals = (await memoryGet("SELECT COUNT(*) as count FROM wiki_knowledge_proposals WHERE status = 'PENDING'"))?.count || 0;
      const approvedProposals = (await memoryGet("SELECT COUNT(*) as count FROM wiki_knowledge_proposals WHERE status = 'APPROVED'"))?.count || 0;

      res.json({
        success: true,
        totalEntities,
        totalObservations,
        pendingProposals,
        approvedProposals
      });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch AI knowledge stats' });
    }
  });

  app.get('/api/wiki/ai/proposals', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const status = req.query.status || 'PENDING';
      const proposals = await memoryAll(`
        SELECT p.*, g.title as guide_title, g.slug as guide_slug
        FROM wiki_knowledge_proposals p
        LEFT JOIN guide_pages g ON p.page_id = g.id
        WHERE p.status = ?
        ORDER BY p.created_at DESC
        LIMIT 50
      `, [status]);

      res.json({ success: true, proposals });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch AI knowledge proposals' });
    }
  });

  app.post('/api/wiki/ai/proposals/:id/approve', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const result = await approveProposal(req.params.id, {
        userId: req.user.userId,
        username: req.user.username
      });
      bumpAppCacheVersion();
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message || 'Approval failed' });
    }
  });

  app.post('/api/wiki/ai/proposals/:id/reject', requireAuth, requireWikiRole('moderator'), express.json(), async (req, res) => {
    try {
      const result = await rejectProposal(req.params.id, {
        userId: req.user.userId,
        username: req.user.username
      }, req.body?.notes || '');
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message || 'Rejection failed' });
    }
  });

  app.post('/api/wiki/ai/reindex', requireAuth, requireWikiRole('moderator'), async (req, res) => {
    try {
      const result = await reindexWikiKnowledge();
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message || 'Reindexing failed' });
    }
  });



  app.get('/api/wiki/users/role', requireAuth, async (req, res) => {
    try {
      const customRole = await memoryGet('SELECT wiki_role FROM wiki_user_roles WHERE user_id = ? ORDER BY granted_at DESC LIMIT 1', [req.user.userId]);
      const isOwner = req.user.role === 'owner';
      // Effective role, matching requireWikiRole: bot owner is admin, every
      // other user (including server admins) gets their row or contributor.
      const effectiveRole = isOwner ? 'admin' : (customRole?.wiki_role || 'contributor');
      res.json({
        role: effectiveRole,
        isOwner,
        isBotOwner: isOwner
      });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });

  app.put('/api/wiki/users/:userId/role', requireAuth, requireWikiRole('admin'), express.json(), async (req, res) => {
    try {
      const { wiki_role } = req.body;
      if (!WIKI_ROLES.includes(wiki_role)) return res.status(400).json({error: 'Invalid role'});




      await memoryBatch([
        { sql: 'DELETE FROM wiki_user_roles WHERE user_id = ?', args: [req.params.userId] },
        { sql: 'INSERT INTO wiki_user_roles (user_id, wiki_role, granted_by, granted_at) VALUES (?, ?, ?, ?)', args: [req.params.userId, wiki_role, req.user.userId, Date.now()] }
      ]);
      res.json({ success: true });
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  app.get('/api/wiki/search', async (req, res) => {
    try {
      const { q, category, tag, page_type, patch, contributor, pve, beginner } = req.query;
      const visible = wikiVisibility(await wikiReader(req));
      let sql = `SELECT id, slug, title, category, page_type, tags, game_version, summary, version, status, locked, needs_update, patch_version, created_by_name, created_at, updated_at FROM guide_pages WHERE ${visible.sql}`;
      const params = [...visible.params];

      if (q) { sql += ' AND (title LIKE ? OR summary LIKE ? OR tags LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      if (category) { sql += ' AND category = ?'; params.push(category); }
      if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }
      if (page_type) { sql += ' AND page_type = ?'; params.push(page_type); }
      if (patch) { sql += ' AND patch_version = ?'; params.push(patch); }
      if (contributor) { sql += ' AND created_by_name LIKE ?'; params.push(`%${contributor}%`); }
      if (pve === '1') { sql += ' AND (tags LIKE ? OR category = ?)'; params.push('%PvE%', 'PvE'); }
      if (beginner === '1') { sql += ' AND tags LIKE ?'; params.push('%Beginner%'); }

      sql += ' ORDER BY updated_at DESC LIMIT 50';
      const rows = await memoryAll(sql, params);
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });



  const MEDIA_DIR = path.join(__dirname, 'public', 'uploads');
  if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });













  try {
    const referenced = new Set();
    for (const r of memoryDb.prepare('SELECT url FROM wiki_media').all()) if (r.url) referenced.add(path.basename(r.url));
    for (const r of memoryDb.prepare('SELECT image_url FROM custom_stickers').all()) if (r.image_url) referenced.add(path.basename(r.image_url));
    // Only files left over from an earlier day: a new one may be an upload that
    // is still being saved, here or by another process that shares the folder.
    const oldest = Date.now() - 24 * 60 * 60 * 1000;
    for (const f of process.env.NODE_ENV === 'test' ? [] : fs.readdirSync(MEDIA_DIR)) {
      const file = path.join(MEDIA_DIR, f);
      if (!referenced.has(f)) {
        try {
          if (fs.statSync(file).mtimeMs > oldest) continue;
          fs.unlinkSync(file);
          console.log('[Media] Removed orphan upload file:', f);
        } catch {  }
      }
    }
  } catch (e) { console.error('[Media] Orphan sweep failed:', e.message); }






  const EMBED_ENABLED = process.env.MOONSTOMPER_MEDIA_EMBED !== 'false';


  const _embedMb = parseFloat(process.env.MOONSTOMPER_MEDIA_EMBED_MB || '3') || 0;
  const EMBED_LIMIT_BYTES = Math.min(_embedMb * 1024 * 1024, 10 * 1024 * 1024);
  if (_embedMb > 10) {
    console.warn(`[Media] MOONSTOMPER_MEDIA_EMBED_MB=${_embedMb} exceeds the 10 MB safety ceiling; clamping to 10 MB.`);
  }
  const shouldEmbedMedia = (size) => EMBED_ENABLED && EMBED_LIMIT_BYTES > 0 && size > 0 && size <= EMBED_LIMIT_BYTES;






  const CHUNK_BYTES = 2 * 1024 * 1024;



  const CHUNK_MAX_BYTES = 15 * 1024 * 1024;

  const mediaChunksTableCreated = new Set();
  async function ensureMediaChunksTable() {
    if (mediaChunksTableCreated.has('media_chunks')) return;
    await memoryRun(MEDIA_CHUNKS_SCHEMA_SQL);
    mediaChunksTableCreated.add('media_chunks');
  }

  async function withRetryableWrite(fn) {
    let retries = 3;
    while (true) {
      try {
        return await fn();
      } catch (dbErr) {
        const isLock = dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied');
        if (isLock && retries > 1) {
          retries--;
          await new Promise(r => setTimeout(r, 1000));
        } else {
          throw dbErr;
        }
      }
    }
  }







  async function persistFileBytes({ id, buffer, size, diskPath }) {
    if (shouldEmbedMedia(size) && buffer) return 'embedded';
    if (EMBED_ENABLED && buffer && size > 0 && size <= CHUNK_MAX_BYTES) {
      await ensureMediaChunksTable();
      const statements = [];
      for (let i = 0, offset = 0; offset < buffer.length; i++, offset += CHUNK_BYTES) {
        statements.push({
          sql: 'INSERT INTO media_chunks (media_id, chunk_index, chunk_data) VALUES (?, ?, ?)',
          args: [id, i, buffer.subarray(offset, Math.min(offset + CHUNK_BYTES, buffer.length)).toString('base64')]
        });
      }
      await withRetryableWrite(() => memoryBatch(statements));
      return 'chunked';
    }
    if (buffer && diskPath && !fs.existsSync(diskPath)) fs.writeFileSync(diskPath, buffer);
    return 'disk';
  }


  async function loadFileBytes(record) {
    if (record.storage === 'embedded' && record.data) return Buffer.from(record.data, 'base64');
    if (record.storage === 'chunked') {
      const chunks = await memoryAll('SELECT chunk_data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index', [record.id], { cacheable: false });


      return Buffer.concat(chunks.map(c => Buffer.from(c.chunk_data, 'base64')));
    }
    return null;
  }


  const _schemaCheckedTables = new Set();
  async function ensureTableColumns(table, desired) {
    if (_schemaCheckedTables.has(table)) return;
    try {
      const cols = await memoryAll(`PRAGMA table_info(${table})`, [], { cacheable: false });
      const existing = new Set((cols || []).map(c => c.name));
      for (const [name, type] of Object.entries(desired)) {
        if (!existing.has(name)) {
          try {
            await memoryRun(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
          } catch (e) {
            if (/duplicate column name/i.test(String(e.message || e))) continue;
            console.error(`[Media] Schema migration failed for ${table}.${name}:`, e.message);
            throw e;
          }
        }
      }
      _schemaCheckedTables.add(table);
    } catch (e) {
      if (!String(e.message || e).includes('no such table')) {
        console.error(`[Media] Schema check failed for ${table}:`, e.message);
        throw e;
      }
    }
  }
  const ensureWikiMediaSchema = () => ensureTableColumns('wiki_media', WIKI_MEDIA_COLUMNS);

  const uploadStorage = multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, MEDIA_DIR);
    },
    filename: function (req, file, cb) {

      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      cb(null, randomFilename(ext));
    }
  });

  const uploadMiddleware = multer({
    storage: uploadStorage,


    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
      const ext = allowedExtension(file.originalname, ALLOWED_MEDIA_EXTS);
      if (!ext) return cb(new Error('File type not allowed: ' + (file.originalname || 'unknown')));
      cb(null, true);
    }
  }).single('file');


  const EMOJI_UPLOAD_MAX_BYTES = 8 * 1024 * 1024;
  const emojiUploadMiddleware = multer({
    storage: uploadStorage,
    limits: { fileSize: EMOJI_UPLOAD_MAX_BYTES },
    fileFilter: function (req, file, cb) {
      const ext = allowedExtension(file.originalname, ALLOWED_STICKER_EXTS);
      if (!ext) return cb(new Error('File type not allowed. Please upload a PNG, JPG, GIF, WebP or AVIF image.'));
      cb(null, true);
    }
  }).single('file');

  const wikiUploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => `wiki-upload:${req.user?.userId || getClientIp(req)}`,
    message: { error: 'Too many uploads. Please wait before uploading more media.' }
  });
  // Uploads are compressed in memory, so two run at a time. The others wait:
  // the editor sends the pictures of a gallery all at once.
  let wikiUploadsInFlight = 0;
  async function waitForUploadSlot(res) {
    for (let i = 0; i < 240 && wikiUploadsInFlight >= 2 && !res.destroyed; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (wikiUploadsInFlight >= 2 || res.destroyed) return false;
    wikiUploadsInFlight++;
    return true;
  }

  app.post('/api/wiki/media/upload', requireAuth, requireWikiRole('contributor'), wikiUploadLimiter, async (req, res) => {
    uploadMiddleware(req, res, async function (err) {
      if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Upload failed' });
      else if (err) return res.status(400).json({ error: 'Upload failed' });
      if (!(await waitForUploadSlot(res))) {
        if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
        if (!res.destroyed) res.status(429).json({ error: 'Uploads are busy right now. Please try again in a moment.' });
        return;
      }






      const persistMedia = async ({ id, filename, url, mimeType, buffer, size, diskPath }) => {
        await ensureWikiMediaSchema();
        const storage = await persistFileBytes({ id, buffer, size, diskPath });




        const servingUrl = storage === 'disk' ? url : `/api/wiki/media/${id}/file`;
        const meta = storage !== 'disk' ? await probeMediaMetadata(buffer, mimeType, filename) : {};
        let retries = 3;
        while (retries > 0) {
          try {
            await memoryRun(`
              INSERT INTO wiki_media (id, filename, url, mime_type, size_bytes, uploaded_by, alt_text, storage, data, width, height, duration_ms, created_at)
              VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
            `, [
              id, filename, servingUrl, mimeType, size, req.user?.userId || 'unknown',
              storage,
              storage === 'embedded' ? buffer.toString('base64') : null,
              meta.width ?? null, meta.height ?? null, meta.duration_ms ?? null,
              Date.now()
            ]);
            break;
          } catch (dbErr) {
            const isLock = dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied');
            if (isLock && retries > 1) {
              retries--;
              await new Promise(r => setTimeout(r, 1000));
            } else {
              if (storage === 'chunked') await memoryRun('DELETE FROM media_chunks WHERE media_id = ?', [id]).catch(() => null);
              if (storage === 'disk' && diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
              throw dbErr;
            }
          }
        }

        if (storage !== 'disk' && diskPath && fs.existsSync(diskPath)) fs.unlinkSync(diskPath);



        triggerAsyncTursoSync();
        return servingUrl;
      };







      try {
        const resolved = await resolveUploadedFile({
          file: req.file || null,
          body: req.body || {},
          allowedExts: ALLOWED_MEDIA_EXTS,
          maxBytes: 15 * 1024 * 1024,
          label: 'File',
          diskDir: MEDIA_DIR,
          autoCompress: true
        });

        const mediaCfg = getMediaConfig();
        if (mediaCfg.token) {
          try {
            const uploaded = await uploadMediaAsset({
              buffer: resolved.buffer,
              filename: resolved.originalName,
              mimeType: resolved.mimeType,
              uploadedBy: req.user?.userId || 'unknown',
              context: 'wiki'
            }, { memoryRun, memoryAll, memoryGet });
            if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            if (resolved.diskPath && fs.existsSync(resolved.diskPath)) fs.unlinkSync(resolved.diskPath);
            return res.json({
              success: true,
              url: uploaded.url,
              id: uploaded.id,
              filename: resolved.originalName,
              size: resolved.buffer.length
            });
          } catch (uploadErr) {
            console.error('❌ GitHub media upload error, falling back to local/turso:', uploadErr.message);
          }
        }

        const id = resolved.diskPath
          ? path.basename(resolved.diskPath, path.extname(resolved.diskPath))
          : crypto.randomBytes(8).toString('hex');
        const url = '/uploads/' + path.basename(resolved.diskPath || (id + resolved.ext));
        const finalUrl = await persistMedia({
          id, filename: resolved.originalName, url,
          mimeType: resolved.mimeType, buffer: resolved.buffer,
          size: resolved.buffer.length, diskPath: resolved.diskPath
        });
        res.json({ success: true, url: finalUrl, id, filename: resolved.originalName, size: resolved.buffer.length });
      } catch (e) {
        if (e instanceof UploadValidationError) return res.status(e.status).json({ error: e.message });
        if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        console.error('❌ Wiki media upload error:', e);
        res.status(500).json({ error: 'Operation failed' });
      } finally {
        wikiUploadsInFlight--;
      }
    });
  });

  app.get('/api/wiki/media', requireAuth, async (req, res) => {
    try {
      const search = req.query.search || '';
      const page = Math.max(0, parseInt(req.query.page) || 0);




      const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 20), 100);
      let sql = 'SELECT * FROM wiki_media';
      const params = [];
      if (search) { sql += ' WHERE filename LIKE ? OR alt_text LIKE ?'; params.push('%' + search + '%', '%' + search + '%'); }
      sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
      params.push(limit, page * limit);


      const rows = await memoryAll(sql, params, { cacheable: false });



      const items = rows.map(({ data, ...rest }) => {
        if (rest.storage && rest.storage !== 'disk') rest.url = `/api/wiki/media/${rest.id}/file`;
        return rest;
      });
      const total = (await memoryGet(
        `SELECT COUNT(*) as count FROM wiki_media${search ? ' WHERE filename LIKE ? OR alt_text LIKE ?' : ''}`,
        search ? params.slice(0, 2) : []
      )).count;
      res.json({ items, total, page, limit });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });




  app.get('/api/wiki/media/:id/file', optionalAuth, async (req, res) => {
    try {
      const media = await memoryGet('SELECT * FROM wiki_media WHERE id = ?', [req.params.id], { cacheable: false });
      if (!media) return res.status(404).json({ error: 'Not found' });
      if (media.storage === 'github' || media.storage === 'github_release') {
        return await streamMediaAsset(media.id, req, res, { memoryRun, memoryAll, memoryGet });
      }
      const cacheForever = () => res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (media.storage === 'embedded' || media.storage === 'chunked') {
        const bytes = await loadFileBytes(media);
        if (!bytes) return res.status(404).json({ error: 'File missing' });




        const headers = safeMediaHeaders({ storedMime: media.mime_type, filename: media.filename, buffer: bytes });
        for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
        cacheForever();
        return res.send(bytes);
      }
      const filePath = resolveSafePublicPath(media.url);
      if (filePath && fs.existsSync(filePath)) {
        cacheForever();
        const headers = safeMediaHeaders({ storedMime: media.mime_type, filename: media.filename || media.url });
        return res.sendFile(filePath, { headers });
      }
      res.status(404).json({ error: 'File missing' });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });


  app.get('/v1/media/:id', optionalAuth, async (req, res) => {
    try {
      await streamMediaAsset(req.params.id, req, res, { memoryRun, memoryAll, memoryGet });
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to stream media asset' });
    }
  });

  app.get('/api/media/:id', optionalAuth, async (req, res) => {
    try {
      await streamMediaAsset(req.params.id, req, res, { memoryRun, memoryAll, memoryGet });
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to stream media asset' });
    }
  });


  app.get('/api/wiki/sync', async (req, res) => {
    try {
      const since = parseInt(req.query.since || req.headers['if-modified-since'] || '0', 10) || 0;
      let sql = 'SELECT id, slug, title, category, page_type, tags, game_version, summary, version, status, is_pinned, locked, needs_update, patch_version, last_verified_at, created_by_name, created_at, updated_at FROM guide_pages';
      const visible = wikiVisibility(await wikiReader(req));
      const params = [...visible.params];
      sql += ` WHERE ${visible.sql}`;
      if (since > 0) {
        sql += ' AND updated_at > ?';
        params.push(since);
      }
      sql += ' ORDER BY updated_at ASC';
      const pages = await memoryAll(sql, params);
      // Deleted and hidden guides are not in "pages"; the app drops what is not listed here.
      const listed = await memoryAll(`SELECT slug FROM guide_pages WHERE ${visible.sql}`, visible.params);
      res.json({
        pages,
        slugs: listed.map((row) => row.slug),
        server_time: Date.now(),
        count: pages.length
      });
    } catch (e) {
      res.status(500).json({ error: 'Wiki sync failed' });
    }
  });

  app.delete('/api/wiki/media/:id', requireAuth, async (req, res) => {
    try {
      const media = await memoryGet('SELECT * FROM wiki_media WHERE id = ?', [req.params.id], { cacheable: false });
      if (!media) return res.status(404).json({ error: 'Not found' });




      const isUploader = String(media.uploaded_by || '') === String(req.user.userId);
      const isPrivileged = req.user.role === 'owner' || await hasWikiRole(req, 'admin');
      if (!isUploader && !isPrivileged) {
        return res.status(403).json({ error: 'Not allowed to delete this media' });
      }

      if (media.storage === 'github' || media.storage === 'github_release') {
        const removed = await deleteMediaAsset(req.params.id, { user: req.user, allowed: true }, { memoryRun, memoryAll, memoryGet });
        if (removed.notFound) await memoryRun('DELETE FROM wiki_media WHERE id = ?', [req.params.id]);
        return res.json({ success: true });
      }


      if (media.storage === 'chunked') {
        await memoryRun('DELETE FROM media_chunks WHERE media_id = ?', [req.params.id]);
      }
      if (media.storage === 'disk') {
        const filePath = resolveSafePublicPath(media.url);
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }

      let retries = 3;
      while (retries > 0) {
        try {
          await memoryRun('DELETE FROM wiki_media WHERE id = ?', [req.params.id]);
          break;
        } catch (dbErr) {
          if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
            retries--;
            if (retries === 0) throw dbErr;
            await new Promise(r => setTimeout(r, 1000));
          } else {
            throw dbErr;
          }
        }
      }

      res.json({ success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/relations/:pageId', async (req, res) => {
    try {
      const relations = await memoryAll(`
        SELECT r.*, p1.title as from_title, p2.title as to_title,
          p1.status as from_status, p1.created_by as from_author, p2.status as to_status, p2.created_by as to_author
        FROM wiki_page_relations r
        LEFT JOIN guide_pages p1 ON r.from_page_id = p1.id
        LEFT JOIN guide_pages p2 ON r.to_page_id = p2.id
        WHERE r.from_page_id = ? OR r.to_page_id = ?
      `, [req.params.pageId, req.params.pageId]);
      const reader = await wikiReader(req);
      res.json(relations
        .filter(r => canReadWikiPage({ status: r.from_status, created_by: r.from_author }, reader)
          && canReadWikiPage({ status: r.to_status, created_by: r.to_author }, reader))
        .map(({ from_status, from_author, to_status, to_author, ...relation }) => relation));
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.post('/api/wiki/relations', requireAuth, requireWikiRole('contributor'), async (req, res) => {
    try {
      const { from_page_id, to_page_id, relation_type, metadata } = req.body;
      if (!from_page_id || !to_page_id || !relation_type) {
        return res.status(400).json({ error: 'from_page_id, to_page_id, and relation_type required' });
      }
      const id = `rel_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      await memoryRun(`
        INSERT INTO wiki_page_relations (id, from_page_id, to_page_id, relation_type, metadata, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [id, from_page_id, to_page_id, relation_type, metadata || null, Date.now()]);
      res.json({ id, success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.delete('/api/wiki/relations/:id', requireAuth, requireWikiRole('trusted_editor'), async (req, res) => {
    try {
      const result = await memoryRun('DELETE FROM wiki_page_relations WHERE id = ?', [req.params.id]);
      if (result.rowsAffected === 0) return res.status(404).json({ error: 'Not found' });
      res.json({ success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/templates', async (req, res) => {
    try {
      const templates = await memoryAll('SELECT * FROM wiki_templates ORDER BY name');
      res.json(templates);
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.post('/api/wiki/templates', requireAuth, requireWikiRole('admin'), async (req, res) => {
    try {
      const { name, layout } = req.body;
      if (!name || !layout) return res.status(400).json({ error: 'name and layout required' });
      const id = `tpl_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      await memoryRun(`
        INSERT INTO wiki_templates (id, name, layout, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `, [id, name, layout, req.user.userId, Date.now()]);
      res.json({ id, success: true });
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });

  app.get('/api/wiki/templates/:name', async (req, res) => {
    try {
      const template = await memoryGet('SELECT * FROM wiki_templates WHERE name = ?', [req.params.name]);
      if (!template) return res.status(404).json({ error: 'Not found' });
      res.json(template);
    } catch(e) { res.status(500).json({ error: 'Operation failed' }); }
  });






  app.get('/api/wiki/guides', async (req, res) => {
    const visible = wikiVisibility(await wikiReader(req));
    const rows = await memoryAll(`
      SELECT id, slug, title, category, metadata, version, updated_at
      FROM guide_pages WHERE ${visible.sql} ORDER BY sort_order, title
    `, visible.params);
    res.json(rows);
  });

  app.get('/api/wiki/guides/:slug', async (req, res) => {
    const guide = await memoryGet('SELECT * FROM guide_pages WHERE slug = ?', [req.params.slug]);
    if (!guide || !canReadWikiPage(guide, await wikiReader(req))) return res.status(404).json({error: 'Not found'});
    res.json(guide);
  });


  app.get('/api/wiki/inner-ways', async (req, res) => {
    try {
      const rows = (await wwmInnerWayRows()).map(function(r) {
        return {
          ...r,
          category: !r.type ? 'discovered' : (r.type === 'Universal' ? 'universal' : 'path_specific')
        };
      });
      res.json(rows);
    } catch(e) { res.status(500).json({error: 'Operation failed'}); }
  });


  // SH3: retired mobile wiki app now lands on the responsive wiki,
  // preserving ?page= / ?slug= deep links.
  app.get('/wiki-mobile', (req, res) => {
    res.redirect(301, '/wiki' + querySuffix(req));
  });


  app.get('/api/guild/:guildId/channels-and-roles', requireGuildAccess, async (req, res) => {
    try {
      res.json(await buildChannelsAndRolesForGuild(req.params.guildId));
    } catch (e) {
      console.error('❌ Error fetching channels and roles:', e);
      res.status(500).json({ error: 'Failed to fetch channels and roles' });
    }
  });


  // Decides only whether a page offers a link into Manage. Manage checks the
  // permission again itself, so a stale session gains nothing from this.
  function canOpenManage(user, guildId) {
    if (!user || !guildId) return false;
    if (user.role === 'owner') return true;
    return user.role === 'server_admin' && Array.isArray(user.managedGuilds)
      && user.managedGuilds.map(String).includes(String(guildId));
  }

  app.get('/api/events/:eventId/roster', optionalAuth, async (req, res) => {
    try {
      const { getParticipants } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });

      const participants = await getParticipants(req.params.eventId);
      const eventRoles = await getEventRoles(req.params.eventId);


      const safeParticipants = participants.map(p => ({
        username: p.username,
        status: p.status,
        role_selected: p.role_selected || null,
        approval_status: p.approval_status || 'approved',
        check_in_time: p.check_in_time || null
      }));

      const safeEvent = {
        id: event.id,
        title: event.title,
        description: event.description,
        start_time: event.start_time || event.timestamp,
        end_time: event.end_time || null,
        status: event.status,
        max_participants: event.max_participants,
        guild_id: event.guild_id
      };

      res.setHeader('Cache-Control', 'private, no-store');
      res.json({
        event: safeEvent,
        participants: safeParticipants,
        eventRoles,
        canManage: canOpenManage(req.user, event.guild_id)
      });
    } catch (e) {
      console.error('❌ Error fetching public event roster:', e);
      res.status(500).json({ error: 'Failed to fetch event roster' });
    }
  });

  async function validateChannelBelongsToGuild(channelId, guildId) {
    if (!channelId) return true;
    const cleanId = String(channelId).trim();
    if (!cleanId) return true;
    const botClient = getClientInstance() || clientInstance;
    if (!botClient || botClient.isDummy) return true;
    const cached = botClient.channels?.cache?.get?.(cleanId);
    if (cached) return String(cached.guildId) === String(guildId);
    if (botClient.guilds?.cache) {
      for (const [gId, g] of botClient.guilds.cache.entries()) {
        if (g?.channels?.cache?.has?.(cleanId)) {
          return String(gId) === String(guildId);
        }
      }
    }
    if (typeof botClient.channels?.fetch === 'function') {
      const fetched = await botClient.channels.fetch(cleanId).catch(() => null);
      if (fetched) return String(fetched.guildId) === String(guildId);
    }
    return true;
  }

  function extractTextChannelConfigId(channelConfig) {
    if (!channelConfig) return null;
    let cfg = channelConfig;
    if (typeof cfg === 'string') {
      try { cfg = JSON.parse(cfg); } catch { return null; }
    }
    const id = cfg?.text?.channelId;
    return id ? String(id).trim() : null;
  }

  function resolveSafePublicPath(relPath) {
    const publicRoot = path.resolve(__dirname, 'public');
    const resolved = path.resolve(publicRoot, String(relPath || '').replace(/^\/+/, ''));
    if (!resolved.startsWith(publicRoot + path.sep)) return null;
    return resolved;
  }

  const ALLOWED_STICKER_REDIRECT_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

  // ORG-1: authorized giveaway draw shared with the bot button. Only the
  // giveaway creator, guild admins or the bot owner may draw.
  app.post('/api/events/:eventId/giveaway/draw', requireAuth, async (req, res) => {
    try {
      const { logEventAction } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });
      if ((event.event_type || 'standard') !== 'giveaway') {
        return res.status(400).json({ error: 'This event is not a giveaway.' });
      }

      const userId = String(req.user.userId);
      const isOwner = userId === String(OWNER_ID) || req.user.role === 'owner';
      const isLeader = event.leader_id && userId === String(event.leader_id);
      let isGuildAdmin = false;
      if (!isOwner && !isLeader && event.guild_id) {
        isGuildAdmin = (await verifyGuildAdminLive(req.user, String(event.guild_id))) === 'ok';
      }
      if (!isOwner && !isLeader && !isGuildAdmin) {
        return res.status(403).json({ error: 'Only the giveaway creator or server admins can draw winners.' });
      }

      const { drawGiveawayWinners } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await drawGiveawayWinners(botClient, req.params.eventId);
      if (!result.success) return res.status(400).json({ error: result.error });

      if (typeof logEventAction === 'function') {
        try {
          logEventAction(req.params.eventId, { id: userId, name: req.user.username }, 'giveaway_draw',
            `Drew ${result.winners.length} winner(s)`);
        } catch {}
      }

      res.json({ success: true, winners: result.winners, status: 'completed' });
    } catch (e) {
      console.error('❌ Error drawing giveaway winners:', e);
      res.status(500).json({ error: 'Failed to draw giveaway winners' });
    }
  });


  // G7: event reminders list/replace (manager-auth; scheduler-compatible rows).
  app.get('/api/events/:eventId/reminders', requireAuth, async (req, res) => {
    try {
      const { getEventReminders, getTournamentJudges } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });
      const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to view event reminders.' });
      }
      const rows = typeof getEventReminders === 'function' ? await getEventReminders(req.params.eventId) : [];
      res.json(rows || []);
    } catch (e) {
      console.error('❌ Error fetching event reminders:', e);
      res.status(500).json({ error: 'Failed to fetch event reminders' });
    }
  });

  app.put('/api/events/:eventId/reminders', requireAuth, async (req, res) => {
    try {
      const { getEventReminders, replacePendingEventReminders, getTournamentJudges, getTournamentMatches } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });
      const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to edit event reminders.' });
      }
      if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
        return res.status(409).json({ error: 'This event is completed or cancelled and can no longer be edited.' });
      }
      const matches = typeof getTournamentMatches === 'function' ? ((await getTournamentMatches(req.params.eventId)) || []) : [];
      if (isBracketStartedFromMatches(matches)) {
        return res.status(409).json({ error: 'This setting is locked after the bracket starts: reminders.' });
      }
      const incoming = req.body?.reminders;
      if (!Array.isArray(incoming)) {
        return res.status(400).json({ error: 'reminders must be an array.' });
      }
      if (incoming.length > 20) {
        return res.status(400).json({ error: 'Maximum of 20 reminders allowed per event.' });
      }
      const existingRows = typeof getEventReminders === 'function' ? ((await getEventReminders(req.params.eventId)) || []) : [];
      const sentIds = new Set(existingRows.filter(r => r && r.status === 'sent').map(r => String(r.id)));
      const pendingIds = new Set(existingRows.filter(r => r && r.status !== 'sent').map(r => String(r.id)));
      const nowMs = Date.now();
      const { randomUUID } = await import('crypto');
      const rows = [];
      const usedIds = new Set();
      for (const r of incoming) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) {
          return res.status(400).json({ error: 'Each reminder must be an object.' });
        }
        // Sent rows are history and are never written/resurrected.
        if (r.id !== undefined && r.id !== null && String(r.id).trim() !== '' && sentIds.has(String(r.id))) {
          continue;
        }
        const rawAt = r.remind_at;
        const remindAt = typeof rawAt === 'number'
          ? rawAt
          : (typeof rawAt === 'string' && rawAt.trim() !== '' ? Number(rawAt.trim()) : NaN);
        if (!Number.isFinite(remindAt) || remindAt <= 0) {
          return res.status(400).json({ error: 'Each reminder needs a valid remind_at timestamp in epoch milliseconds.' });
        }
        // A saved reminder that is due right now may be sent back unchanged.
        if (remindAt <= nowMs && !pendingIds.has(String(r.id))) {
          return res.status(400).json({ error: 'Reminder time must be in the future.' });
        }
        let targetRoleId = null;
        if (r.target_role_id !== undefined && r.target_role_id !== null && String(r.target_role_id).trim() !== '') {
          const cleanTarget = String(r.target_role_id).trim();
          if (!/^\d+$/.test(cleanTarget)) {
            return res.status(400).json({ error: 'target_role_id must be a Discord role ID (digits only) or null.' });
          }
          targetRoleId = cleanTarget;
        }
        let id = null;
        if (r.id !== undefined && r.id !== null && String(r.id).trim() !== '') {
          const requestedId = String(r.id);
          if (pendingIds.has(requestedId) && !sentIds.has(requestedId) && !usedIds.has(requestedId)) {
            id = requestedId;
          }
        }
        if (!id) {
          id = randomUUID();
          while (usedIds.has(id) || sentIds.has(id)) id = randomUUID();
        }
        usedIds.add(id);
        rows.push({ id, remind_at: remindAt, target_role_id: targetRoleId });
      }
      if (typeof replacePendingEventReminders === 'function') {
        await replacePendingEventReminders(req.params.eventId, rows);
      }
      const now = Date.now();
      const saved = [
        ...existingRows.filter(r => r && r.status === 'sent'),
        ...rows.map(r => ({
          id: r.id,
          event_id: req.params.eventId,
          remind_at: r.remind_at,
          target_role_id: r.target_role_id,
          status: 'pending',
          created_at: now
        }))
      ].sort((a, b) => (Number(a.remind_at) || 0) - (Number(b.remind_at) || 0));
      res.json(saved);
    } catch (e) {
      console.error('❌ Error saving event reminders:', e);
      res.status(500).json({ error: 'Failed to save event reminders' });
    }
  });

  app.get('/api/user-events', requireAuth, async (req, res) => {
    try {
      const { getParticipants, getCustomFields, getFormResponsesForUser } = await loadEventsDb();
      const { getEventRoles } = await loadEventRolesDb();
      const { pooledMap } = await import('../utils/bounded.js');
      const userId = req.user.userId;


      const scope = await resolveEventGuildScope(req.user);
      const rows = (await memoryAll("SELECT * FROM events WHERE (status IS NULL OR status NOT IN ('cancelled', 'deleted')) ORDER BY start_time ASC, timestamp ASC"))
        .filter(Boolean)
        // Legacy 'draft' rows are returned as 'published' on read only; never write here.
        .map(ev => (ev.status === 'draft' ? { ...ev, status: 'published' } : ev))
        // Only events from the guild selected on the user's profile are shown.
        .filter(ev => eventInScope(scope, ev));

      const botClient = getClientInstance() || clientInstance;




      const guildIds = [...new Set(rows.map(ev => ev.guild_id).filter(Boolean))];
      const guildInfoCache = {};
      if (guildIds.length) {
        const placeholders = guildIds.map(() => '?').join(',');
        const approvalRows = await memoryAll(`SELECT guild_id, guild_name, guild_icon FROM guild_approval WHERE guild_id IN (${placeholders})`, guildIds).catch(() => []);
        for (const a of approvalRows) {
          if (!guildInfoCache[a.guild_id]) guildInfoCache[a.guild_id] = { name: a.guild_name || null, icon: a.guild_icon || null };
        }
        const configRows = await memoryAll(`SELECT guild_id, config_data FROM guild_config WHERE guild_id IN (${placeholders})`, guildIds).catch(() => []);
        for (const c of configRows) {
          const entry = guildInfoCache[c.guild_id] || (guildInfoCache[c.guild_id] = { name: null, icon: null });
          if (!entry.name) {
            try {
              const parsed = JSON.parse(c.config_data);
              if (parsed.guild_name) entry.name = parsed.guild_name;
            } catch {}
          }
        }
        for (const gid of guildIds) {
          const g = botClient?.guilds?.cache?.get(gid);
          if (!g) continue;
          const entry = guildInfoCache[gid] || (guildInfoCache[gid] = { name: null, icon: null });
          if (g.name) entry.name = g.name;
          if (g.iconURL) entry.icon = g.iconURL({ extension: 'png', size: 64 }) || entry.icon;
        }
      }







      const events = pooledMap(rows, async (ev) => {
        const participants = await getParticipants(ev.id);
        const customFields = await getCustomFields(ev.id);
        const eventRoles = await getEventRoles(ev.id);
        const myParticipant = participants.find(p => String(p.user_id) === String(userId)) || null;
        const myResponses = await getFormResponsesForUser(ev.id, userId);

        const summary = turnoutSummary(participants);
        const acceptedCount = summary.approved;
        const waitlistCount = summary.waitlist;

        const enrichedRoles = eventRoles.map(r => {
          const roleSignups = participants.filter(p => p.role_selected === r.name && p.status === 'accepted' && (p.approval_status || 'approved') === 'approved').length;
          return {
            ...r,
            current_slots: roleSignups,
            is_full: r.max_slots > 0 && roleSignups >= r.max_slots
          };
        });

        const info = guildInfoCache[ev.guild_id] || { name: `Server (${ev.guild_id})`, icon: null };

        return {
          ...ev,
          guild_name: info.name,
          guild_icon: info.icon,
          participant_count: acceptedCount,
          waitlist_count: waitlistCount,
          is_full: ev.max_participants > 0 && acceptedCount >= ev.max_participants,
          my_registration: myParticipant ? {
            status: myParticipant.status,
            role_selected: myParticipant.role_selected,
            approval_status: myParticipant.approval_status || 'approved',
            team_id: myParticipant.team_id || null,
            is_healer: effectiveHealerFlag(myParticipant),
            timestamp: myParticipant.timestamp,
            note: myParticipant.note || ''
          } : null,
          my_responses: myResponses.reduce((acc, r) => { acc[r.field_id] = r.response_value; return acc; }, {}),
          event_roles: enrichedRoles,
          custom_fields: customFields
        };
      }, 4);

      res.json(await events);
    } catch (e) {
      console.error('❌ Error fetching user events:', e);
      res.status(500).json({ error: 'Failed to fetch user events' });
    }
  });

  app.post('/api/user-events/:eventId/register', requireAuth, async (req, res) => {
    try {
      const { eventId } = req.params;
      const userId = req.user.userId;
      const { registerParticipantTx, saveFormResponse, getCustomFields } = await loadEventsDb();
      const { syncEventDiscordEmbed, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');

      const { getProfile } = await import('../database/db.js');
      const profile = getProfile(userId);
      const ign = profile?.game_username?.trim();
      const { status = 'accepted', role_selected = null, form_responses = {}, note = '', team_id: bodyTeamId, is_healer: bodyIsHealer } = req.body;
      const signupNote = String(note ?? '').slice(0, 500);


      const VALID_STATUSES = ['accepted', 'waitlist', 'tentative', 'declined', 'absent', 'late'];
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` });
      }

      if (!ign && status !== 'absent') {
        return res.status(400).json({
          error: 'In-Game Name (IGN) Required',
          requiresIgn: true,
          message: 'You must set your In-Game Name (IGN) on your Player Card before registering for community events.'
        });
      }

      const discordUsername = req.user.username || req.user.tag || 'Member';
      const displayName = ign || discordUsername;

      const event = await getEventWithPullRecovery(eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });
      const scope = await resolveEventGuildScope(req.user);
      if (!eventInScope(scope, event)) {
        return res.status(403).json({ error: 'This event belongs to another server. Events are only available in the guild selected on your profile.' });
      }

      const txResult = registerParticipantTx(eventId, userId, {
        username: displayName,
        discord_username: discordUsername,
        ign: ign || '',
        status,
        role_selected,
        team_id: bodyTeamId,
        is_healer: bodyIsHealer,
        note: signupNote
      });

      if (!txResult.ok) {
        return res.status(txResult.statusCode || 400).json({ error: txResult.error });
      }

      const { status: finalStatus, approval_status: approvalStatus, promoted } = txResult;

      if (form_responses && typeof form_responses === 'object') {
        for (const field of (await getCustomFields(eventId)) || []) {
          const answer = form_responses[field.id];
          if (answer === undefined) continue;
          await saveFormResponse({
            event_id: eventId,
            user_id: userId,
            field_id: field.id,
            response_value: String(answer ?? '').slice(0, 2000)
          });
        }
      }

      if (event.auto_role_id) {
        if (approvalStatus === 'approved' && finalStatus === 'accepted') {
          handleAutoRoleAssignment(event.guild_id, userId, event.auto_role_id, true);
        } else if (finalStatus === 'absent' || finalStatus === 'declined') {
          handleAutoRoleAssignment(event.guild_id, userId, event.auto_role_id, false);
        }
        if (promoted && (promoted.approval_status || 'approved') === 'approved') {
          handleAutoRoleAssignment(event.guild_id, promoted.user_id, event.auto_role_id, true);
        }
      }

      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({ success: true, status: finalStatus, approval_status: approvalStatus });
    } catch (e) {
      console.error('❌ Error registering for event:', e);
      res.status(500).json({ error: 'Failed to register for event' });
    }
  });

  app.post('/api/user-events/:eventId/cancel', requireAuth, async (req, res) => {
    try {
      const { cancelParticipantTx } = await loadEventsDb();
      const { syncEventDiscordEmbed, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      const { eventId } = req.params;
      const userId = req.user.userId;

      const event = await getEventWithPullRecovery(eventId);
      if (!event) return res.status(404).json({ error: 'Event not found' });

      const txResult = cancelParticipantTx(eventId, userId);
      if (!txResult.ok) {
        return res.status(txResult.statusCode || 400).json({ error: txResult.error });
      }

      const { promoted } = txResult;

      if (event.auto_role_id) {
        handleAutoRoleAssignment(event.guild_id, userId, event.auto_role_id, false);
        if (promoted && (promoted.approval_status || 'approved') === 'approved') {
          handleAutoRoleAssignment(event.guild_id, promoted.user_id, event.auto_role_id, true);
        }
      }

      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({ success: true, promoted: promoted ? promoted.username : null });
    } catch (e) {
      console.error('❌ Error canceling event registration:', e);
      res.status(500).json({ error: 'Failed to cancel registration' });
    }
  });

  app.get('/api/guild/:guildId/events', requireGuildAccess, async (req, res) => {
    try {
      const { getEventsForGuild, getParticipants, getCustomFields } = await loadEventsDb();
      const events = await getEventsForGuild(req.params.guildId);
      const { pooledMap } = await import('../utils/bounded.js');
      const enriched = await pooledMap(events, async ev => {
        const participants = await getParticipants(ev.id);
        const customFields = await getCustomFields(ev.id);
        const summary = turnoutSummary(participants);
        return {
          ...ev,
          participant_count: summary.approved,
          waitlist_count: summary.waitlist,
          pending_count: summary.pending,
          custom_fields_count: customFields.length
        };
      });
      res.json(enriched);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch events' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId', requireAuth, async (req, res) => {
    try {
      const eventsDb = await loadEventsDb();
      const { getParticipants, getCustomFields, getFormResponses, getTeams, getTournamentJudges } = eventsDb;
      const eventRolesDb = await loadEventRolesDb();
      const getEventRoles = safeModuleExport(eventRolesDb, 'getEventRoles');
      const getGuildRoles = safeModuleExport(eventRolesDb, 'getGuildRoles');
      const getEventReminders = safeModuleExport(eventsDb, 'getEventReminders');
      const getTemplates = safeModuleExport(eventsDb, 'getTemplates');
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to view this event. Only the event creator, judges, server admins, or the bot owner can.' });
      }
      const participants = await getParticipants(req.params.eventId);
      const customFields = await getCustomFields(req.params.eventId);
      const formResponses = await getFormResponses(req.params.eventId);
      const teams = await getTeams(req.params.eventId);
      const eventRoles = getEventRoles ? await getEventRoles(req.params.eventId) : [];
      const reminders = getEventReminders ? await getEventReminders(req.params.eventId) : [];
      const roleLibrary = getGuildRoles ? await getGuildRoles(req.params.guildId) : [];
      const templates = getTemplates ? await getTemplates(req.params.guildId) : [];
      const channelsAndRoles = await buildChannelsAndRolesForGuild(req.params.guildId);
      const isOwnerRole = req.user.role === 'owner';
      const canManageGuild = isOwnerRole
        || (req.user.role === 'server_admin' && (await verifyGuildAdminLive(req.user, req.params.guildId)) === 'ok');

      res.json({
        event, participants, customFields, formResponses, teams, eventRoles,
        judges, reminders, roleLibrary, templates, channelsAndRoles, canManageGuild
      });
    } catch (e) {
      console.error('❌ Error fetching event details:', e);
      res.status(500).json({ error: 'Failed to fetch event details' });
    }
  });

  app.get('/api/guild/:guildId/events/series/:seriesId/latest', requireGuildAccess, async (req, res) => {
    try {
      const { getEventsForGuild } = await loadEventsDb();
      const events = await getEventsForGuild(req.params.guildId);
      const seriesEvents = events.filter(e => e.series_id === req.params.seriesId || e.id === req.params.seriesId);
      if (seriesEvents.length === 0) return res.status(404).json({ error: 'Series not found' });

      seriesEvents.sort((a, b) => (b.start_time || b.timestamp) - (a.start_time || a.timestamp));
      const activeEvent = seriesEvents.find(e => e.status === 'published' || e.status === 'paused') || seriesEvents[0];
      res.json(activeEvent);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch series latest event' });
    }
  });


  app.get('/api/guild/:guildId/event-guild-roles', requireGuildAccess, async (req, res) => {
    try {
      const { getGuildRoles } = await loadEventRolesDb();
      res.json(await getGuildRoles(req.params.guildId));
    } catch (e) { res.status(500).json({ error: 'Failed to fetch guild roles' }); }
  });

  app.post('/api/guild/:guildId/event-guild-roles', requireGuildAccess, async (req, res) => {
    try {
      if (!req.body?.name || !req.body.name.trim()) return res.status(400).json({ error: 'Role name is required' });
      const { saveGuildRole } = await loadEventRolesDb();
      const { randomUUID } = await import('crypto');
      const id = randomUUID();
      await saveGuildRole({ id, guild_id: req.params.guildId, name: req.body.name.trim(), emoji: req.body.emoji || null, color: req.body.color || null });
      res.json({ success: true, id });
    } catch (e) { res.status(500).json({ error: 'Failed to save guild role' }); }
  });

  // G8: edit existing guild role library entry without delete/recreate.
  app.put('/api/guild/:guildId/event-guild-roles/:roleId', requireGuildAccess, async (req, res) => {
    try {
      const { saveGuildRole, getGuildRoles } = await loadEventRolesDb();
      let existingRole = null;
      if (typeof getGuildRoles === 'function') {
        const list = (await getGuildRoles(req.params.guildId)) || [];
        existingRole = list.find(r => String(r.id) === String(req.params.roleId)) || null;
      }
      // saveGuildRole upserts on id alone: never touch a role outside this guild.
      if (!existingRole) return res.status(404).json({ error: 'Role not found' });
      const nameInput = req.body?.name !== undefined
        ? String(req.body.name || '').trim()
        : String(existingRole?.name || '').trim();
      if (!nameInput) return res.status(400).json({ error: 'Role name is required' });
      const emoji = req.body?.emoji !== undefined ? (req.body.emoji || null) : (existingRole?.emoji || null);
      const color = req.body?.color !== undefined ? (req.body.color || null) : (existingRole?.color || null);
      await saveGuildRole({ id: req.params.roleId, guild_id: req.params.guildId, name: nameInput, emoji, color });
      res.json({ success: true, id: req.params.roleId });
    } catch (e) { res.status(500).json({ error: 'Failed to update guild role' }); }
  });

  app.delete('/api/guild/:guildId/event-guild-roles/:roleId', requireGuildAccess, async (req, res) => {
    try {
      const { deleteGuildRole } = await loadEventRolesDb();
      // G8: do not cascade; event roles keep their guild_role_id link/name/emoji.
      const deleted = await deleteGuildRole(req.params.roleId, req.params.guildId);
      if (deleted === 0) return res.status(404).json({ error: 'Role not found' });
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to delete guild role' }); }
  });


  app.get('/api/guild/:guildId/events/:eventId/roles', requireAuth, async (req, res) => {
    try {
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      const { getEventRoles } = await loadEventRolesDb();
      const { getTournamentJudges } = await loadEventsDb();
      const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to view event roles.' });
      }
      res.json(await getEventRoles(req.params.eventId));
    } catch (e) { res.status(500).json({ error: 'Failed to fetch event roles' }); }
  });

  app.put('/api/guild/:guildId/events/:eventId/roles', requireAuth, async (req, res) => {
    try {
      const existing = await loadEventForGuild(req, res);
      if (!existing) return;
      const { saveEventRolesBatch, getEventRoles } = await loadEventRolesDb();
      const { getEventsForGuild, getParticipants, getTournamentMatches, getTournamentJudges } = await loadEventsDb();
      const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
      if (!(await checkCanManageEvent(req.user, existing, judges))) {
        return res.status(403).json({ error: 'You do not have permission to edit this event. Only the event creator, judges, server admins, or the bot owner can.' });
      }
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const roles = Array.isArray(req.body.roles) ? req.body.roles : [];

      // G11: server-side phase locks (section 6.2).
      const participants = typeof getParticipants === 'function' ? ((await getParticipants(req.params.eventId)) || []) : [];
      const matches = typeof getTournamentMatches === 'function' ? ((await getTournamentMatches(req.params.eventId)) || []) : [];
      const activeRegs = participants.some(p => p && p.status !== 'declined');
      const bracketStarted = isBracketStartedFromMatches(matches);
      const terminal = ['completed', 'cancelled', 'deleted'].includes(existing.status);
      const existingRoles = typeof getEventRoles === 'function' ? ((await getEventRoles(req.params.eventId)) || []) : [];
      const normRole = r => ({
        name: r?.name || '',
        emoji: r?.emoji || null,
        max_slots: parseInt(r?.max_slots, 10) || 0,
        guild_role_id: r?.guild_role_id || null
      });
      const rolesEqual = existingRoles.length === roles.length && roles.every((r, i) => {
        const a = normRole(existingRoles[i]);
        const b = normRole(r);
        return a.name === b.name && String(a.emoji || '') === String(b.emoji || '')
          && a.max_slots === b.max_slots && String(a.guild_role_id || '') === String(b.guild_role_id || '');
      });
      if ((terminal || bracketStarted) && !rolesEqual) {
        if (terminal) {
          return res.status(409).json({ error: 'This event is completed or cancelled and can no longer be edited.' });
        }
        return res.status(409).json({ error: 'This setting is locked after the bracket starts: event roles.' });
      }
      if (activeRegs) {
        const selectedCounts = new Map();
        for (const p of participants) {
          if (!p || p.status === 'declined' || !p.role_selected) continue;
          selectedCounts.set(p.role_selected, (selectedCounts.get(p.role_selected) || 0) + 1);
        }
        const incomingNames = new Set(roles.map(r => r && r.name).filter(Boolean));
        for (const r of existingRoles) {
          const count = selectedCounts.get(r.name) || 0;
          if (count > 0 && !incomingNames.has(r.name)) {
            return res.status(409).json({
              error: `This setting is locked after signups open: role ${r.name} (${count} registrant${count === 1 ? '' : 's'} selected it).`
            });
          }
        }
      }

      const botClient = getClientInstance() || clientInstance;
      const applyToAll = req.body.apply_to !== 'this';
      let siblings = [];
      if (applyToAll && existing && existing.recurrence_type && existing.recurrence_type !== 'none') {
        const seriesId = existing.series_id || existing.id;
        siblings = ((await getEventsForGuild(req.params.guildId)) || [])
          .filter(e => e.id !== req.params.eventId && (e.series_id === seriesId || e.id === seriesId));
        if (siblings.length > 0 && !rolesEqual) {
          let siblingLocked = false;
          for (const sib of siblings) {
            const sibParts = typeof getParticipants === 'function' ? ((await getParticipants(sib.id)) || []) : [];
            const sibActive = sibParts.some(p => p && p.status !== 'declined');
            const sibMatches = typeof getTournamentMatches === 'function' ? ((await getTournamentMatches(sib.id)) || []) : [];
            const sibStarted = isBracketStartedFromMatches(sibMatches);
            const sibWinners = (sib.event_type || '') === 'giveaway' && getEventWinnersForLock(sib).length > 0;
            if (sibActive || sibStarted || sibWinners) { siblingLocked = true; break; }
          }
          if (siblingLocked) {
            return res.status(409).json({ error: 'This setting is locked after signups open: series roles.' });
          }
        }
      }

      await saveEventRolesBatch(req.params.eventId, roles);

      if (applyToAll && siblings.length > 0) {
        for (const sib of siblings) {
          await saveEventRolesBatch(sib.id, roles);
          if (sib.channel_id && sib.message_id) {
            syncEventDiscordEmbed(botClient, sib.id).catch(err => console.error('❌ Async series embed sync error:', err));
          }
        }
      }

      // More places for a role make room for people waiting for it.
      const { fillFromWaitlist } = await loadEventsDb();
      const { handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      for (const target of [existing, ...(applyToAll ? siblings : [])]) {
        giveRoleToPromoted(target, fillFromWaitlist(target.id), handleAutoRoleAssignment);
      }

      await syncEventDiscordEmbed(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) {
      console.error('❌ Error saving event roles:', e);
      res.status(500).json({ error: 'Failed to save event roles' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId/judges', requireAuth, async (req, res) => {
    try {
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      const { getTournamentJudges } = await loadEventsDb();
      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to view event judges.' });
      }
      res.json(judges);
    } catch (e) { res.status(500).json({ error: 'Failed to fetch judges' }); }
  });

  app.post('/api/guild/:guildId/events/:eventId/judges', requireGuildAccess, async (req, res) => {
    try {
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      const { addTournamentJudge } = await loadEventsDb();
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const userId = (req.body.userId || '').replace(/[^0-9]/g, '');
      if (!userId) return res.status(400).json({ error: 'Valid User ID required' });
      await addTournamentJudge(req.params.eventId, userId, req.user.userId);
      const botClient = getClientInstance() || clientInstance;
      await syncEventDiscordEmbed(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to add judge' }); }
  });

  app.delete('/api/guild/:guildId/events/:eventId/judges/:userId', requireGuildAccess, async (req, res) => {
    try {
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      const { removeTournamentJudge } = await loadEventsDb();
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      if (!(await removeTournamentJudge(req.params.eventId, req.params.userId))) {
        return res.status(404).json({ error: 'That judge was not found.' });
      }
      const botClient = getClientInstance() || clientInstance;
      await syncEventDiscordEmbed(botClient, req.params.eventId);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: 'Failed to remove judge' }); }
  });


  app.post('/api/guild/:guildId/events', requireGuildAccess, async (req, res) => {
    try {
      // A server admin can only create events/tournaments in the guild
      // selected on their profile. Owners are exempt.
      if (req.user.role !== 'owner') {
        const mainGuildId = await getSavedMainGuildId(req.user.userId);
        const managed = tokenGuildIdSet(req.user, 'managedGuilds');
        if (mainGuildId && managed.has(mainGuildId) && mainGuildId !== String(req.params.guildId)) {
          return res.status(403).json({ error: 'Events can only be created in the guild selected on your profile. Change your guild on your profile first.' });
        }
      }
      const { createEvent, saveCustomFieldsBatch } = await loadEventsDb();
      const syncService = await import('../services/eventSyncService.js');
      const { syncEventDiscordEmbed } = syncService;
      const handleAutoChannelCreation = safeModuleExport(syncService, 'handleAutoChannelCreation');
      const { randomUUID } = await import('crypto');
      const eventId = randomUUID();

      const parseEventTime = (val) => parseEventTimeValue(val, req.body);

      // Events and tournaments go live immediately; drafts are not supported.
      const requestedStatus = req.body.status === undefined ? 'published' : req.body.status;
      if (requestedStatus !== 'published') {
        return res.status(400).json({ error: 'Invalid status. Events and tournaments are published immediately.' });
      }

      const rawStart = [req.body.start_time, req.body.timestamp].find(v => v !== undefined && v !== null && v !== '');
      const startTime = rawStart === undefined ? Date.now() + 86400000 : parseEventTime(rawStart);
      if (!startTime) return res.status(400).json({ error: 'Invalid start time.' });
      const endTime = parseEventTime(req.body.end_time);
      const hasRawRegOpen = req.body.reg_open_time !== undefined && req.body.reg_open_time !== null && req.body.reg_open_time !== '';
      const hasRawRegClose = req.body.reg_close_time !== undefined && req.body.reg_close_time !== null && req.body.reg_close_time !== '';
      const regOpen = parseEventTime(req.body.reg_open_time);
      const regClose = parseEventTime(req.body.reg_close_time);
      if (hasRawRegOpen && regOpen === null) return res.status(400).json({ error: 'Invalid registration open time.' });
      if (hasRawRegClose && regClose === null) return res.status(400).json({ error: 'Invalid registration close time.' });
      if (req.body.end_time !== undefined && req.body.end_time !== null && req.body.end_time !== '' && endTime === null) {
        return res.status(400).json({ error: 'Invalid end time.' });
      }
      if (endTime && endTime <= startTime) {
        return res.status(400).json({ error: 'The event must end after it starts.' });
      }
      if (regOpen !== null && regClose !== null && regOpen >= regClose) {
        return res.status(400).json({ error: 'Registration open time must be before registration closes.' });
      }
      if (regOpen !== null && endTime !== null && regOpen >= endTime) {
        return res.status(400).json({ error: 'Registration open time must be before the event ends.' });
      }
      if (regClose !== null && endTime !== null && regClose >= endTime) {
        return res.status(400).json({ error: 'Registration close time must be before the event ends.' });
      }

      const customMessages = parseCustomMessagesInput(req.body.custom_messages_json);
      if (!customMessages.ok) {
        return res.status(400).json({ error: 'custom_messages_json must be a JSON object or null.' });
      }

      const rawMaxPart = req.body.max_participants;
      const parsedMaxPart = (rawMaxPart === undefined || rawMaxPart === null || rawMaxPart === '') ? 0 : Number(rawMaxPart);
      if (!Number.isInteger(parsedMaxPart) || parsedMaxPart < 0) {
        return res.status(400).json({ error: 'max_participants must be a non-negative integer.' });
      }
      const rawWinnerCount = req.body.winner_count;
      const parsedWinnerCount = (rawWinnerCount === undefined || rawWinnerCount === null || rawWinnerCount === '') ? 1 : Number(rawWinnerCount);
      if (!Number.isInteger(parsedWinnerCount) || parsedWinnerCount < 1) {
        return res.status(400).json({ error: 'winner_count must be an integer >= 1.' });
      }
      const rawMaxLives = req.body.max_lives;
      const parsedMaxLives = (rawMaxLives === undefined || rawMaxLives === null || rawMaxLives === '') ? 1 : Number(rawMaxLives);
      if (!Number.isInteger(parsedMaxLives) || parsedMaxLives < 1) {
        return res.status(400).json({ error: 'max_lives must be an integer >= 1.' });
      }

      const targetChannelId = req.body.channel_id || '';
      if (targetChannelId && !(await validateChannelBelongsToGuild(targetChannelId, req.params.guildId))) {
        return res.status(400).json({ error: 'Announcement channel does not belong to this server.' });
      }
      const cfgTextChannelId = extractTextChannelConfigId(req.body.channel_config);
      if (cfgTextChannelId && !(await validateChannelBelongsToGuild(cfgTextChannelId, req.params.guildId))) {
        return res.status(400).json({ error: 'Configured text channel does not belong to this server.' });
      }

      const eventData = {
        id: eventId,
        guild_id: req.params.guildId,
        channel_id: targetChannelId,
        title: req.body.title || 'New Event',
        description: req.body.description || '',
        timestamp: startTime,
        start_time: startTime,
        end_time: endTime,
        reg_open_time: regOpen,
        reg_close_time: regClose,
        max_participants: parsedMaxPart,
        allow_waitlist: req.body.allow_waitlist !== false,
        require_approval: Boolean(req.body.require_approval),
        auto_role_id: req.body.auto_role_id || null,
        auto_channel_type: req.body.auto_channel_type || 'none',
        template_id: req.body.template_id || null,
        banner_url: req.body.banner_url || null,
        ping_everyone: req.body.ping_everyone ? 1 : 0,
        channel_config: req.body.channel_config || null,
        recurrence_type: req.body.recurrence_type === 'daily' ? 'weekly' : (req.body.recurrence_type || 'none'),
        recurrence_days: req.body.recurrence_type === 'daily' ? EVERY_DAY : (req.body.recurrence_days || []),
        recurrence_weeks: parseInt(req.body.recurrence_weeks || 0, 10),
        event_type: req.body.event_type || 'standard',
        reward: req.body.reward || null,
        winner_count: parsedWinnerCount,
        tournament_format: req.body.tournament_format || '1v1',
        team_mode: (req.body.tournament_format === '3v3' && req.body.team_mode === 'fixed') ? 'fixed' : 'random',
        max_lives: parsedMaxLives,
        embed_color: normaliseHex(req.body.embed_color) || '#5865F2',
        placement_mode: req.body.placement_mode === 'none' ? 'none' : 'podium_only',
        custom_messages_json: customMessages.value === null ? null : JSON.stringify(customMessages.value),
        leader_id: req.user.userId,
        status: 'published'
      };

      await createEvent(eventData);

      if (Array.isArray(req.body.custom_fields) && req.body.custom_fields.length > 0) {
        await saveCustomFieldsBatch(eventId, req.body.custom_fields);
      }

      if (eventData.channel_id) {
        const botClient = getClientInstance() || clientInstance;
        syncEventDiscordEmbed(botClient, eventId).catch(err => console.error('❌ Async Discord sync error:', err));
        if (typeof handleAutoChannelCreation === 'function') {
          handleAutoChannelCreation(botClient, eventData).catch(err => console.error('❌ Async channel creation error:', err));
        }
      }

      res.json({ success: true, id: eventId });
    } catch (e) {
      console.error('❌ Error in POST /api/guild/:guildId/events:', e);
      res.status(500).json({ error: 'Failed to create event' });
    }
  });

  app.put('/api/guild/:guildId/events/:eventId', requireAuth, async (req, res) => {
    try {
      const { updateEvent, saveCustomFieldsBatch, getEventsForGuild, getTournamentJudges, getParticipants, getCustomFields, getFormResponses, getTournamentMatches } = await loadEventsDb();
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');

      const existing = await loadEventForGuild(req, res);
      if (!existing) return;

      const isOwnerRole = req.user.role === 'owner';
      const freshAdmin = req.user.role === 'server_admin'
        ? await verifyGuildAdminLive(req.user, req.params.guildId)
        : 'denied';
      const isServerManager = freshAdmin === 'ok';
      if (!isOwnerRole && !isServerManager) {
        const judges = typeof getTournamentJudges === 'function' ? ((await getTournamentJudges(req.params.eventId)) || []) : [];
        const scopedUser = { ...req.user, managedGuilds: [] };
        if (!(await checkCanManageEvent(scopedUser, existing, judges))) {
          return res.status(403).json({ error: 'You do not have permission to edit this event. Only the event creator, judges, server admins, or the bot owner can.' });
        }
      }

      const parseEventTime = (val) => parseEventTimeValue(val, req.body);

      const terminalStatuses = ['completed', 'cancelled', 'deleted'];
      const terminalMsg = 'This event is completed or cancelled and can no longer be edited.';
      // Legacy 'draft' rows are treated like 'published' for transitions.
      const currentStatus = existing.status === 'draft' ? 'published' : existing.status;
      const updates = {};

      // Section 6.4 status transitions (G5/G11).
      if (req.body.status !== undefined) {
        const nextStatus = req.body.status;
        if (terminalStatuses.includes(currentStatus)) {
          if (nextStatus !== currentStatus) {
            return res.status(409).json({ error: terminalMsg });
          }
        } else if (!['published', 'paused'].includes(nextStatus)) {
          return res.status(400).json({ error: 'Invalid status. Must be one of: published, paused.' });
        } else {
          let allowed;
          if (currentStatus === 'published') allowed = ['published', 'paused'];
          else if (currentStatus === 'paused') allowed = ['paused', 'published'];
          else allowed = ['published', 'paused'];
          if (!allowed.includes(nextStatus)) {
            return res.status(400).json({ error: `Invalid status transition from ${currentStatus || 'unknown'} to ${nextStatus}.` });
          }
          if (nextStatus !== currentStatus) updates.status = nextStatus;
        }
      }

      if (req.body.title !== undefined) updates.title = req.body.title;
      if (req.body.description !== undefined) updates.description = req.body.description;
      if (req.body.channel_id !== undefined) {
        if (req.body.channel_id && !(await validateChannelBelongsToGuild(req.body.channel_id, req.params.guildId))) {
          return res.status(400).json({ error: 'Announcement channel does not belong to this server.' });
        }
        updates.channel_id = req.body.channel_id;
      }
      if (req.body.banner_url !== undefined) updates.banner_url = req.body.banner_url;
      if (req.body.embed_color !== undefined) {
        if (req.body.embed_color === null || req.body.embed_color === '') {
          updates.embed_color = '#5865F2';
        } else {
          const hex = normaliseHex(req.body.embed_color);
          if (!hex) return res.status(400).json({ error: 'Invalid embed_color. Must be a hex color like #5865F2.' });
          updates.embed_color = hex;
        }
      }
      if (req.body.max_participants !== undefined) {
        const val = Number(req.body.max_participants);
        if (!Number.isInteger(val) || val < 0) return res.status(400).json({ error: 'max_participants must be a non-negative integer.' });
        updates.max_participants = val;
      }
      if (req.body.allow_waitlist !== undefined) updates.allow_waitlist = req.body.allow_waitlist ? 1 : 0;
      if (req.body.require_approval !== undefined) updates.require_approval = req.body.require_approval ? 1 : 0;
      if (req.body.ping_everyone !== undefined) updates.ping_everyone = req.body.ping_everyone ? 1 : 0;
      if (req.body.channel_config !== undefined) {
        const cfgTextChannelId = extractTextChannelConfigId(req.body.channel_config);
        if (cfgTextChannelId && !(await validateChannelBelongsToGuild(cfgTextChannelId, req.params.guildId))) {
          return res.status(400).json({ error: 'Configured text channel does not belong to this server.' });
        }
        updates.channel_config = req.body.channel_config;
      }
      if (req.body.auto_role_id !== undefined) updates.auto_role_id = req.body.auto_role_id;
      if (req.body.auto_channel_type !== undefined) updates.auto_channel_type = req.body.auto_channel_type;
      if (req.body.template_id !== undefined) updates.template_id = req.body.template_id || null;
      if (req.body.recurrence_type !== undefined) updates.recurrence_type = req.body.recurrence_type;
      if (req.body.recurrence_days !== undefined) updates.recurrence_days = req.body.recurrence_days;
      if (req.body.recurrence_type === 'daily') {
        updates.recurrence_type = 'weekly';
        updates.recurrence_days = EVERY_DAY;
      }
      if (req.body.recurrence_weeks !== undefined) updates.recurrence_weeks = parseInt(req.body.recurrence_weeks, 10) || 0;
      if (req.body.event_type !== undefined) updates.event_type = req.body.event_type;
      if (req.body.reward !== undefined) updates.reward = req.body.reward;
      if (req.body.winner_count !== undefined) {
        const val = Number(req.body.winner_count);
        if (!Number.isInteger(val) || val < 1) return res.status(400).json({ error: 'winner_count must be an integer >= 1.' });
        updates.winner_count = val;
      }
      if (req.body.tournament_format !== undefined) updates.tournament_format = req.body.tournament_format;
      if (req.body.team_mode !== undefined) updates.team_mode = req.body.team_mode === 'fixed' ? 'fixed' : 'random';
      if (req.body.placement_mode !== undefined) updates.placement_mode = req.body.placement_mode;
      if (req.body.max_lives !== undefined) {
        const val = Number(req.body.max_lives);
        if (!Number.isInteger(val) || val < 1) return res.status(400).json({ error: 'max_lives must be an integer >= 1.' });
        updates.max_lives = val;
      }

      if (req.body.custom_messages_json !== undefined) {
        const parsed = parseCustomMessagesInput(req.body.custom_messages_json);
        if (!parsed.ok) return res.status(400).json({ error: 'custom_messages_json must be a JSON object or null.' });
        updates.custom_messages_json = parsed.value === null ? null : JSON.stringify(parsed.value);
      }

      if (req.body.start_time !== undefined) {
        const st = parseEventTime(req.body.start_time);
        if (st === null) return res.status(400).json({ error: 'Invalid start time.' });
        updates.start_time = st;
        updates.timestamp = st;
      }
      if (req.body.end_time !== undefined) {
        if (req.body.end_time === null || req.body.end_time === '') {
          updates.end_time = null;
        } else {
          const et = parseEventTime(req.body.end_time);
          if (et === null) return res.status(400).json({ error: 'Invalid end time.' });
          updates.end_time = et;
        }
      }
      for (const key of ['reg_open_time', 'reg_close_time']) {
        if (req.body[key] === undefined) continue;
        if (req.body[key] === null || req.body[key] === '') {
          updates[key] = null;
        } else {
          const parsed = parseEventTime(req.body[key]);
          if (parsed === null) return res.status(400).json({ error: `Invalid ${key.replace(/_/g, ' ')}.` });
          updates[key] = parsed;
        }
      }
      if (updates.reg_open_time !== undefined || updates.reg_close_time !== undefined || updates.end_time !== undefined) {
        const effRegOpen = updates.reg_open_time !== undefined ? updates.reg_open_time : existing.reg_open_time;
        const effRegClose = updates.reg_close_time !== undefined ? updates.reg_close_time : existing.reg_close_time;
        const effEnd = updates.end_time !== undefined ? updates.end_time : existing.end_time;
        const effStart = updates.start_time ?? existing.start_time ?? existing.timestamp;
        if (updates.end_time && effStart && updates.end_time <= effStart) {
          return res.status(400).json({ error: 'The event must end after it starts.' });
        }
        if (effRegOpen !== null && effRegOpen !== undefined && effRegClose !== null && effRegClose !== undefined && effRegOpen >= effRegClose) {
          return res.status(400).json({ error: 'Registration open time must be before registration closes.' });
        }
        if (effRegOpen !== null && effRegOpen !== undefined && effEnd !== null && effEnd !== undefined && effRegOpen >= effEnd) {
          return res.status(400).json({ error: 'Registration open time must be before the event ends.' });
        }
        if (effRegClose !== null && effRegClose !== undefined && effEnd !== null && effEnd !== undefined && effRegClose >= effEnd) {
          return res.status(400).json({ error: 'Registration close time must be before the event ends.' });
        }
      }

      if (req.body.podium_json !== undefined) {
        const targetType = updates.event_type || existing.event_type || 'standard';
        if (targetType !== 'tournament') return res.status(400).json({ error: 'podium_json is only allowed for tournaments.' });
        const rawPodium = req.body.podium_json;
        if (!rawPodium || typeof rawPodium !== 'object' || Array.isArray(rawPodium)) {
          return res.status(400).json({ error: 'podium_json must be an object with 1st, 2nd and 3rd keys.' });
        }
        const allowedPodiumKeys = new Set(['1st', '2nd', '3rd']);
        for (const key of Object.keys(rawPodium)) {
          if (!allowedPodiumKeys.has(key)) return res.status(400).json({ error: 'podium_json only supports 1st, 2nd and 3rd keys.' });
        }
        const cleanPodium = {};
        for (const key of ['1st', '2nd', '3rd']) {
          if (rawPodium[key] === undefined || rawPodium[key] === null) continue;
          if (typeof rawPodium[key] !== 'string') return res.status(400).json({ error: 'podium_json values must be strings.' });
          const value = rawPodium[key].trim();
          if (value) cleanPodium[key] = value;
        }
        updates.podium_json = cleanPodium;
      }

      const participants = typeof getParticipants === 'function' ? ((await getParticipants(req.params.eventId)) || []) : [];
      const matches = typeof getTournamentMatches === 'function' ? ((await getTournamentMatches(req.params.eventId)) || []) : [];
      const activeRegs = participants.some(p => p && p.status !== 'declined');
      const bracketStarted = isBracketStartedFromMatches(matches);
      const winners = getEventWinnersForLock(existing);
      const winnersDrawn = (existing.event_type || 'standard') === 'giveaway' && winners.length > 0;
      const terminal = terminalStatuses.includes(existing.status);
      const incomingFields = Array.isArray(req.body.custom_fields) ? req.body.custom_fields : null;
      const existingFields = typeof getCustomFields === 'function' ? ((await getCustomFields(req.params.eventId)) || []) : [];
      const responses = (incomingFields !== null && typeof getFormResponses === 'function')
        ? ((await getFormResponses(req.params.eventId)) || [])
        : [];
      const customFieldsChanged = incomingFields !== null && !customFieldsCoreEqual(existingFields, incomingFields);

      const jsonComparable = (v) => {
        if (v === undefined || v === null) return null;
        if (typeof v === 'string') { try { return JSON.parse(v); } catch { return v; } }
        return v;
      };
      const jsonValuesEqual = (a, b) => {
        try { return JSON.stringify(jsonComparable(a)) === JSON.stringify(jsonComparable(b)); } catch { return false; }
      };
      const normalizePodiumForCompare = (ev) => {
        let p = ev.podium;
        if (!p || typeof p !== 'object') {
          try { p = JSON.parse(ev.podium_json || '{}'); } catch { p = {}; }
        }
        const out = {};
        for (const k of ['1st', '2nd', '3rd']) {
          const v = p && typeof p[k] === 'string' ? p[k].trim() : '';
          if (v) out[k] = v;
        }
        return out;
      };
      const changedKeys = new Set();
      for (const [k, v] of Object.entries(updates)) {
        if (k === 'podium_json') {
          if (!jsonValuesEqual(normalizePodiumForCompare(existing), v)) changedKeys.add(k);
        } else if (['recurrence_days', 'channel_config', 'custom_messages_json'].includes(k)) {
          if (!jsonValuesEqual(existing[k], v)) changedKeys.add(k);
        } else if (existing[k] !== undefined && !valuesEqualForLock(existing[k], v)) {
          changedKeys.add(k);
        }
      }
      if (customFieldsChanged) changedKeys.add('custom_fields');

      const reasonForSignupsLock = () => (activeRegs ? 'after signups open' : (bracketStarted ? 'after the bracket starts' : 'after winners are drawn'));
      const lockedResponse = (reason, label) => res.status(409).json({ error: `This setting is locked ${reason}: ${label}.` });

      if (terminal) {
        const nonPodiumChanged = [...changedKeys].some(k => k !== 'podium_json');
        if (nonPodiumChanged) return res.status(409).json({ error: terminalMsg });
        if (changedKeys.has('podium_json') && !(existing.status === 'completed' && (existing.event_type || 'standard') === 'tournament')) {
          return res.status(409).json({ error: terminalMsg });
        }
      } else {
        if (changedKeys.has('event_type') && (activeRegs || bracketStarted || winnersDrawn || matches.length > 0)) {
          return lockedResponse(reasonForSignupsLock(), 'event type');
        }
        if (changedKeys.has('tournament_format') && (activeRegs || bracketStarted)) {
          return lockedResponse(activeRegs ? 'after signups open' : 'after the bracket starts', 'tournament format');
        }
        if (bracketStarted) {
          const bracketLocked = [
            ['team_mode', 'team formation'],
            ['max_lives', 'bracket type'],
            ['placement_mode', 'placement matches'],
            ['max_participants', 'max participants'],
            ['allow_waitlist', 'waitlist setting'],
            ['require_approval', 'approval requirement'],
            ['reg_open_time', 'registration open time'],
            ['reg_close_time', 'registration close time'],
            ['recurrence_type', 'recurrence'],
            ['recurrence_days', 'recurrence'],
            ['recurrence_weeks', 'recurrence']
          ];
          for (const [key, label] of bracketLocked) {
            if (changedKeys.has(key)) return lockedResponse('after the bracket starts', label);
          }
          if (changedKeys.has('custom_fields')) return lockedResponse('after the bracket starts', 'custom fields');
        }
        if (changedKeys.has('template_id') && (activeRegs || bracketStarted || winnersDrawn)) {
          return lockedResponse(reasonForSignupsLock(), 'template');
        }
        if (winnersDrawn) {
          if (changedKeys.has('winner_count')) return lockedResponse('after winners are drawn', 'winner count');
          if (changedKeys.has('reward')) return lockedResponse('after winners are drawn', 'reward');
        }
        if (incomingFields !== null && !bracketStarted) {
          const responseCounts = new Map();
          for (const r of responses) {
            responseCounts.set(String(r.field_id), (responseCounts.get(String(r.field_id)) || 0) + 1);
          }
          const incomingById = new Map(incomingFields.filter(f => f && f.id).map(f => [String(f.id), f]));
          for (const ef of existingFields) {
            const count = responseCounts.get(String(ef.id)) || 0;
            if (count <= 0) continue;
            const nf = incomingById.get(String(ef.id));
            if (!nf) return lockedResponse('after signups open', 'custom fields with saved responses');
            const a = normalizeFieldForCompare(ef);
            const b = normalizeFieldForCompare(nf);
            if (a.field_type !== b.field_type) return lockedResponse('after signups open', 'custom field type');
            if (a.field_key !== b.field_key) return lockedResponse('after signups open', 'custom field key');
            if (a.options !== b.options) return lockedResponse('after signups open', 'custom field choices');
            if (a.validation_rules !== b.validation_rules) return lockedResponse('after signups open', 'custom field validation rules');
          }
        }
      }

      const applyToAll = req.body.apply_to !== 'this';
      let siblings = [];
      const seriesActive = existing.recurrence_type && existing.recurrence_type !== 'none';
      if (applyToAll && seriesActive && typeof getEventsForGuild === 'function') {
        const seriesId = existing.series_id || existing.id;
        siblings = ((await getEventsForGuild(req.params.guildId)) || [])
          .filter(e => e.id !== req.params.eventId && (e.series_id === seriesId || e.id === seriesId));
        const structuralKeys = new Set([
          'event_type', 'tournament_format', 'team_mode', 'max_lives', 'placement_mode',
          'template_id', 'max_participants', 'allow_waitlist', 'require_approval',
          'reg_open_time', 'reg_close_time', 'recurrence_type', 'recurrence_days', 'recurrence_weeks',
          'custom_fields'
        ]);
        const structuralChanged = [...changedKeys].some(k => structuralKeys.has(k));
        if (siblings.length > 0 && structuralChanged) {
          let siblingLocked = false;
          for (const sib of siblings) {
            const sibParts = typeof getParticipants === 'function' ? ((await getParticipants(sib.id)) || []) : [];
            const sibActive = sibParts.some(p => p && p.status !== 'declined');
            const sibMatches = typeof getTournamentMatches === 'function' ? ((await getTournamentMatches(sib.id)) || []) : [];
            const sibStarted = isBracketStartedFromMatches(sibMatches);
            const sibWinners = (sib.event_type || '') === 'giveaway' && getEventWinnersForLock(sib).length > 0;
            if (sibActive || sibStarted || sibWinners) { siblingLocked = true; break; }
          }
          if (siblingLocked) return lockedResponse('after signups open', 'series changes');
        }
      }

      await updateEvent(req.params.eventId, updates);

      if (incomingFields !== null) {
        await saveCustomFieldsBatch(req.params.eventId, incomingFields);
      }

      const botClient = getClientInstance() || clientInstance;

      if (applyToAll && seriesActive && siblings.length > 0) {
        const perSessionKeys = new Set(['status', 'start_time', 'end_time', 'timestamp', 'message_id', 'winners_json', 'podium_json', 'dm_15min_sent', 'announcement_9hr_sent', 'event_started_sent']);
        const seriesUpdates = {};
        for (const [k, v] of Object.entries(updates)) {
          if (!perSessionKeys.has(k)) seriesUpdates[k] = v;
        }
        for (const sib of siblings) {
          if (terminalStatuses.includes(sib.status)) continue;
          if (Object.keys(seriesUpdates).length > 0) {
            await updateEvent(sib.id, seriesUpdates);
          }
          if (incomingFields !== null) {
            await saveCustomFieldsBatch(sib.id, incomingFields.map(f => ({ ...f, id: undefined })));
          }
          if (sib.channel_id && sib.message_id) {
            syncEventDiscordEmbed(botClient, sib.id).catch(err => console.error('❌ Async series embed sync error:', err));
          }
        }
      }

      // A higher limit, or going on after a pause, makes room for the waitlist.
      const { fillFromWaitlist } = await loadEventsDb();
      const { handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      for (const target of [existing, ...(applyToAll && seriesActive ? siblings : [])]) {
        giveRoleToPromoted({ ...target, ...updates, guild_id: target.guild_id }, fillFromWaitlist(target.id), handleAutoRoleAssignment);
      }

      syncEventDiscordEmbed(botClient, req.params.eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({ success: true });
    } catch (e) {
      console.error('❌ Error in PUT /api/guild/:guildId/events/:eventId:', e);
      res.status(500).json({ error: 'Failed to update event' });
    }
  });
  app.post('/api/guild/:guildId/events/:eventId/announce', requireAuth, async (req, res) => {
    try {
      const existing = await loadEventForGuild(req, res);
      if (!existing) return;
      const { getTournamentJudges } = await loadEventsDb();
      const judges = typeof getTournamentJudges === 'function'
        ? ((await getTournamentJudges(req.params.eventId)) || [])
        : [];
      if (!(await checkCanManageEvent(req.user, existing, judges))) {
        return res.status(403).json({ error: 'Only the event creator, judges, server admins, or the bot owner can announce this event.' });
      }
      if (!existing.channel_id) {
        return res.status(400).json({ error: 'Pick a Discord announcement channel in Edit event first.' });
      }
      if (['completed', 'cancelled', 'deleted'].includes(String(existing.status || '').toLowerCase())) {
        return res.status(409).json({ error: 'Completed or cancelled events can no longer be announced.' });
      }
      const { announceEventDiscord } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await announceEventDiscord(botClient, req.params.eventId);
      if (!result || !result.ok) {
        return res.status(502).json({ error: (result && result.error) || 'Could not post the announcement in Discord.' });
      }
      res.json({ success: true, messageId: result.messageId });
    } catch (e) {
      console.error('❌ Error in POST /api/guild/:guildId/events/:eventId/announce:', e);
      res.status(500).json({ error: 'Failed to announce event in Discord.' });
    }
  });

  app.get('/api/stickers', requireAuth, async (req, res) => {
    try {
      const isOwner = req.user.role === 'owner' || String(req.user.userId) === String(OWNER_ID);
      let stickers;
      if (isOwner) {
        stickers = await memoryAll('SELECT * FROM custom_stickers ORDER BY created_at DESC LIMIT 500', [], { cacheable: false });
      } else {
        const allowed = tokenGuildIdSet(req.user, 'managedGuilds', 'guilds');
        const mainGuildId = await getSavedMainGuildId(req.user.userId);
        if (mainGuildId) allowed.add(String(mainGuildId));
        allowed.add('global');
        const guildList = [...allowed];
        const placeholders = guildList.map(() => '?').join(',');
        stickers = await memoryAll(
          `SELECT * FROM custom_stickers WHERE guild_id IN (${placeholders}) ORDER BY created_at DESC LIMIT 500`,
          guildList,
          { cacheable: false }
        );
      }
      res.json((stickers || []).map(({ data, ...rest }) => (
        (rest.storage === 'embedded' || rest.storage === 'chunked')
          ? { ...rest, image_url: `/api/stickers/${rest.id}/file` }
          : rest
      )));
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch stickers' });
    }
  });







  const EMOJI_MAX_BYTES = 256 * 1024;
  const EMOJI_OK_FORMATS = new Set(['png', 'jpeg', 'gif', 'webp']);

  app.post('/api/emoji/upload', requireAuth, wikiUploadLimiter, (req, res) => {
    emojiUploadMiddleware(req, res, async function (err) {
      const fail = (status, message) => res.status(status).json({ error: message });
      let diskPath = null;
      let holdsSlot = false;
      try {
        if (err instanceof multer.MulterError) {
          return fail(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
            err.code === 'LIMIT_FILE_SIZE'
              ? `File too large. Emoji images are limited to ${Math.round(EMOJI_UPLOAD_MAX_BYTES / 1024 / 1024)} MB.`
              : `Upload failed: ${err.message}`);
        }
        if (err) return fail(400, err.message || 'Upload failed');

        const guildId = String(Array.isArray(req.body.guild_id) ? req.body.guild_id[0] : (req.body.guild_id || 'global')).trim();
        if (guildId === 'global' || !/^\d+$/.test(guildId)) return fail(400, 'Emoji must be uploaded to a specific Discord server.');

        const verdict = await verifyGuildAdminLive(req.user, guildId);
        if (verdict === 'unverifiable') {
          return fail(503, 'Could not verify Discord permissions. Please try again.');
        }
        if (verdict !== 'ok') {
          return fail(403, 'Only Server Owners / Admins or Bot Owner can upload emoji.');
        }
        if (!process.env.DISCORD_TOKEN) {
          return fail(503, 'Discord bot token is not configured.');
        }
        holdsSlot = await waitForUploadSlot(res);
        if (!holdsSlot) return fail(429, 'Uploads are busy right now. Please try again in a moment.');





        let buffer, meta, originalName;
        try {
          const resolved = await resolveUploadedFile({
            file: req.file || null,
            body: req.body || {},
            allowedExts: ALLOWED_STICKER_EXTS,
            maxBytes: EMOJI_UPLOAD_MAX_BYTES,
            label: 'Emoji image',
            requireImage: true
          });
          buffer = resolved.buffer;
          diskPath = resolved.diskPath;
          meta = resolved.meta;
          originalName = resolved.originalName;
        } catch (valErr) {
          if (valErr instanceof UploadValidationError) return fail(valErr.status, valErr.message);
          throw valErr;
        }



        let uploadBuffer = buffer;
        let uploadMime = `image/${meta.format === 'jpeg' ? 'jpeg' : meta.format}`;
        if (!EMOJI_OK_FORMATS.has(meta.format) || buffer.length > EMOJI_MAX_BYTES) {
          const sharp = (await import('sharp')).default;
          try { (await import('../utils/nativeMemory.js')).tuneSharp(sharp); } catch {}
          const resizeOpts = { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } };
          uploadBuffer = await sharp(buffer).resize(128, 128, resizeOpts).png().toBuffer();
          uploadMime = 'image/png';
          if (uploadBuffer.length > EMOJI_MAX_BYTES) {
            uploadBuffer = await sharp(buffer).resize(128, 128, resizeOpts).webp({ quality: 90 }).toBuffer();
            uploadMime = 'image/webp';
          }
          if (uploadBuffer.length > EMOJI_MAX_BYTES) {
            return fail(400, 'Emoji image is still too large after conversion (max 256 KB).');
          }
        }




        const rawName = sanitizeName(Array.isArray(req.body.name) ? req.body.name[0] : (req.body.name || ''), '', 30);
        const base = (rawName || (originalName || 'emoji').replace(/\.[^.]+$/, ''))
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 28);
        const emojiName = `ms_${base || 'emoji'}`;

        const { REST, Routes } = await import('discord.js');
        const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);




        let created;
        const guildEmojis = await rest.get(Routes.guildEmojis(guildId));
        const existing = Array.isArray(guildEmojis) ? guildEmojis.find(e => e.name === emojiName) : null;
        const createdByUs = !existing;
        if (existing) {
          created = existing;
        } else {
          created = await rest.post(Routes.guildEmojis(guildId), {
            body: { name: emojiName, image: `data:${uploadMime};base64,${uploadBuffer.toString('base64')}` }
          });
        }




        const emojiId = crypto.randomUUID();
        const emojiImageUrl = emojiCdnUrl(created.id, Boolean(created.animated));




        const existingRow = await memoryGet(
          "SELECT id FROM custom_stickers WHERE kind = 'emoji' AND guild_id = ? AND (discord_sticker_id = ? OR name = ?) LIMIT 1",
          [guildId, String(created.id), emojiName],
          { cacheable: false }
        );
        if (existingRow || !createdByUs) {
          return res.json({
            success: true,
            reused: true,
            emoji: {
              id: String(created.id),
              name: created.name,
              image_url: emojiImageUrl,
              animated: Boolean(created.animated)
            }
          });
        }






        await ensureTableColumns('custom_stickers', CUSTOM_STICKER_COLUMNS);
        let emojiInserted = false;
        let dbRetries = 3;
        while (!emojiInserted && dbRetries > 0) {
          try {
            await memoryRun(
              'INSERT INTO custom_stickers (id, guild_id, uploaded_by, name, image_url, storage, data, mime_type, size_bytes, discord_sticker_id, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              [
                emojiId, guildId, req.user.userId, emojiName,
                emojiImageUrl,
                'embedded', uploadBuffer.toString('base64'), uploadMime, uploadBuffer.length, String(created.id), 'emoji', Date.now()
              ]
            );
            emojiInserted = true;
          } catch (dbErr) {
            const isLock = dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied');
            if (isLock && dbRetries > 1) {
              dbRetries--;
              await new Promise(r => setTimeout(r, 1000));
            } else {
              if (createdByUs) {
                try { await rest.delete(Routes.guildEmoji(guildId, String(created.id))); } catch {  }
              }
              throw dbErr;
            }
          }
        }

        triggerAsyncTursoSync();

        res.json({
          success: true,
          emoji: {
            id: String(created.id),
            name: created.name,
            image_url: emojiImageUrl,
            animated: Boolean(created.animated)
          }
        });
      } catch (uploadErr) {
        console.error('❌ Emoji upload error:', uploadErr.message || uploadErr);
        const status = uploadErr && uploadErr.status;
        const body = uploadErr && (uploadErr.rawError || uploadErr.data);
        const raw = (body && (body.message || body.errors)) || (uploadErr && uploadErr.message) || 'Unknown Discord API error';
        if (status === 403) {
          return fail(403, 'Discord permission denied: the bot needs Manage Expressions permission, or the server is out of emoji slots.');
        }
        if (status === 404) {
          return fail(404, 'Discord could not find that server — make sure the bot has been invited to it.');
        }
        if (status === 400 || status === 422) {
          const msg = typeof raw === 'string' ? raw : JSON.stringify(raw);
          if (/emoji.*(limit|cap|full)|too many|maximum/i.test(msg)) {
            return fail(400, 'Discord emoji slots are full (50 per server). Boost the server for more, or delete existing emoji.');
          }
          return fail(400, `Discord rejected the emoji image: ${msg}`);
        }
        res.status(status || 500).json({ error: 'Failed to create emoji. Please try again in a moment.' });
      } finally {
        if (holdsSlot) wikiUploadsInFlight--;
        // The file is on disk before the permission check, so remove it on every way out.
        for (const leftover of new Set([diskPath, req.file?.path].filter(Boolean))) {
          try { if (fs.existsSync(leftover)) fs.unlinkSync(leftover); } catch {}
        }
      }
    });
  });







  const MS_EMOJI_PREFIX = 'ms_';
  const emojiCdnUrl = (id, animated) => `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}`;

  app.get('/api/emoji/list', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.query.guild_id || '').trim();
      if (!guildId || guildId === 'global' || !process.env.DISCORD_TOKEN) {
        return res.json({ emojis: [] });
      }
      if (!/^\d+$/.test(guildId)) {
        return res.status(400).json({ error: 'Invalid guild_id' });
      }
      const verdict = await verifyGuildAdminLive(req.user, guildId);
      if (verdict === 'unverifiable') {
        return res.status(503).json({ error: 'Could not verify Discord permissions. Please try again.' });
      }
      if (verdict !== 'ok') {
        return res.status(403).json({ error: 'You do not have permission to list emojis for this server.' });
      }

      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      const guildEmojis = await rest.get(Routes.guildEmojis(guildId));
      if (!Array.isArray(guildEmojis)) return res.json({ emojis: [] });

      const botEmojis = guildEmojis.filter(e => typeof e.name === 'string' && e.name.startsWith(MS_EMOJI_PREFIX));



      const tracked = await memoryAll(
        "SELECT discord_sticker_id FROM custom_stickers WHERE kind = 'emoji' AND discord_sticker_id IS NOT NULL AND guild_id = ?",
        [guildId], { cacheable: false }
      );
      const trackedIds = new Set((tracked || []).map(r => String(r.discord_sticker_id)));

      const untracked = botEmojis
        .filter(e => !trackedIds.has(String(e.id)))
        .map(e => ({
          id: String(e.id),
          name: e.name,
          image_url: emojiCdnUrl(e.id, Boolean(e.animated)),
          animated: Boolean(e.animated)
        }));

      res.json({ emojis: untracked });
    } catch (e) {
      console.error('❌ Emoji list error:', e.message || e);
      res.status(500).json({ error: 'Failed to fetch Discord emojis' });
    }
  });

  app.delete('/api/emoji/:emojiId', requireAuth, async (req, res) => {
    try {
      const guildId = String(req.query.guild_id || '').trim();
      const emojiId = String(req.params.emojiId || '').trim();
      if (!guildId || guildId === 'global' || !emojiId) {
        return res.status(400).json({ error: 'guild_id and emoji id are required' });
      }



      const verdict = await verifyGuildAdminLive(req.user, guildId);
      if (verdict === 'unverifiable') {
        return res.status(503).json({ error: 'Could not verify Discord permissions. Please try again.' });
      }
      if (verdict !== 'ok') {
        return res.status(403).json({ error: 'Only Server Owners / Admins or Bot Owner can delete bot-managed emojis.' });
      }
      if (!process.env.DISCORD_TOKEN) {
        return res.status(503).json({ error: 'Discord bot token is not configured.' });
      }

      const { REST, Routes } = await import('discord.js');
      const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
      const guildEmojis = await rest.get(Routes.guildEmojis(guildId));
      const target = Array.isArray(guildEmojis) ? guildEmojis.find(e => String(e.id) === emojiId) : null;
      if (!target) return res.status(404).json({ error: 'Emoji not found in this server.' });
      if (typeof target.name !== 'string' || !target.name.startsWith(MS_EMOJI_PREFIX)) {
        return res.status(400).json({ error: 'Only bot-managed (ms_) emojis can be deleted here.' });
      }

      await rest.delete(Routes.guildEmoji(guildId, emojiId));

      await memoryRun("DELETE FROM custom_stickers WHERE kind = 'emoji' AND discord_sticker_id = ?", [emojiId]).catch(() => null);
      res.json({ success: true });
    } catch (e) {
      console.error('❌ Emoji delete error:', e.message || e);
      res.status(500).json({ error: 'Failed to delete emoji from Discord.' });
    }
  });



  app.get('/api/stickers/:stickerId/file', async (req, res) => {
    try {
      const sticker = await memoryGet('SELECT * FROM custom_stickers WHERE id = ?', [req.params.stickerId], { cacheable: false });
      if (!sticker) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (sticker.storage === 'embedded' || sticker.storage === 'chunked') {
        const bytes = await loadFileBytes(sticker);
        if (!bytes) return res.status(404).json({ error: 'File missing' });



        const headers = safeMediaHeaders({ storedMime: sticker.mime_type, filename: sticker.name || sticker.image_url, buffer: bytes });
        for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
        return res.send(bytes);
      }

      if (sticker.image_url && /^https?:\/\//.test(sticker.image_url)) {
        try {
          const parsed = new URL(sticker.image_url);
          if (!ALLOWED_STICKER_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase())) {
            return res.status(400).json({ error: 'Disallowed sticker URL host.' });
          }
          return res.redirect(parsed.toString());
        } catch {
          return res.status(400).json({ error: 'Invalid sticker URL.' });
        }
      }
      const filePath = resolveSafePublicPath(sticker.image_url);
      if (!filePath) return res.status(400).json({ error: 'Invalid file path.' });
      if (fs.existsSync(filePath)) {
        const headers = safeMediaHeaders({ storedMime: sticker.mime_type, filename: sticker.name || sticker.image_url });
        return res.sendFile(filePath, { headers });
      }
      res.status(404).json({ error: 'File missing' });
    } catch (e) {
      res.status(500).json({ error: 'Operation failed' });
    }
  });

  app.delete('/api/stickers/:stickerId', requireAuth, async (req, res) => {
    try {
      const sticker = await memoryGet('SELECT * FROM custom_stickers WHERE id = ?', [req.params.stickerId], { cacheable: false });
      if (!sticker) return res.status(404).json({ error: 'Sticker not found' });

      const isOwner = req.user.role === 'owner' || String(req.user.userId) === String(OWNER_ID);
      // Uploading needs admin rights, so removing one's own upload does too: a
      // former admin must not be able to delete the server's emojis.
      let mayDelete = isOwner;
      if (!isOwner) {
        const guildBound = sticker.guild_id && sticker.guild_id !== 'global';
        const isUploader = String(sticker.uploaded_by) === String(req.user.userId);
        // A current guild admin may remove any upload in their guild; an
        // uploader may only remove their own, and only while still admin.
        if (guildBound) {
          const verdict = await verifyGuildAdminLive(req.user, String(sticker.guild_id));
          if (verdict === 'unverifiable') {
            return res.status(503).json({ error: 'Could not verify Discord permissions. Please try again.' });
          }
          mayDelete = verdict === 'ok';
        } else {
          mayDelete = isUploader;
        }
      }
      if (!mayDelete) {
        return res.status(403).json({ error: 'Permission denied: Only a current admin of this server, the uploader while still an admin, or the Bot Owner can delete this sticker.' });
      }



      if (sticker.storage === 'chunked') {
        await memoryRun('DELETE FROM media_chunks WHERE media_id = ?', [req.params.stickerId]);
      }
      if (sticker.storage === 'disk') {
        const filePath = resolveSafePublicPath(sticker.image_url);
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }



      if (sticker.discord_sticker_id) {
        try {
          const { REST, Routes } = await import('discord.js');
          const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
          if (sticker.kind === 'emoji') {
            await rest.delete(Routes.guildEmoji(sticker.guild_id, sticker.discord_sticker_id));
          } else {
            await rest.delete(Routes.guildSticker(sticker.guild_id, sticker.discord_sticker_id));
          }
        } catch (delErr) {
          console.warn(`[Emoji/Sticker] Failed to delete Discord ${sticker.kind === 'emoji' ? 'emoji' : 'sticker'} ${sticker.discord_sticker_id} (best-effort, row still removed):`, delErr.message || delErr);
        }
      }

      await memoryRun('DELETE FROM custom_stickers WHERE id = ?', [req.params.stickerId]);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete sticker' });
    }
  });

  app.delete('/api/guild/:guildId/events/:eventId', requireGuildAccess, async (req, res) => {
    try {
      const { deleteEvent, updateEvent } = await loadEventsDb();
      const event = await loadEventForGuild(req, res);
      if (!event) return;
      if (event.channel_id && event.message_id) {
        const botClient = getClientInstance() || clientInstance;
        if (botClient && !botClient.isDummy) {
          (async () => {
            const ch = botClient.channels.cache.get(event.channel_id) || await botClient.channels.fetch(event.channel_id).catch(() => null);
            if (ch) {
              const msg = await ch.messages.fetch(event.message_id).catch(() => null);
              if (msg) await msg.delete().catch(() => null);
            }
          })().catch(() => null);
        }
      }

      if (req.query.permanent === 'true') {
        await deleteEvent(req.params.eventId);
      } else {

        await updateEvent(req.params.eventId, { status: 'cancelled' });
      }
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete event' });
    }
  });

  // People who moved up from the waitlist get the event's Discord role too.
  function giveRoleToPromoted(event, promoted, assign) {
    if (!event.auto_role_id) return;
    for (const p of promoted) {
      if ((p.approval_status || 'approved') === 'approved') assign(event.guild_id, p.user_id, event.auto_role_id, true);
    }
  }

  app.put('/api/guild/:guildId/events/:eventId/participants/:userId', requireGuildAccess, async (req, res) => {
    try {
      if (!req.body?.approval_status && !req.body?.status) {
        return res.status(400).json({ error: 'approval_status or status required' });
      }
      const { updateParticipantApproval, upsertParticipant, getParticipants, approvalBlockedReason, fillFromWaitlist } = await loadEventsDb();
      const { syncEventDiscordEmbed, handleAutoRoleAssignment } = await import('../services/eventSyncService.js');
      const { eventId, userId } = req.params;

      const event = await loadEventForGuild(req, res);
      if (!event) return;

      const existingP = (await getParticipants(eventId)).find(p => String(p.user_id) === String(userId)) || null;
      // G14: omitted check_in_time preserves timestamp; explicit null clears it.
      const hasCheckInTime = Object.prototype.hasOwnProperty.call(req.body, 'check_in_time');
      if (req.body.approval_status === 'approved') {
        const blocked = approvalBlockedReason(eventId, userId);
        if (blocked) return res.status(409).json({ error: blocked });
      }
      if (req.body.approval_status) {
        await updateParticipantApproval(
          eventId, userId, req.body.approval_status,
          hasCheckInTime ? req.body.check_in_time : undefined
        );
      }
      if (req.body.status) {
        await upsertParticipant({
          event_id: eventId,
          user_id: userId,
          username: req.body.username || existingP?.username || 'User',
          status: req.body.status,
          role_selected: existingP?.role_selected || null,
          approval_status: req.body.approval_status || existingP?.approval_status || 'approved',
          team_id: existingP?.team_id || null,
          is_healer: req.body.is_healer !== undefined ? (req.body.is_healer ? 1 : 0) : undefined,
          check_in_time: hasCheckInTime ? req.body.check_in_time : undefined,
          clear_check_in_time: hasCheckInTime && req.body.check_in_time === null
        });
      }

      if (event.auto_role_id) {
        const add = req.body.approval_status === 'approved' || req.body.status === 'accepted';
        handleAutoRoleAssignment(req.params.guildId, userId, event.auto_role_id, add);
      }
      // Turning someone down frees their place for the waitlist.
      giveRoleToPromoted(event, fillFromWaitlist(eventId), handleAutoRoleAssignment);

      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update participant' });
    }
  });

  app.get('/api/guild/:guildId/events/:eventId/export', requireGuildAccess, async (req, res) => {
    try {
      const { getParticipants, getCustomFields, getFormResponses } = await loadEventsDb();
      const event = await loadEventForGuild(req, res);
      if (!event) return;

      const participants = await getParticipants(req.params.eventId);
      const customFields = await getCustomFields(req.params.eventId);
      const responses = await getFormResponses(req.params.eventId);

      const fieldMap = {};
      for (const r of responses) {
        if (!fieldMap[r.user_id]) fieldMap[r.user_id] = {};
        fieldMap[r.user_id][r.field_id] = r.response_value;
      }

      const format = req.query.format === 'json' ? 'json' : 'csv';

      if (format === 'json') {
        const exportData = participantsInState(participants, 'all').map(p => ({
          user_id: p.user_id,
          username: p.username,
          status: p.status,
          role_selected: p.role_selected || '',
          approval_status: p.approval_status || 'approved',
          checked_in: Boolean(p.check_in_time),
          signup_time: new Date(p.timestamp).toISOString(),
          custom_responses: customFields.reduce((acc, f) => {
            acc[f.label] = fieldMap[p.user_id]?.[f.id] || '';
            return acc;
          }, {})
        }));
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="event_${event.id}_roster.json"`);
        return res.send(JSON.stringify(exportData, null, 2));
      }


      const headers = ['User ID', 'Username', 'Status', 'Role Selected', 'Approval Status', 'Checked In', 'Signup Time', ...customFields.map(f => csvCell(f.label))];
      const csvRows = [headers.join(',')];

      for (const p of participantsInState(participants, 'all')) {
        const row = [
          csvCell(p.user_id),
          csvCell(p.username || ''),
          csvCell(p.status),
          csvCell(p.role_selected || ''),
          csvCell(p.approval_status || 'approved'),
          csvCell(p.check_in_time ? 'Yes' : 'No'),
          csvCell(new Date(p.timestamp).toISOString()),
          ...customFields.map(f => csvCell(fieldMap[p.user_id]?.[f.id] || ''))
        ];
        csvRows.push(row.join(','));
      }

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="event_${event.id}_roster.csv"`);
      res.send(csvRows.join('\n'));
    } catch (e) {
      res.status(500).send('Failed to generate export');
    }
  });

  app.get('/api/guild/:guildId/event-templates', requireGuildAccess, async (req, res) => {
    try {
      const { getTemplates } = await loadEventsDb();
      const templates = await getTemplates(req.params.guildId);
      res.json(templates);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch templates' });
    }
  });

  app.post('/api/guild/:guildId/event-templates', requireGuildAccess, async (req, res) => {
    try {
      const { saveTemplate } = await loadEventsDb();
      const { randomUUID } = await import('crypto');
      // Always a new id: an id from the client could belong to another server.
      const templateData = {
        id: randomUUID(),
        guild_id: req.params.guildId,
        name: req.body.name || 'New Template',
        roles: req.body.roles || [],
        layout_config: req.body.layout_config || {},
        created_by: req.user.userId
      };
      await saveTemplate(templateData);
      res.json({ success: true, id: templateData.id });
    } catch (e) {
      res.status(500).json({ error: 'Failed to save template' });
    }
  });

  app.put('/api/guild/:guildId/event-templates/:templateId', requireGuildAccess, async (req, res) => {
    try {
      const { getTemplate, saveTemplate } = await loadEventsDb();
      const existing = await getTemplate(req.params.templateId);
      if (!existing || String(existing.guild_id) !== String(req.params.guildId)) {
        return res.status(404).json({ error: 'Template not found' });
      }
      await saveTemplate({
        id: req.params.templateId,
        guild_id: req.params.guildId,
        name: req.body.name || existing.name,
        roles: req.body.roles !== undefined ? req.body.roles : existing.roles,
        layout_config: req.body.layout_config || existing.layout_config || {},
        created_by: existing.created_by || req.user.userId
      });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to update template' });
    }
  });

  app.delete('/api/guild/:guildId/event-templates/:templateId', requireGuildAccess, async (req, res) => {
    try {
      const changed = await memoryRun(`DELETE FROM event_templates WHERE id = ? AND guild_id = ?`, [req.params.templateId, req.params.guildId]);
      if (changedNothing(changed)) return res.status(404).json({ error: 'Template not found' });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Failed to delete template' });
    }
  });


  app.get('/messages', async (req, res) => {
    const messagesPath = path.join(__dirname, 'public', 'messages.html');
    let html = await readCachedTextFile(messagesPath);
    html = bustAssetCache(html);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });

  app.get('/home', (req, res) => {
    sendIndexHtml(res, req);
  });

  app.get('/codes', (req, res) => {
    sendIndexHtml(res, req);
  });

  // TOUR-1: legacy /tournaments?eventId=... deep links (bot, ads, bookmarks)
  // open that tournament's bracket. The bare /tournaments URL renders the
  // Events page with its Tournaments segment selected.
  app.get('/tournaments', (req, res) => {
    const eventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
    if (eventId) return res.redirect(302, `/tournament/${encodeURIComponent(eventId)}`);
    sendIndexHtml(res, req);
  });

  app.get('/codes.html', (req, res) => {
    res.redirect(301, '/codes');
  });

  // SH3: destination aliases (/home, /events, /chat, /me) redirect to their
  // real pages. The map lives in public/js/route-redirects.js and is shared
  // with the SPA router. /wiki-mobile is registered beside the wiki routes.
  for (const { from, to, status } of SERVER_PAGE_REDIRECTS) {
    if (from === '/wiki-mobile') continue;
    app.get(from, (req, res) => res.redirect(status, to + querySuffix(req)));
  }

  app.get(['/guild/:guildId', '/guild-overview/:guildId'], async (req, res) => {
    const guildPath = path.join(__dirname, 'public', 'guild-overview.html');
    let html = await readCachedTextFile(guildPath);
    html = bustAssetCache(html);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });

  app.get('/roster/:eventId', async (req, res) => {
    const rosterPath = path.join(__dirname, 'public', 'roster.html');
    let html = await readCachedTextFile(rosterPath);
    html = bustAssetCache(html);
    const adsEnabled = await getAdsEnabled();
    html = injectAdsenseScript(html, {
      enabled: adsEnabled,
      reqPath: req.path,
      query: req.query,
      htmlName: 'roster.html'
    });
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });


  app.get('/tournament/:eventId', async (req, res) => {
    const tourneyPath = path.join(__dirname, 'public', 'tournament.html');
    let html = await readCachedTextFile(tourneyPath);
    html = bustAssetCache(html);
    const adsEnabled = await getAdsEnabled();
    html = injectAdsenseScript(html, {
      enabled: adsEnabled,
      reqPath: req.path,
      query: req.query,
      htmlName: 'tournament.html'
    });
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.type('html').send(html);
  });

  // How the tournament page names a person: "Game name (Discord name)".
  function tournamentPersonName(uid, discordUsersMap, participants) {
    const cached = discordUsersMap.get(String(uid));
    if (cached) {
      const label = cached.ign && cached.ign !== cached.username
        ? `${cached.ign} (${cached.username})`
        : (cached.username || `User ${uid}`);
      return { discordName: cached.username, ign: cached.ign, label };
    }
    const participant = participants.find(p => String(p.user_id) === String(uid));
    const discordName = participant?.username || `User ${uid}`;
    return { discordName, ign: discordName, label: discordName };
  }

  async function checkCanManageEvent(user, event, judges = []) {
    if (!user || !user.userId || !event) return false;

    const userId = String(user.userId);
    const botOwnerId = String(OWNER_ID);

    if (userId === botOwnerId || user.role === 'owner') return true;

    if (event.leader_id && userId === String(event.leader_id)) return true;

    const judgeList = (judges || []).map(String);
    if (judgeList.includes(userId)) return true;

    if (event.guild_id) {
      return (await verifyGuildAdminLive(user, String(event.guild_id))) === 'ok';
    }

    return false;
  }

  app.get('/api/tournaments', optionalAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    try {
      const { getEvents, getParticipants, getTournamentMatches } = await loadEventsDb();
      const scope = await resolveEventGuildScope(req.user);
      const onlyTournaments = (list) => list.filter(e => e.event_type === 'tournament' && eventInScope(scope, e));
      let allEvents = await getEvents();
      let tournaments = onlyTournaments(allEvents);

      // A fresh web replica can start before the GitHub restore finishes.
      // Self-heal by pulling the structured snapshot once when empty.
      if (tournaments.length === 0 && !allEvents.some(e => e.event_type === 'tournament')) {
        try {
          const { pullFromGithubIfStale } = await import('../database/githubDbSync.js');
          const pulled = await pullFromGithubIfStale(60000);
          if (pulled && pulled.success) {
            allEvents = await getEvents();
            tournaments = onlyTournaments(allEvents);
          }
        } catch {}
      }

      const { pooledMap } = await import('../utils/bounded.js');
      const result = await pooledMap(tournaments, async t => {
        let participantCount = 0;
        let matchCount = 0;
        let running = false;
        let mine = null;
        try {
          const parts = await getParticipants(t.id);
          participantCount = turnoutSummary(parts).approved;
          const viewerId = req.user?.userId ? String(req.user.userId) : '';
          mine = viewerId ? parts.find(p => String(p.user_id) === viewerId) || null : null;
          const matches = await getTournamentMatches(t.id);
          matchCount = matches.length;
          // Stored as "published" until it ends; every client shows this as live.
          running = t.status === 'published' && isBracketStartedFromMatches(matches);
        } catch {}
        return {
          id: t.id,
          guild_id: t.guild_id || null,
          title: t.title,
          description: t.description,
          event_type: t.event_type || 'tournament',
          tournament_format: t.tournament_format || '1v1',
          team_mode: t.team_mode === 'fixed' ? 'fixed' : 'random',
          placement_mode: t.placement_mode || 'podium_only',
          max_lives: t.max_lives ? parseInt(t.max_lives, 10) : 1,
          reward: t.reward,
          status: running ? 'in_progress' : t.status,
          start_time: t.start_time || t.timestamp,
          end_time: t.end_time,
          reg_close_time: t.reg_close_time || null,
          banner_url: t.banner_url,
          leader_id: t.leader_id,
          participant_count: participantCount,
          match_count: matchCount,
          my_registration: mine ? { status: mine.status, approval_status: mine.approval_status || 'approved' } : null,
          winners: t.winners || [],
          podium: t.podium || {}
        };
      }, 8);
      result.sort((a, b) => (b.start_time || 0) - (a.start_time || 0));
      res.json(result);
    } catch (err) {
      console.error('Error fetching tournaments:', err);
      res.status(500).json({ error: 'Failed to fetch tournaments' });
    }
  });

  app.get('/api/tournament/:eventId', optionalAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    try {
      const { getParticipants, getTournamentJudges, getTournamentMatches, getDiscordUsersMap, getEvents } = await loadEventsDb();
      let targetEventId = req.params.eventId;
      if (targetEventId === 'active' || targetEventId === 'latest') {
        const allEvents = await getEvents();
        const scope = await resolveEventGuildScope(req.user);
        const tournaments = allEvents.filter(e => e.event_type === 'tournament' && eventInScope(scope, e));
        const active = tournaments.find(t => t.status === 'in_progress' || t.status === 'open' || t.status === 'published')
          || [...tournaments].sort((a, b) => (b.start_time || b.timestamp || 0) - (a.start_time || a.timestamp || 0))[0];
        if (active) {
          targetEventId = active.id;
        }
      }
      const event = await getEventWithPullRecovery(targetEventId);
      if (!event || event.event_type !== 'tournament') return res.status(404).json({ error: 'Tournament not found' });

      const matches = await getTournamentMatches(targetEventId);


      const maxMatchTs = matches.reduce((max, m) => Math.max(max, m.updated_at || m.created_at || 0), 0);
      const participants = await getParticipants(targetEventId);
      const judges = await getTournamentJudges(targetEventId);
      const viewerId = req.user?.userId ? String(req.user.userId) : null;
      const myParticipant = viewerId
        ? participants.find(p => String(p.user_id) === viewerId) || null
        : null;
      const rosterSig = crypto.createHash('sha1')
        .update(participants.map(p => `${p.user_id}:${p.status}:${p.approval_status || ''}:${p.checked_in ?? 1}:${p.is_healer || 0}:${p.role_confirmed || 0}:${p.team_id || ''}:${p.final_placement || 0}`).sort().join('|'))
        .update('#' + (judges || []).map(String).sort().join(','))
        .digest('hex')
        .slice(0, 12);
      // The response is personal, so the tag covers who is asking and their
      // sign-up; otherwise a 304 could keep an outdated "Sign up" button.
      const viewerTag = viewerId
        ? `${viewerId}-${myParticipant ? `${myParticipant.status || ''}-${myParticipant.approval_status || ''}` : 'none'}`
        : 'guest';
      const etag = `W/"t-${event.id}-${event.updated_at || event.timestamp}-${matches.length}-${maxMatchTs}-${rosterSig}-${viewerTag}"`;
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

      const userId = req.user ? req.user.userId : null;
      const canManage = await checkCanManageEvent(req.user, event, judges);


      const allPlayerKeys = matches.flatMap(m => [...(m.player_ids || []), m.winner_id].filter(Boolean));
      const rawUserIds = new Set([
        ...participants.map(p => p.user_id),
        ...judges,
        event.leader_id,
        ...allPlayerKeys.map(k => {
          if (!k || String(k).startsWith('BYE')) return null;
          const parts = String(k).split('§');
          return parts.length === 3 ? parts[0] : (/^\d{17,20}$/.test(k) ? k : null);
        }).filter(Boolean)
      ].filter(Boolean));


      const discordUsersMap = await getDiscordUsersMap([...rawUserIds]);


      const resolveUserId = (uid) => tournamentPersonName(uid, discordUsersMap, participants);


      function parsePlayerKey(key) {
        if (!key) return { key: '', userId: null, discordName: '', ign: '', isBye: false, label: '' };
        const keyStr = String(key);
        if (keyStr.startsWith('BYE')) return { key: keyStr, userId: null, discordName: 'BYE', ign: 'BYE', isBye: true, label: 'BYE (Auto-Advance)' };
        if (keyStr.includes('|')) {
          const members = keyStr.split('|').map(part => parsePlayerKey(part.trim()));
          return {
            key: keyStr,
            userId: null,
            discordName: '',
            ign: '',
            isBye: false,
            members,
            label: members.map(m => m.label).join(' + ')
          };
        }

        const parts = keyStr.split('§');
        if (parts.length === 3) {
          const [uid, discord, ign] = parts;

          const cached = discordUsersMap.get(uid);
          const freshIgn = (cached?.ign && cached.ign !== '') ? cached.ign : ign;
          const freshDiscord = (cached?.username && cached.username !== '') ? cached.username : discord;
          const label = freshIgn && freshIgn !== freshDiscord ? `${freshIgn} (${freshDiscord})` : freshDiscord;
          return { key: keyStr, userId: uid, discordName: freshDiscord, ign: freshIgn, isBye: false, label };
        }


        if (/^\d{17,20}$/.test(keyStr)) {
          const resolved = resolveUserId(keyStr);
          return { key: keyStr, userId: keyStr, discordName: resolved.discordName, ign: resolved.ign, isBye: false, label: resolved.label };
        }

        return { key: keyStr, userId: null, discordName: keyStr, ign: keyStr, isBye: false, label: keyStr };
      }


      const pStats = new Map();
      for (const p of participants) {
        pStats.set(String(p.user_id), { wins: 0, losses: 0 });
      }
      const expandKeyUids = (k) => String(k).split('|').map(part => part.trim().split('§')[0]).filter(uid => uid && !uid.startsWith('BYE'));
      for (const m of matches) {
        if (m.status !== 'completed' || !m.winner_id) continue;
        const winnerUids = expandKeyUids(m.winner_id);
        const playerUids = (m.player_ids || []).flatMap(k => expandKeyUids(k));
        const winnerSet = new Set(winnerUids);
        for (const wUid of winnerUids) {
          if (pStats.has(wUid)) pStats.get(wUid).wins += 1;
        }
        for (const pUid of playerUids) {
          if (!winnerSet.has(pUid) && pStats.has(pUid)) {
            pStats.get(pUid).losses += 1;
          }
        }
      }


      const enrichedParticipants = participants.map(p => {
        const cached = discordUsersMap.get(String(p.user_id));
        const ign = (cached?.ign && cached.ign !== '') ? cached.ign : p.username;
        const display = ign !== p.username ? `${ign} (${p.username})` : p.username;
        const uid = (cached?.game_uid || '').trim();
        const stats = pStats.get(String(p.user_id)) || { wins: 0, losses: 0 };
        // Game UID is personal: only event staff and the player themself see it.
        const maySeeUid = canManage || (viewerId && String(p.user_id) === String(viewerId));
        return {
          user_id: p.user_id,
          username: p.username,
          ign,
          display,
          uid: maySeeUid && /^\d{10}$/.test(uid) ? uid : null,
          status: p.status,
          approval_status: p.approval_status || 'approved',
          is_healer: effectiveHealerFlag(p),
          checked_in: (p.checked_in === undefined || p.checked_in === null) ? 1 : p.checked_in,
          role_confirmed: p.role_confirmed ? 1 : 0,
          team_id: p.team_id || '',
          check_in_time: p.check_in_time,
          final_placement: p.final_placement || 0,
          wins: stats.wins,
          losses: stats.losses
        };
      });




      enrichedParticipants.sort((a, b) => {
        if (a.final_placement > 0 && b.final_placement > 0) return a.final_placement - b.final_placement;
        if (a.final_placement > 0) return -1;
        if (b.final_placement > 0) return 1;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return a.losses - b.losses;
      });


      const enrichedMatches = matches.map(m => ({
        ...m,
        players: (m.player_ids || []).map(parsePlayerKey),
        winner: m.winner_id ? parsePlayerKey(m.winner_id) : null
      }));


      let rawPodium = {};
      try {
        rawPodium = typeof event.podium_json === 'string' ? JSON.parse(event.podium_json || '{}') : (event.podium || {});
      } catch {}

      const cleanPodium = {};
      for (const [rank, val] of Object.entries(rawPodium)) {
        if (val) {
          const lbl = parsePlayerKey(val).label;
          cleanPodium[rank] = lbl;
          if (rank === '1st') cleanPodium['1'] = lbl;
          if (rank === '2nd') cleanPodium['2'] = lbl;
          if (rank === '3rd') cleanPodium['3'] = lbl;
          if (rank === '1') cleanPodium['1st'] = lbl;
          if (rank === '2') cleanPodium['2nd'] = lbl;
          if (rank === '3') cleanPodium['3rd'] = lbl;
        }
      }


      const enrichedJudges = (judges || []).map(jId => parsePlayerKey(jId).label);


      const leaderDisplay = parsePlayerKey(event.leader_id).label;

      const isOwner = Boolean(userId && (String(userId) === String(OWNER_ID) || (req.user && req.user.role === 'owner')));

      const { getRoleAuditLogs, getEventAuditLogs } = await loadEventsDb();
      const auditLogs = canManage ? await getRoleAuditLogs(targetEventId) : [];
      let actionLogs = [];
      if (canManage && typeof getEventAuditLogs === 'function') {
        try { actionLogs = (await getEventAuditLogs(targetEventId)) || []; } catch { actionLogs = []; }
      }

      // The shared editor lives under Manage > Events, which only server admins of
      // this guild (and the bot owner) can open; judges and creators manage here.
      const canOpenEditor = canOpenManage(req.user, event.guild_id);
      res.json({
        canManage,
        my_registration: myParticipant ? {
          status: myParticipant.status,
          approval_status: myParticipant.approval_status || 'approved'
        } : null,
        canOpenEditor,
        isOwner,
        event: {
          id: event.id,
          guild_id: event.guild_id,
          title: event.title,
          description: event.description,
          event_type: event.event_type,
          tournament_format: event.tournament_format || '1v1',
          team_mode: event.team_mode === 'fixed' ? 'fixed' : 'random',
          placement_mode: event.placement_mode || 'podium_only',
          max_lives: event.max_lives ? parseInt(event.max_lives, 10) : 1,
          reward: event.reward,
          status: event.status,
          start_time: event.start_time || event.timestamp,
          reg_close_time: event.reg_close_time || null,
          banner_url: event.banner_url,
          leader_id: event.leader_id,
          leader_display: leaderDisplay,
          podium: cleanPodium,
          winners: event.winners || []
        },
        participants: enrichedParticipants,
        judges: enrichedJudges,
        ...(canManage ? { judge_ids: (judges || []).map(String) } : {}),
        matches: enrichedMatches,
        audit_logs: canManage ? auditLogs : [],
        action_logs: canManage ? actionLogs : []
      });
    } catch (err) {
      console.error('Error fetching tournament API:', err);
      res.status(500).json({ error: 'Failed to fetch tournament' });
    }
  });

  app.post('/api/tournament/:eventId/3v3/confirm-roles', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { getTournamentJudges, getParticipants, upsertParticipant, logRoleChange, getRoleAuditLogs } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });
      if (event.event_type !== 'tournament') return res.status(400).json({ error: 'Event is not a tournament.' });
      if ((event.tournament_format || '') !== '3v3') return res.status(400).json({ error: 'Roles panel is only for 3v3 tournaments.' });
      if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
        return res.status(409).json({ error: 'This tournament is completed or cancelled and can no longer be edited.' });
      }

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to manage roles.' });
      }

      const ALLOWED_PARTICIPANT_STATUSES = new Set(['accepted', 'waitlist', 'tentative', 'declined', 'absent', 'late']);
      if (!Array.isArray(req.body?.participants)) {
        return res.status(400).json({ error: 'The list of players is missing. Nothing was saved.' });
      }
      const updates = req.body.participants;
      const changedBy = req.user ? (req.user.username || req.user.userId) : 'Host/Admin';
      const existing = await getParticipants(req.params.eventId);

      for (const p of updates) {
        if (!p || !p.user_id) continue;
        const currentP = existing.find(x => String(x.user_id) === String(p.user_id));
        if (!currentP) continue; // never create ghost participants from role saves
        if (p.status !== undefined && !ALLOWED_PARTICIPANT_STATUSES.has(p.status)) {
          return res.status(400).json({ error: `Invalid participant status: ${p.status}` });
        }
        const origHealer = effectiveHealerFlag(currentP);
        const newHealer = p.is_healer ? 1 : 0;

        if (origHealer !== newHealer) {
          await logRoleChange(req.params.eventId, String(p.user_id), origHealer ? 'Healer' : 'Non-Healer', newHealer ? 'Healer' : 'Non-Healer', changedBy);
        }

        await upsertParticipant({
          event_id: req.params.eventId,
          user_id: String(p.user_id),
          username: p.username || currentP.username || 'User',
          status: p.status !== undefined ? p.status : currentP.status,
          role_selected: currentP.role_selected || null,
          approval_status: currentP.approval_status || 'approved',
          team_id: p.team_id !== undefined ? (p.team_id || null) : (currentP.team_id || null),
          is_healer: newHealer,
          role_confirmed: 1,
          checked_in: p.checked_in !== undefined ? (p.checked_in ? 1 : 0) : (currentP.checked_in ?? 1)
        });
      }

      res.json({ success: true, audit_logs: await getRoleAuditLogs(req.params.eventId) });
    } catch (err) {
      console.error('Error confirming 3v3 roles:', err);
      res.status(500).json({ error: 'Failed to confirm 3v3 roles' });
    }
  });

  app.post('/api/tournament/:eventId/3v3/generate-teams', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { getTournamentJudges, getParticipants, getTournamentMatches, updateParticipantStatus, updateEvent, clearTournamentMatches, createTournamentMatch } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });
      if ((event.tournament_format || '') !== '3v3') return res.status(400).json({ error: 'Team generation is only for 3v3 tournaments.' });
      if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
        return res.status(409).json({ error: 'This tournament is completed or cancelled. Use Restart to reset it first.' });
      }

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to generate 3v3 teams.' });
      }

      const existingMatches = await getTournamentMatches(req.params.eventId);
      const hasSelectedWinners = (existingMatches || []).some(m => m.status === 'completed' && !(m.player_ids || []).some(p => String(p).includes('BYE')));
      if (hasSelectedWinners) {
        return res.status(400).json({ error: 'Matches are already in progress with winners declared. Use "Restart" to reset the bracket first.' });
      }

      const { generateBalanced3v3Teams, groupFixed3v3Teams, syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const participants = await getParticipants(req.params.eventId);
      const teamMode = event.team_mode === 'fixed' ? 'fixed' : 'random';

      // No warning/preview step: formation guarantees at most 1 healer per
      // team and complete teams only. Illegal groups are simply not fielded.
      let teamResult;
      if (teamMode === 'fixed') {
        teamResult = groupFixed3v3Teams(participants);
        if (teamResult.teams.length === 0) {
          return res.status(400).json({ error: 'No complete fixed teams yet — each team needs exactly 3 checked-in players sharing a team name, with at most 1 healer.' });
        }
      } else {
        teamResult = generateBalanced3v3Teams(participants);
        if (teamResult.teams.length === 0) {
          return res.status(400).json({ error: 'Not enough eligible players to form a 3v3 team (need at least 3 checked-in registered players).' });
        }
      }

      for (const p of (participants || []).filter(x => x.status === 'tentative')) {
        await updateParticipantStatus(req.params.eventId, p.user_id, 'absent');
      }

      await clearTournamentMatches(req.params.eventId);
      await updateEvent(req.params.eventId, { podium_json: '{}', winners_json: '[]', status: 'published' });
      const BYE = 'BYE§BYE§BYE (Auto-Advance)';
      let matchNum = 1;
      const teamEntities = [...teamResult.teams]
        .sort((a, b) => b.healer_count - a.healer_count)
        .map(t => t.compound_id);

      for (let i = 0; i < teamEntities.length; i += 2) {
        const t1 = teamEntities[i];
        const t2 = teamEntities[i + 1] || null;
        if (!t2) {
          await createTournamentMatch({
            id: `match_${req.params.eventId}_1_${matchNum}`,
            event_id: req.params.eventId,
            match_number: matchNum,
            round: 1,
            player_ids: [t1, BYE],
            winner_id: t1,
            status: 'completed',
            declared_by: 'System (BYE)'
          });
        } else {
          await createTournamentMatch({
            id: `match_${req.params.eventId}_1_${matchNum}`,
            event_id: req.params.eventId,
            match_number: matchNum,
            round: 1,
            player_ids: [t1, t2],
            status: 'pending'
          });
        }
        matchNum++;
      }

      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, req.params.eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({
        success: true,
        preview_only: false,
        team_mode: teamMode,
        teams: teamResult.teams,
        unassigned: teamResult.unassigned
      });
    } catch (err) {
      console.error('Error generating 3v3 teams:', err);
      res.status(500).json({ error: 'Failed to generate 3v3 teams' });
    }
  });

  app.post('/api/tournament/:eventId/generate-matches', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { getTournamentJudges } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to manage matches. Only the event creator, assigned judges, server admins, or the bot owner can.' });
      }

      const { generateInitialTournamentMatches } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await generateInitialTournamentMatches(botClient, req.params.eventId);
      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error('Error generating matches:', err);
      res.status(500).json({ error: 'Failed to generate matches' });
    }
  });

  app.post('/api/tournament/:eventId/declare-winner', optionalAuth, requireSignedIn, async (req, res) => {
    const _t0 = Date.now();
    try {
      const { matchId, skipCooldown } = req.body || {};
      const winnerId = (req.body && (req.body.winnerId || req.body.winnerKey));
      if (!matchId || !winnerId) return res.status(400).json({ error: 'matchId and winnerId required' });

      const { getTournamentJudges, getTournamentMatches } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to declare match winners. Only the event creator, assigned judges, server admins, or the bot owner can.' });
      }


      const matches = await getTournamentMatches(req.params.eventId);
      const matchObj = matches.find(m => m.id === matchId);
      if (!matchObj) return res.status(404).json({ error: 'Match not found' });
      if (['completed', 'cancelled', 'deleted'].includes(event.status)) {
        return res.status(409).json({ error: 'This tournament is completed or cancelled.' });
      }
      if (!(matchObj.player_ids || []).includes(winnerId)) return res.status(400).json({ error: 'Winner is not a competitor in this match.' });
      if (matchObj.status === 'completed') return res.status(400).json({ error: 'Match already completed. Use Re-open match to change the result.' });
      if (matchObj.status === 'cancelled') return res.status(400).json({ error: 'Cannot declare a winner on a cancelled match. Re-open it first.' });
      if (matchObj.cooldown_until && matchObj.cooldown_until > Date.now() && !skipCooldown) {
        const remMs = matchObj.cooldown_until - Date.now();
        const remMin = Math.floor(remMs / 60000);
        const remSec = Math.floor((remMs % 60000) / 1000);
        return res.status(400).json({
          error: `⏱️ Match is in mandatory preparation cooldown (${remMin}m ${remSec}s remaining). Use 'Skip Cooldown' if both competitors are ready.`,
          cooldown_until: matchObj.cooldown_until
        });
      }

      const { setAndAdvanceMatchWinner } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await setAndAdvanceMatchWinner(botClient, req.params.eventId, matchId, winnerId, declaredBy);

      const elapsed = Date.now() - _t0;
      if (elapsed > 500) console.warn(`[Perf] declare-winner slow: ${elapsed}ms (event=${req.params.eventId} match=${matchId})`);
      else console.log(`[Perf] declare-winner: ${elapsed}ms (event=${req.params.eventId})`);

      if (result && result.error) return res.status(400).json({ error: result.error });
      res.json({ success: true });
    } catch (err) {
      console.error(`[Perf] declare-winner failed after ${Date.now() - _t0}ms:`, err.message);
      res.status(500).json({ error: 'Failed to declare winner' });
    }
  });

  app.post('/api/tournament/:eventId/skip-cooldown', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { matchId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getTournamentJudges, getTournamentMatches, updateMatchCooldown } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to skip cooldowns. Only the event creator, assigned judges, server admins, or the bot owner can.' });
      }

      const matches = await getTournamentMatches(req.params.eventId);
      if (!(matches || []).some(m => m.id === matchId)) {
        return res.status(404).json({ error: 'Match not found' });
      }

      await updateMatchCooldown(matchId, 0, req.params.eventId);

      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, req.params.eventId).catch(err => console.error('❌ Async Discord sync error:', err));

      res.json({ success: true });
    } catch (err) {
      console.error('Error skipping cooldown:', err);
      res.status(500).json({ error: 'Failed to skip cooldown' });
    }
  });

  app.post('/api/tournament/:eventId/cancel-match', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { matchId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getTournamentJudges, logEventAction } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to cancel matches. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      const { cancelTournamentMatchById } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await cancelTournamentMatchById(botClient, req.params.eventId, matchId, declaredBy);
      if (result && result.error) return res.status(400).json({ error: result.error });
      if (typeof logEventAction === 'function') {
        try {
          const reason = String(req.body?.reason || '').trim().slice(0, 200);
          logEventAction(req.params.eventId, { id: req.user?.userId, name: declaredBy }, 'no_contest',
            `Marked ${matchId} no contest${reason ? `: ${reason}` : ''}`);
        } catch {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error cancelling match:', err);
      res.status(500).json({ error: 'Failed to cancel match' });
    }
  });

  app.post('/api/tournament/:eventId/end', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { getTournamentJudges, logEventAction } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to end this tournament. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      const { endTournament } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await endTournament(botClient, req.params.eventId);
      if (result && result.error) return res.status(400).json({ error: result.error });
      if (typeof logEventAction === 'function') {
        try {
          logEventAction(req.params.eventId, { id: req.user?.userId, name: req.user?.username || 'Judge / Host' },
            'end', 'Ended the tournament and locked unfinished matches');
        } catch {}
      }
      res.json({ success: true, podium: result.podium });
    } catch (err) {
      console.error('Error ending tournament:', err);
      res.status(500).json({ error: 'Failed to end tournament' });
    }
  });

  app.post('/api/tournament/:eventId/restart', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { targetRound = 'all' } = req.body || {};
      const { getTournamentJudges, logEventAction } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to restart tournament rounds. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      const { restartTournamentRound } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const result = await restartTournamentRound(botClient, req.params.eventId, targetRound);
      if (result && result.error) return res.status(400).json({ error: result.error });
      if (typeof logEventAction === 'function') {
        try {
          const scope = targetRound === 'all' || targetRound === 'clear' || targetRound === 'blank'
            ? 'whole tournament'
            : `round ${targetRound}`;
          logEventAction(req.params.eventId, { id: req.user?.userId, name: req.user?.username || 'Judge / Host' },
            'restart', `Restarted from ${scope}`);
        } catch {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error restarting tournament round:', err);
      res.status(500).json({ error: 'Failed to restart tournament round' });
    }
  });

  app.post('/api/tournament/:eventId/reopen-match', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { matchId, newWinnerId } = req.body || {};
      if (!matchId) return res.status(400).json({ error: 'matchId required' });

      const { getTournamentJudges, logEventAction } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to re-open or change match winners. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      const { reopenOrChangeMatchWinner } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      const declaredBy = req.user ? req.user.username : 'Judge / Host';
      const result = await reopenOrChangeMatchWinner(botClient, req.params.eventId, matchId, newWinnerId, declaredBy);
      if (result && result.error) return res.status(400).json({ error: result.error });
      if (typeof logEventAction === 'function') {
        try {
          logEventAction(req.params.eventId, { id: req.user?.userId, name: declaredBy },
            newWinnerId ? 'change_winner' : 'reopen',
            newWinnerId ? `Changed ${matchId} winner to ${newWinnerId}` : `Re-opened ${matchId} and cleared its result`);
        } catch {}
      }
      res.json({ success: true });
    } catch (err) {
      console.error('Error re-opening match:', err);
      res.status(500).json({ error: 'Failed to re-open match' });
    }
  });

  app.post('/api/tournament/:eventId/judges', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { targetUserId } = req.body || {};
      const cleanUserId = String(targetUserId || '').replace(/[^0-9]/g, '');
      if (!cleanUserId) return res.status(400).json({ error: 'Valid User ID required' });

      const { getEvent, getTournamentJudges, addTournamentJudge } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to assign judges. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      const userId = req.user ? req.user.userId : null;
      await addTournamentJudge(req.params.eventId, cleanUserId, userId || 'Host/Admin');
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, req.params.eventId).catch(err => console.error('❌ Async Discord sync error:', err));
      res.json({ success: true });
    } catch (err) {
      console.error('Error adding judge:', err);
      res.status(500).json({ error: 'Failed to add judge' });
    }
  });

  app.delete('/api/tournament/:eventId/judges/:judgeUserId', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const { judgeUserId } = req.params;
      const { getTournamentJudges, removeTournamentJudge, getDiscordUsersMap, getParticipants } = await loadEventsDb();
      const event = await getEventWithPullRecovery(req.params.eventId);
      if (!event) return res.status(404).json({ error: 'Tournament not found' });

      const judges = await getTournamentJudges(req.params.eventId);
      if (!(await checkCanManageEvent(req.user, event, judges))) {
        return res.status(403).json({ error: 'You do not have permission to remove judges. Only the event creator, judges, server admins, or the bot owner can.' });
      }

      // Released apps only know the name on the page, not the id.
      let judgeId = judges.map(String).find((id) => id === judgeUserId);
      if (!judgeId) {
        const users = await getDiscordUsersMap(judges.map(String));
        const participants = (await getParticipants(req.params.eventId)) || [];
        const sameName = judges.map(String).filter((id) => tournamentPersonName(id, users, participants).label === judgeUserId);
        if (sameName.length === 1) judgeId = sameName[0];
      }
      if (!judgeId || !(await removeTournamentJudge(req.params.eventId, judgeId))) {
        return res.status(404).json({ error: 'That judge was not found. Reload the page and try again.' });
      }
      const { syncEventDiscordEmbed } = await import('../services/eventSyncService.js');
      const botClient = getClientInstance() || clientInstance;
      syncEventDiscordEmbed(botClient, req.params.eventId).catch(err => console.error('❌ Async Discord sync error:', err));
      res.json({ success: true });
    } catch (err) {
      console.error('Error removing judge:', err);
      res.status(500).json({ error: 'Failed to remove judge' });
    }
  });


  app.get('/api/system/sync-status', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const userId = req.user ? String(req.user.userId) : null;
      const isOwner = userId && (userId === String(OWNER_ID) || req.user.role === 'owner');
      if (!isOwner) return res.status(403).json({ error: 'You do not have permission to do that.' });
      const { getSyncStatus } = await import('../database/turso.js');
      const { getMemorySyncStats } = await import('../database/memoryDb.js');
      res.json({
        process: process.env.IS_WEB === 'true' ? 'moon-web' : 'moon-bot',
        turso: getSyncStatus(),
        memoryDb: getMemorySyncStats(),
        timestamp: Date.now()
      });
    } catch (err) {
      console.error('Error fetching sync status:', err);
      res.status(500).json({ error: 'Failed to get sync status' });
    }
  });


  app.get('/api/system/version', async (req, res) => {
    const adsEnabled = await getAdsEnabled();
    res.json({ version: BUILD_VERSION, adsEnabled, timestamp: Date.now() });
  });

  app.post('/api/system/bump-cache-version', optionalAuth, requireSignedIn, (req, res) => {
    try {
      const userId = req.user ? String(req.user.userId) : null;
      const isOwner = userId && (userId === String(OWNER_ID) || req.user.role === 'owner');

      if (!isOwner) {
        return res.status(403).json({ error: 'Only the bot owner can update the web cache version.' });
      }

      const newVersion = bumpAppCacheVersion();
      res.json({
        success: true,
        version: newVersion,
        message: `🚀 Web cache version bumped to ${newVersion}! All connected client browsers will automatically reload.`
      });
    } catch (err) {
      console.error('Error bumping web cache version:', err);
      res.status(500).json({ error: 'Failed to bump web cache version' });
    }
  });

  app.get('/api/admin/db-health', optionalAuth, requireSignedIn, async (req, res) => {
    try {
      const userId = req.user ? req.user.userId : null;
      const isOwner = userId && (req.user.role === 'owner' || String(userId) === String(OWNER_ID));
      if (!isOwner) return res.status(403).json({ error: 'You do not have permission to do that.' });

      const { getDbMode, getMonthlyWriteCount } = await import('../database/turso.js');

      const tables = ['events', 'event_participants', 'tournament_matches', 'tournament_judges', 'discord_users', 'profiles'];
      const counts = {};

      for (const t of tables) {
        try {
          const row = await memoryGet(`SELECT COUNT(*) as cnt FROM ${t}`);
          counts[t] = row ? row.cnt : 0;
        } catch (e) {
          counts[t] = `Error: ${e.message}`;
        }
      }

      res.json({
        dbMode: getDbMode(),
        tursoConfigured: Boolean(process.env.TURSO_MEMORY_DATABASE_URL),
        embeddedReplicaActive: process.env.IS_WEB !== 'true' && Boolean(process.env.TURSO_MEMORY_DATABASE_URL),
        monthlyWriteCount: getMonthlyWriteCount(),
        tableRowCounts: counts,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error fetching DB health:', err);
      res.status(500).json({ error: 'Failed to check DB health' });
    }
  });




  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/auth')) return next();
    sendIndexHtml(res, req);
  });


  app.use('/api', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}`, status: 404 });
  });

  app.use('/auth', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.status(404).json({ error: `Auth endpoint not found: ${req.method} ${req.originalUrl}`, status: 404 });
  });






  app.use((err, req, res, next) => {
    console.error('[Server Error] Unhandled route error:', err);
    if (res.headersSent) {
      try { res.end(); } catch {  }
      return;
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const wantsJson = req.path.startsWith('/api') || req.path.startsWith('/auth') ||
      String(req.headers.accept || '').includes('application/json');
    if (!wantsJson) {
      res.status(500).type('text').send('Internal server error');
      return;
    }
    res.status(err.status || err.statusCode || 500).json({ error: 'Internal server error' });
  });


  const HOST = '0.0.0.0';

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`⚠️ [Dashboard] Port ${PORT} is already in use. Running without web dashboard on this failover instance.`);
    } else {
      console.error(`❌ [Dashboard] Server error:`, err);
    }
  });



  try {
    const memMb = Math.round(process.memoryUsage().rss / 1048576);
    const limitMb = parseInt(process.env.RENDER_MEMORY_MB || '512', 10);
    if (limitMb <= 512) {
      import('sharp').then(m => {
        try {
          m.default.cache(false);
          m.default.concurrency(1);
          console.log(`[Media] Low-memory mode (limit ${limitMb}MB, boot RSS ${memMb}MB): sharp cache off, concurrency 1`);
        } catch {}
      }).catch(() => {});
    }
  } catch {}

  server.listen(PORT, HOST, () => {
    hydrationComplete = true;
    console.log(`📡 [Dashboard] Production web server listening at http://${HOST}:${PORT}`);



    setTimeout(async () => {
      try {
        const { default: resourceManager } = await import('../utils/resourceManager.js');
        if (resourceManager.isHigh || resourceManager.isEmergency) {
          console.log('[Boot] AI Knowledge auto-index skipped (memory pressure). It runs on demand.');
          return;
        }
      } catch {}
      reindexWikiKnowledge().catch(err => console.warn('[Boot] AI Knowledge auto-index error:', err.message));
    }, 30000);
  });






  getClusterConfig();
  startClusterMonitor();

  // WWM: store-only service; no engine/bundle scheduler to start.
















  let _shuttingDown = false;
  // Stops new requests and gives running ones 3 seconds; open event streams
  // would never end by themselves. The host process waits for this before its
  // last backup, so a request that is still writing is part of it.
  let httpClosed = null;
  const closeHttp = () => {
    if (!httpClosed) {
      try { closeBetaStreams(); } catch {}
      try { closeMessagingHub(); } catch {}
      httpClosed = Promise.race([
        new Promise((resolve) => { server.close(() => resolve()); }),
        new Promise((resolve) => { setTimeout(resolve, 3000); })
      ]).then(() => { server.closeAllConnections?.(); });
    }
    return httpClosed;
  };
  globalThis.__closeDashboardHttp = closeHttp;
  const gracefulShutdown = (signal) => {
    const embedded = Boolean(globalThis.__embeddedDashboard);
    if (_shuttingDown) { if (!embedded) process.exit(0); return; }
    _shuttingDown = true;
    console.log(`[Dashboard] Received ${signal} — closing HTTP server...`);
    try { clearInterval(telemetryTimer); } catch {}
    try { clearInterval(wsHeartbeat); } catch {}
    try { wss?.close(); } catch {}
    shutdownVoice().catch(() => {});
    closeHttp();

    if (!beginShutdown()) return;
    globalThis.__setExitReason?.(`dashboard-signal:${signal}`);

    const cancelHardExit = embedded ? (() => {}) : armHardExit({ delayMs: 30000 });
    const finalize = async () => {
      if (!embedded) {
        // Standalone dashboard: it writes memory.db too, so flush the main
        // DB backup as well as app accounts (it used to flush only accounts).
        try {
          const { stopAppChatBackupScheduler } = await import('../database/appChatGithubSync.js');
          stopAppChatBackupScheduler();
        } catch {}
        await flushAllBeforeExit(`dashboard-${signal}`).catch(() => null);
        return;
      }
      try {
        const { stopAppChatBackupScheduler, flushAppChatOnShutdown } = await import('../database/appChatGithubSync.js');
        stopAppChatBackupScheduler();
        await flushAppChatOnShutdown({ timeoutMs: 18000 });
      } catch {}
      try {
        const { closeAppDb } = await import('../database/appChatDb.js');
        closeAppDb();
      } catch {}
    };
    closeHttp().catch(() => null).then(finalize).finally(() => {
      if (embedded) {
        console.log('[Dashboard] HTTP closed (embedded mode — process exit owned by host process).');
        return;
      }
      cancelHardExit();
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}