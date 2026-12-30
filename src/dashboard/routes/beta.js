


import { EventEmitter } from 'events';
import { ChannelType, PermissionFlagsBits } from '../../utils/discordConstants.js';
import { ensureBetaSchema, betaGet, betaAll, betaRun } from '../../database/betaChatDb.js';
import { authorizeGuildAccess,
  authorizeChannelAccess,
  isBotOwner,
  TEXT_CHANNEL_TYPES,
  fetchGuild } from './betaAuth.js';
import { translate, LANGS } from '../../services/translate.js';
import { checkRateLimit } from '../../utils/rateLimiter.js';
import { isSessionRevoked } from '../../database/appChatDb.js';
import { recordMessageActivity } from '../../services/discordPresence.js';
import { applyBetaCors } from './betaCors.js';

export const bus = new EventEmitter();
const MAX_BETA_STREAMS = 100;
const MAX_BETA_STREAMS_PER_USER = 5;
const MAX_BETA_STREAMS_PER_CHANNEL = 25;
// How often an open channel stream checks that its reader may still read it.
const BETA_STREAM_ACCESS_CHECK_MS = 5 * 60 * 1000;
bus.setMaxListeners(MAX_BETA_STREAMS + 20);

const activeBetaStreams = new Set();
const betaStreamsByUser = new Map();
const betaStreamsByChannel = new Map();
let betaStreamHeartbeat = null;

function ensureBetaStreamHeartbeat() {
  if (betaStreamHeartbeat) return;
  betaStreamHeartbeat = setInterval(() => {
    for (const stream of [...activeBetaStreams]) {
      try { stream.ping(); } catch {}
    }
  }, 15000);
  betaStreamHeartbeat.unref?.();
}

function stopBetaStreamHeartbeatIfIdle() {
  if (activeBetaStreams.size > 0 || !betaStreamHeartbeat) return;
  clearInterval(betaStreamHeartbeat);
  betaStreamHeartbeat = null;
}

export function closeBetaStreams() {
  for (const stream of [...activeBetaStreams]) {
    try { stream.close(); } catch {}
  }
  activeBetaStreams.clear();
  betaStreamsByUser.clear();
  betaStreamsByChannel.clear();
  if (betaStreamHeartbeat) {
    clearInterval(betaStreamHeartbeat);
    betaStreamHeartbeat = null;
  }
}


export const gatewayState = {
  connected: true,
  disconnectedAt: null,
  reconnectedAt: null,
};




const RETENTION_MS = (parseInt(process.env.BETA_MSG_RETENTION_HOURS || '4', 10) || 4) * 60 * 60 * 1000;
const BETA_RETENTION_OFF = process.env.BETA_RETENTION_OFF === '1';


const TEXT_TYPES = TEXT_CHANNEL_TYPES;


const buckets = new Map();
export function resetBetaRateLimits() {
  buckets.clear();
}


const idempotencyCache = new Map();
const IDEMPOTENCY_CACHE_MAX = 1000;
function setIdempotencyEntry(key, entry) {
  idempotencyCache.delete(key);
  idempotencyCache.set(key, entry);
  while (idempotencyCache.size > IDEMPOTENCY_CACHE_MAX) {
    idempotencyCache.delete(idempotencyCache.keys().next().value);
  }
}
export function resetBetaIdempotency() {
  idempotencyCache.clear();
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of idempotencyCache) {
    if (now - v.ts > 5 * 60 * 1000) idempotencyCache.delete(k);
  }
}, 60000).unref?.();
function rateLimited(userId) {
  const now = Date.now();
  const b = buckets.get(userId) || [];
  const fresh = b.filter(t => now - t < 60000);
  fresh.push(now);
  buckets.set(userId, fresh);
  return fresh.length > 15;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) {
    const fresh = v.filter(t => now - t < 60000);
    if (!fresh.length) buckets.delete(k);
    else buckets.set(k, fresh);
  }
}, 60000).unref?.();

async function prune(run, dirty) {
  if (BETA_RETENTION_OFF) return;
  try {
    const r = await run('DELETE FROM beta_discord_messages WHERE created_at < ?', [Date.now() - RETENTION_MS]);
    if (r && r.rowsAffected > 0) { try { dirty && dirty('beta_discord_messages'); } catch {} }
  } catch {}
}

export function rowToMsg(r) {
  return {
    id: typeof r.id === 'bigint' ? Number(r.id) : r.id,
    guild_id: r.guild_id,
    channel_id: r.channel_id,
    message_id: r.message_id,
    author_id: r.author_id,
    username: r.username,
    avatar: r.avatar || null,
    color: r.color || null,
    content: r.content,
    reply_to: r.reply_to ?? null,
    reply_author: r.reply_author || null,
    reply_content: r.reply_content || null,
    created_at: typeof r.created_at === 'bigint' ? Number(r.created_at) : r.created_at,
  };
}

export function key(g, c) { return `${g}:${c}`; }



const BACKFILL_MAX = 2000;
const BACKFILL_TTL_MS = 60 * 60 * 1000;
const backfillAt = new Map();
export function resetBetaBackfill() {
  backfillAt.clear();
}
setInterval(() => {
  const now = Date.now();
  for (const [k, ts] of backfillAt) {
    if (now - ts > BACKFILL_TTL_MS) backfillAt.delete(k);
  }
  while (backfillAt.size > BACKFILL_MAX) {
    const oldest = backfillAt.keys().next().value;
    backfillAt.delete(oldest);
  }
}, 10 * 60 * 1000).unref?.();



const SPAM_WINDOW_MS = 60000;
const SPAM_MAX = 15;
const spamTrack = new Map();
function isSpam(channelId, authorId, msgTime = Date.now()) {
  const k = `${channelId}:${authorId}`;
  let arr = spamTrack.get(k) || [];
  arr = arr.filter(t => Math.abs(msgTime - t) < SPAM_WINDOW_MS);
  arr.push(msgTime);
  spamTrack.set(k, arr);
  if (spamTrack.size > 5000) {

    let n = 0;
    for (const key of spamTrack.keys()) {
      spamTrack.delete(key);
      if (++n >= 500) break;
    }
  }
  return arr.length > SPAM_MAX;
}

export function extractMediaUrls(msg) {
  const urls = [];
  if (!msg) return urls;
  try {
    if (msg.attachments) {
      const atts = typeof msg.attachments.values === 'function'
        ? Array.from(msg.attachments.values())
        : (Array.isArray(msg.attachments) ? msg.attachments : Object.values(msg.attachments));
      for (const a of atts) {
        const u = a?.url || a?.proxyURL;
        if (u && typeof u === 'string' && !urls.includes(u)) urls.push(u);
      }
    }
  } catch {}
  try {
    if (msg.stickers) {
      const stks = typeof msg.stickers.values === 'function'
        ? Array.from(msg.stickers.values())
        : (Array.isArray(msg.stickers) ? msg.stickers : Object.values(msg.stickers));
      for (const s of stks) {
        const u = s?.url || (s?.id ? `https://cdn.discordapp.com/stickers/${s.id}.png` : null);
        if (u && typeof u === 'string' && !urls.includes(u)) urls.push(u);
      }
    }
  } catch {}
  try {
    if (Array.isArray(msg.embeds)) {
      for (const e of msg.embeds) {
        const u = e?.image?.url || e?.video?.url || e?.thumbnail?.url || e?.url;
        if (u && typeof u === 'string' && !urls.includes(u)) {
          if (/\.(png|jpe?g|gif|webp|mp4|webm|mov)(\?[^\s]*)?$/i.test(u) ||
              /cdn\.discordapp\.com\//i.test(u) ||
              /media\.tenor\.com\//i.test(u) ||
              /giphy\.com\//i.test(u)) {
            urls.push(u);
          }
        }
      }
    }
  } catch {}
  return urls;
}




export async function storeDiscordMessage(deps, guildId, channelId, msg, authorOverride, options = {}) {
  let text = String(msg.content || '').trim();
  const mediaUrls = extractMediaUrls(msg);
  if (mediaUrls.length > 0) {
    const missing = mediaUrls.filter(u => !text.includes(u));
    if (missing.length > 0) {
      text = text ? `${text}\n${missing.join('\n')}` : missing.join('\n');
    }
  }
  text = text.slice(0, 2000);
  let author = authorOverride || msg.author || {};
  let username = author.username || author.displayName;
  let avatarOverride = null;
  let resolvedAuthor = false;
  const client = botClient(deps);
  const botUserId = client?.user?.id ? String(client.user.id) : '';
  if (!authorOverride) {
    const webhookId = msg.webhookId ? String(msg.webhookId) : '';
    const applicationId = msg.applicationId ? String(msg.applicationId) : '';
    const ownedWebhook = Boolean(webhookId && ownedWebhookIds.has(webhookId));
    const appApplication = Boolean(applicationId && botUserId && applicationId === botUserId);
    const botAuthor = Boolean(botUserId && String(msg.author?.id) === botUserId);
    const appAuthored = ownedWebhook || appApplication || botAuthor;
    if (appAuthored) {
      const fb = text.match(/^\*\*(.+?)\:\*\*\s+([\s\S]+)$/);
      if (fb) {
        username = fb[1].trim();
        text = fb[2].trim().slice(0, 2000);
        author = { ...(author || {}), username };
      } else if (!username && webhookId) {
        username = 'Member';
      }
      const mem = username ? await memberByName(deps, guildId, username) : null;
      if (mem) {
        author = { ...author, id: mem.id, username };
        resolvedAuthor = true;
        try { avatarOverride = mem.displayAvatarURL({ size: 64 }); } catch {}
      }
    }
  }
  if (!text) return null;
  if (!username) username = 'Member';
  text = (await resolveMentions(deps, guildId, text)).slice(0, 2000);
  if (!text) return null;

  const created = msg.createdTimestamp || Date.now();
  if (isSpam(channelId, String(author.id || author.userId || 'unknown'), created)) {
    return null;
  }

  let avatar = null;
  try { avatar = avatarOverride || (author.displayAvatarURL ? author.displayAvatarURL({ size: 64 }) : (author.avatar || null)); } catch {}
  let color = null;
  try { color = msg.member?.displayHexColor && msg.member.displayHexColor !== '#000000' ? msg.member.displayHexColor : null; } catch {}
  const replyTo = msg.reference?.messageId || msg.messageReference?.messageId || authorOverride?.replyTo || null;
  const mid = String(msg.id || `${author.id || 'x'}-${created}`);

  const explicitAuthor = Boolean(authorOverride);
  const botAuthorId = String(msg.author?.id || '');
  const webhookAuthorId = String(msg.webhookId || '');
  try {
    await deps.memoryRun(
      `INSERT INTO beta_discord_messages
       (guild_id, channel_id, message_id, author_id, username, avatar, color, content, reply_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(message_id) DO UPDATE SET
         content = excluded.content,
         username = excluded.username,
         avatar = COALESCE(excluded.avatar, beta_discord_messages.avatar),
         color = COALESCE(excluded.color, beta_discord_messages.color),
         reply_to = excluded.reply_to,
         author_id = CASE
           WHEN excluded.author_id = beta_discord_messages.author_id THEN beta_discord_messages.author_id
           WHEN ? = 1 THEN excluded.author_id
           WHEN ? = 1 AND (
             beta_discord_messages.author_id = ?
             OR beta_discord_messages.author_id = ?
             OR beta_discord_messages.author_id = ?
             OR beta_discord_messages.author_id = 'unknown'
           ) THEN excluded.author_id
           ELSE beta_discord_messages.author_id
         END`,
      [guildId, channelId, mid, String(author.id || author.userId || 'unknown'),
       String(username), avatar, color, text, replyTo, created,
       explicitAuthor ? 1 : 0, resolvedAuthor ? 1 : 0, botAuthorId, webhookAuthorId, botUserId]
    );

    const row = await deps.memoryGet(
      'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
      [guildId, channelId, mid]
    );

    let replyAuthor = authorOverride?.replyAuthor || msg.mentions?.repliedUser?.username || msg.mentions?.repliedUser?.displayName || null;
    let replyContent = authorOverride?.replyContent || null;

    if (row && row.reply_to) {
      try {
        const ref = await deps.memoryGet(
          'SELECT author_id, username, content FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ? LIMIT 1',
          [guildId, channelId, String(row.reply_to)]
        );
        if (ref) {
          replyAuthor = replyAuthor || ref.username;
          replyContent = replyContent || ref.content;
        }
      } catch {}
    }

    if (row) {
      if (replyAuthor) row.reply_author = replyAuthor;
      if (replyContent) row.reply_content = replyContent;
    }


    if (!options.isBackfill && row && deps.engine && typeof deps.engine.onStoredMessage === 'function') {
      let replyAuthorId = null;
      if (row.reply_to) {
        try {
          const ref = await deps.memoryGet(
            'SELECT author_id FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ? LIMIT 1',
            [guildId, channelId, String(row.reply_to)]
          );
          replyAuthorId = ref?.author_id || null;
        } catch {}
      }
      deps.engine.onStoredMessage({
        guildId,
        channelId,
        messageRow: row,
        replyAuthorId
      }).catch(() => {});
    }

    return row ? rowToMsg(row) : null;
  } catch {
    return null;
  }
}

export async function updateDiscordMessage(deps, guildId, channelId, msg) {
  let text = String(msg.content || '').trim();
  const mediaUrls = extractMediaUrls(msg);
  if (mediaUrls.length > 0) {
    const missing = mediaUrls.filter(u => !text.includes(u));
    if (missing.length > 0) {
      text = text ? `${text}\n${missing.join('\n')}` : missing.join('\n');
    }
  }
  text = text.slice(0, 2000);
  if (!text) return null;
  text = (await resolveMentions(deps, guildId, text)).slice(0, 2000);
  const mid = String(msg.id);
  try {
    await deps.memoryRun(
      `UPDATE beta_discord_messages SET content = ? WHERE guild_id = ? AND channel_id = ? AND message_id = ?`,
      [text, guildId, channelId, mid]
    );
    const row = await deps.memoryGet(
      'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
      [guildId, channelId, mid]
    );

    if (row && row.reply_to) {
      try {
        const ref = await deps.memoryGet(
          'SELECT author_id, username, content FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ? LIMIT 1',
          [guildId, channelId, String(row.reply_to)]
        );
        if (ref) {
          row.reply_author = ref.username;
          row.reply_content = ref.content;
        }
      } catch {}
    }
    return row ? { ...rowToMsg(row), type: 'edit' } : null;
  } catch {
    return null;
  }
}

export async function deleteDiscordMessage(deps, guildId, channelId, messageId) {
  try {
    await deps.memoryRun(
      'DELETE FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
      [guildId, channelId, String(messageId)]
    );
    return { guild_id: guildId, channel_id: channelId, message_id: String(messageId), type: 'delete' };
  } catch {
    return null;
  }
}



async function resolveMentions(deps, guildId, text) {
  if (!text.includes('<@') && !text.includes('<#')) return text;
  try {
    const client = botClient(deps);
    const guild = client ? await getGuild(client, guildId) : null;
    if (!guild) return text;
    const mc = guild.members?.cache, rc = guild.roles?.cache, cc = guild.channels?.cache;
    text = text.replace(/<@!?([\w-]+)>/g, (m, id) => {
      const mem = mc?.get(id);
      const name = mem?.displayName || mem?.user?.username;
      return name ? `@${name}` : m;
    });
    text = text.replace(/<@&([\w-]+)>/g, (m, id) => {
      const r = rc?.get(id);
      return r ? `@${r.name}` : m;
    });
    text = text.replace(/<#([\w-]+)>/g, (m, id) => {
      const c = cc?.get(id);
      return c ? `#${c.name}` : m;
    });
  } catch {}
  return text;
}

async function memberByName(deps, guildId, name) {
  if (!name) return null;
  try {
    const client = botClient(deps);
    const guild = client ? await getGuild(client, guildId) : null;
    const mc = guild?.members?.cache;
    if (!mc) return null;
    let hit = null;
    for (const [mid, m] of mc) {
      if (m.displayName === name || m.user?.username === name) {
        if (hit) return null;
        hit = { id: String(m.id || m.user?.id || mid), displayAvatarURL: m.displayAvatarURL };
      }
    }
    return hit;
  } catch {
    return null;
  }
}

function escapeRegex(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}






const MENTION_FMT_MAX = 500;
const MENTION_FMT_TTL_MS = 60 * 1000;
const mentionFmtCache = new Map();

function getMentionFormatter(guild, allowRoles = true) {
  const gid = guild?.id;
  const cacheKey = gid ? `${gid}:${allowRoles ? 'roles' : 'users'}` : null;
  const mSize = guild?.members?.cache?.size ?? -1;
  const rSize = guild?.roles?.cache?.size ?? -1;
  const hit = cacheKey ? mentionFmtCache.get(cacheKey) : null;
  if (hit && Date.now() - hit.at < MENTION_FMT_TTL_MS && hit.members === mSize && hit.roles === rSize) {
    return hit.run;
  }
  const rules = [];
  try {
    const rc = guild?.roles?.cache;
    if (allowRoles && rc) {
      for (const [rid, r] of rc) {
        const id = r.id || rid;
        if (!r.name || r.name === '@everyone' || r.name === '@here') continue;
        rules.push([new RegExp('@' + escapeRegex(r.name) + '(?=\\s|$|[.,!?;:])', 'gi'), `<@&${id}>`]);
      }
    }
    const mc = guild?.members?.cache;
    if (mc) {
      for (const [mid, m] of mc) {
        const id = m.id || m.user?.id || mid;
        const dName = m.displayName;
        const uName = m.user?.username;
        if (dName) {
          rules.push([new RegExp('@' + escapeRegex(dName) + '(?=\\s|$|[.,!?;:])', 'gi'), `<@${id}>`]);
        }
        if (uName && (!dName || uName.toLowerCase() !== dName.toLowerCase())) {
          rules.push([new RegExp('@' + escapeRegex(uName) + '(?=\\s|$|[.,!?;:])', 'gi'), `<@${id}>`]);
        }
      }
    }
  } catch {}


  const run = (text) => {
    let out = text;
    for (let i = 0; i < rules.length; i++) out = out.replace(rules[i][0], rules[i][1]);
    return out;
  };
  if (cacheKey) {
    mentionFmtCache.set(cacheKey, { at: Date.now(), members: mSize, roles: rSize, run });
    while (mentionFmtCache.size > MENTION_FMT_MAX) mentionFmtCache.delete(mentionFmtCache.keys().next().value);
  }
  return run;
}

function formatMentionsForDiscord(guild, text, { allowRoles = true } = {}) {
  if (!text || !text.includes('@') || !guild) return text;
  try {
    let out = getMentionFormatter(guild, allowRoles)(text);
    if (!allowRoles) out = out.replace(/<@&([\w-]+)>/g, '@&$1');
    return out;
  } catch {}
  return text;
}

function memberCanMentionEveryone(guildAuth, ch) {
  if (!guildAuth) return false;
  if (guildAuth.isOwner || guildAuth.isAdmin || guildAuth.isGuildOwner) return true;
  try {
    const member = guildAuth.member;
    const perms = ch?.permissionsFor?.(member) || member?.permissions;
    return Boolean(perms?.has?.(PermissionFlagsBits.MentionEveryone));
  } catch {
    return false;
  }
}

function botClient(deps) {
  try {
    const c = deps.getClientInstance ? deps.getClientInstance() : null;
    if (c && !c.isDummy) return c;
  } catch {}
  return null;
}

async function getGuild(client, guildId) {
  return fetchGuild(client, guildId);
}



export async function visibleGuild(client, guildId, userId, needHistory = true, userRole = null) {
  const auth = await authorizeGuildAccess(client, guildId, { userId, role: userRole });
  if (!auth.ok) return null;
  return { guild: auth.guild, member: auth.member, bot: auth.bot };
}

export function readableChannel(ch, member, bot) {
  if (!ch || !TEXT_TYPES.has(ch.type) || ch.isThread?.()) return null;
  try {
    const mp = ch.permissionsFor(member);
    const bp = ch.permissionsFor(bot);
    if (!mp?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) return null;
    if (!bp?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) return null;
    return ch;
  } catch { return null; }
}

function channelShape(ch, member) {
  let canSend = false;
  try { canSend = !!ch.permissionsFor(member)?.has(PermissionFlagsBits.SendMessages); } catch {}
  let lastMessageId = null;
  try { lastMessageId = ch.lastMessageId ? String(ch.lastMessageId) : null; } catch {}
  return {
    id: ch.id,
    name: ch.name,
    type: ch.type === ChannelType.GuildAnnouncement ? 'announcement' : 'text',
    topic: ch.topic || '',
    nsfw: !!ch.nsfw,
    canSend,
    lastMessageId,
  };
}

function roleShape(r) {
  return { id: r.id, name: r.name, color: r.hexColor && r.hexColor !== '#000000' ? r.hexColor : null, position: r.position ?? 0 };
}


let mirroredClient = null;
let currentMsgHandler = null;
let currentUpdateHandler = null;
let currentDeleteHandler = null;
let pruneOn = false;
let mirrorRetry = null;

export function ensureMirror(deps) {
  if (!pruneOn) {
    pruneOn = true;
    setInterval(() => prune(deps.memoryRun, (t) => { try { deps.markTableDirty && deps.markTableDirty(t); } catch {} }), 3600000).unref?.();
  }
  const client = botClient(deps);
  if (!client) {
    if (!mirrorRetry) {
      mirrorRetry = setInterval(() => {
        if (!botClient(deps)) return;
        clearInterval(mirrorRetry);
        mirrorRetry = null;
        ensureMirror(deps);
      }, 5000);
      mirrorRetry.unref?.();
    }
    return;
  }
  if (mirrorRetry) {
    clearInterval(mirrorRetry);
    mirrorRetry = null;
  }
  if (mirroredClient === client) return;


  if (mirroredClient && typeof mirroredClient.off === 'function') {
    if (currentMsgHandler) try { mirroredClient.off('messageCreate', currentMsgHandler); } catch {}
    if (currentUpdateHandler) try { mirroredClient.off('messageUpdate', currentUpdateHandler); } catch {}
    if (currentDeleteHandler) try { mirroredClient.off('messageDelete', currentDeleteHandler); } catch {}
  }

  mirroredClient = client;


  try {
    client.on('shardDisconnect', () => {
      gatewayState.connected = false;
      gatewayState.disconnectedAt = Date.now();
    });
    client.on('shardResume', () => {
      gatewayState.connected = true;
      gatewayState.reconnectedAt = Date.now();
    });
    client.on('shardReady', () => {
      gatewayState.connected = true;
    });
  } catch {}

  currentMsgHandler = async (msg) => {
    try {
      const guildId = msg.guildId || msg.guild?.id;
      const channelId = msg.channelId || msg.channel?.id;
      if (!guildId || !channelId) return;

      if (msg.partial) {
        try { msg = await msg.fetch(); } catch { return; }
      }

      const txt = msg.content || '';
      const isAppSend = msg.webhookId || /^\*\*.+?\:\*\*/.test(txt);
      if (msg.author?.id === client.user?.id && !isAppSend) return;
      if (msg.author?.bot && !txt.trim() && !msg.webhookId) return;




      if (msg.author && !msg.author.bot && !msg.webhookId && msg.author.id) {
        try { recordMessageActivity(msg.author.id); } catch {}
      }

      let ch = msg.channel;
      if (!ch || ch.type == null) {
        try {
          const g = msg.guild || (guildId ? client.guilds?.cache?.get(guildId) : null);
          ch = g?.channels?.cache?.get(channelId) || await g?.channels?.fetch(channelId).catch(() => null);
          if (!ch) ch = await client.channels?.fetch(channelId).catch(() => null);
        } catch {}
      }
      if (!ch || !TEXT_TYPES.has(ch.type) || ch.isThread?.()) return;

      const stored = await storeDiscordMessage(deps, guildId, channelId, msg);
      if (stored) {
        try { deps.markTableDirty && deps.markTableDirty('beta_discord_messages'); } catch {}
        bus.emit(key(guildId, channelId), stored);
      }
    } catch (err) {
      if (process.env.DEBUG) console.error('[BetaMirror] Error in messageCreate:', err);
    }
  };

  currentUpdateHandler = async (oldMsg, newMsg) => {
    try {
      let msg = newMsg;
      if (msg.partial) {
        try { msg = await msg.fetch(); } catch { return; }
      }
      const guildId = msg.guildId || msg.guild?.id;
      const channelId = msg.channelId || msg.channel?.id;
      if (!guildId || !channelId) return;

      const updated = await updateDiscordMessage(deps, guildId, channelId, msg);
      if (updated) {
        try { deps.markTableDirty && deps.markTableDirty('beta_discord_messages'); } catch {}
        bus.emit(key(guildId, channelId), updated);
      }
    } catch (err) {
      if (process.env.DEBUG) console.error('[BetaMirror] Error in messageUpdate:', err);
    }
  };

  currentDeleteHandler = async (msg) => {
    try {
      const guildId = msg.guildId || msg.guild?.id;
      const channelId = msg.channelId || msg.channel?.id;
      if (!guildId || !channelId) return;

      const deleted = await deleteDiscordMessage(deps, guildId, channelId, msg.id);
      if (deleted) {
        try { deps.markTableDirty && deps.markTableDirty('beta_discord_messages'); } catch {}
        bus.emit(key(guildId, channelId), deleted);
      }
    } catch (err) {
      if (process.env.DEBUG) console.error('[BetaMirror] Error in messageDelete:', err);
    }
  };

  try {
    client.on('messageCreate', currentMsgHandler);
    client.on('messageUpdate', currentUpdateHandler);
    client.on('messageDelete', currentDeleteHandler);
  } catch {
    mirroredClient = null;
  }
}


let dbPollActive = false;
export function startDbPoll(store) {
  if (dbPollActive) return;
  dbPollActive = true;

  let lastId = 0;

  (async () => {
    try {
      const row = await store.get('SELECT MAX(id) AS m FROM beta_discord_messages');
      if (row && row.m != null) lastId = Number(row.m);
    } catch {}




    let pollInFlight = false;
    const iv = setInterval(async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        const rows = await store.all(
          'SELECT * FROM beta_discord_messages WHERE id > ? ORDER BY id ASC LIMIT 50',
          [lastId]
        );
        if (!rows || !rows.length) return;
        for (const r of rows) {
          const id = typeof r.id === 'bigint' ? Number(r.id) : r.id;
          if (id > lastId) lastId = id;
          const msg = rowToMsg(r);
          bus.emit(key(msg.guild_id, msg.channel_id), msg);
        }
      } catch {} finally {
        pollInFlight = false;
      }
    }, 2000);
    iv.unref?.();
    console.log('[BetaMirror] DB poll fan-out started (web process cross-process bridge).');
  })();
}



const HOOK_CACHE_MAX = 200;
const HOOK_CACHE_TTL_MS = 10 * 60 * 1000;
const hookCache = new Map();
const OWNED_WEBHOOK_MAX = 500;
const ownedWebhookIds = new Set();

function rememberOwnedWebhook(id) {
  const value = String(id || '');
  if (!value) return;
  ownedWebhookIds.delete(value);
  ownedWebhookIds.add(value);
  while (ownedWebhookIds.size > OWNED_WEBHOOK_MAX) {
    ownedWebhookIds.delete(ownedWebhookIds.values().next().value);
  }
}

const hookResolveInflight = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hookCache) {
    if (now - v.at > HOOK_CACHE_TTL_MS) hookCache.delete(k);
  }
  while (hookCache.size > HOOK_CACHE_MAX) {
    const oldest = hookCache.keys().next().value;
    hookCache.delete(oldest);
  }
}, 5 * 60 * 1000).unref?.();

async function channelWebhook(ch, { force = false } = {}) {
  if (!force) {
    const cached = hookCache.get(ch.id);




    if (cached) {
      cached.at = Date.now();
      return cached.hook;
    }


    const inflight = hookResolveInflight.get(ch.id);
    if (inflight) return inflight;
  } else {
    hookCache.delete(ch.id);
  }
  const p = (async () => {
    try {
      const hooks = await ch.fetchWebhooks();
      const mine = hooks.find(h => h.name === 'MoonStomper Chat' && h.token);
      if (mine) {
        rememberOwnedWebhook(mine.id);
        hookCache.set(ch.id, { hook: mine, at: Date.now() });
        while (hookCache.size > HOOK_CACHE_MAX) hookCache.delete(hookCache.keys().next().value);
        return mine;
      }
      const created = await ch.createWebhook({ name: 'MoonStomper Chat', reason: 'Beta app profile sync' });
      rememberOwnedWebhook(created.id);
      hookCache.set(ch.id, { hook: created, at: Date.now() });
      while (hookCache.size > HOOK_CACHE_MAX) hookCache.delete(hookCache.keys().next().value);
      return created;
    } catch { return null; }
    finally {
      if (hookResolveInflight.get(ch.id) === p) hookResolveInflight.delete(ch.id);
    }
  })();
  hookResolveInflight.set(ch.id, p);
  return p;
}

export function evictChannelWebhook(chId) {
  try { hookCache.delete(chId); } catch {}
}





async function withLiveWebhook(ch, op) {
  let hook = await channelWebhook(ch);
  if (!hook) return null;
  try {
    return await op(hook);
  } catch (err) {
    if (!err || (err.code !== 10015 && err.status !== 404)) throw err;
    evictChannelWebhook(ch.id);
    hook = await channelWebhook(ch, { force: true });
    if (!hook) return null;
    return op(hook);
  }
}

export function registerBetaRoutes(app, ctx) {
  const { requireAuth, optionalAuth } = ctx;
  const usingSidecar = !ctx.betaRun;
  const store = {
    get: ctx.betaGet || betaGet,
    all: ctx.betaAll || betaAll,
    run: ctx.betaRun || betaRun,
  };
  const deps = { memoryGet: store.get, memoryAll: store.all, memoryRun: store.run, getClientInstance: ctx.getClientInstance, markTableDirty: ctx.markTableDirty, engine: ctx.engine };
  const dirty = (t) => { try { ctx.markTableDirty && ctx.markTableDirty(t); } catch {} };
  if (usingSidecar) { try { ensureBetaSchema(); } catch {} }

  ensureMirror(deps);
  const clientAtStart = deps.getClientInstance ? deps.getClientInstance() : null;
  if (!clientAtStart || clientAtStart.isDummy) {
    startDbPoll(store);
  }

  app.use('/api/beta', (req, res, next) => {
    if (applyBetaCors(req, res)) return;
    next();
  });

  function needClient(res) {
    const c = botClient(deps);
    if (!c) { res.status(503).json({ error: 'Bot offline — try again shortly.' }); return null; }
    ensureMirror(deps);
    return c;
  }


  app.get('/api/beta/servers', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    try {
      const user = req.user;
      const isOwner = isBotOwner(user.userId, user.role);
      const mine = new Set([...(user.sharedGuilds || []), ...(user.managedGuilds || [])]);
      const out = [];

      for (const [, g] of client.guilds.cache) {
        if (!isOwner && !mine.has(g.id)) continue;
        let icon = null;
        try { icon = g.iconURL ? g.iconURL({ size: 64 }) : null; } catch {}
        out.push({ id: g.id, name: g.name, icon, memberCount: g.memberCount ?? null });
      }
      res.json(out);
    } catch {
      res.status(500).json({ error: 'Failed to list servers' });
    }
  });


  app.get('/api/beta/servers/:guildId/channels', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      let list = [];
      try {
        if (guildAuth.guild?.channels?.fetch) {
          const fetched = await guildAuth.guild.channels.fetch();
          if (fetched && typeof fetched.values === 'function') {
            list = [...fetched.values()];
          } else if (Array.isArray(fetched)) {
            list = fetched;
          }
        }
      } catch {}
      if (!list.length && guildAuth.guild?.channels?.cache) {
        try {
          list = [...guildAuth.guild.channels.cache.values()];
        } catch {}
      }

      const channels = [];
      for (const ch of list) {
        if (!ch || !ch.id) continue;
        try {
          const chAuth = await authorizeChannelAccess(guildAuth, ch, { checkSend: false });
          if (chAuth && chAuth.ok) {
            channels.push(channelShape(ch, guildAuth.member));
          }
        } catch {}
      }
      channels.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));

      let roles = [];
      try {
        const rc = guildAuth.guild?.roles?.cache;
        let rr = rc && rc.size ? [...rc.values()] : [];
        if (!rr.length && guildAuth.guild?.roles?.fetch) {
          const fetchedRoles = await guildAuth.guild.roles.fetch().catch(() => null);
          if (fetchedRoles && typeof fetchedRoles.values === 'function') {
            rr = [...fetchedRoles.values()];
          }
        }
        roles = rr.filter(r => r && r.name && r.name !== '@everyone').map(roleShape).sort((a, b) => (b.position || 0) - (a.position || 0));
      } catch {}

      let myRoles = [], myColor = null;
      try {
        if (guildAuth.member?.roles?.cache) {
          myRoles = [...guildAuth.member.roles.cache.keys()].filter(id => id !== guildAuth.guild.id);
        }
        const c = guildAuth.member?.displayHexColor;
        myColor = c && c !== '#000000' ? c : null;
      } catch {}

      res.json({ channels, roles, myRoles, myColor });
    } catch (err) {
      console.error('[Beta] Failed to list channels for guild', guildId, err);
      res.status(500).json({ error: 'Failed to list channels' });
    }
  });


  app.get('/api/beta/servers/:guildId/members', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      let memList = [];
      try {
        if (guildAuth.guild.members.cache.size < 5) {
          await guildAuth.guild.members.fetch({ limit: 100 }).catch(() => {});
        }
        memList = [...guildAuth.guild.members.cache.values()];
      } catch {
        memList = [...guildAuth.guild.members.cache.values()];
      }

      const members = memList.slice(0, 150).map(m => ({
        id: m.id,
        username: m.user?.username || m.displayName,
        displayName: m.displayName || m.user?.username || 'Member',
        avatar: m.displayAvatarURL ? m.displayAvatarURL({ size: 64 }) : (m.user?.displayAvatarURL ? m.user.displayAvatarURL({ size: 64 }) : null),
        color: m.displayHexColor && m.displayHexColor !== '#000000' ? m.displayHexColor : null,
        isBot: !!m.user?.bot,
      }));

      let roles = [];
      try {
        const rr = guildAuth.guild.roles.cache.size ? [...guildAuth.guild.roles.cache.values()] : [...(await guildAuth.guild.roles.fetch()).values()];
        roles = rr.filter(r => r.name !== '@everyone').map(roleShape).sort((a, b) => (b.position || 0) - (a.position || 0));
      } catch {}

      res.json({ members, roles });
    } catch {
      res.status(500).json({ error: 'Failed to list members' });
    }
  });




  app.get('/api/beta/servers/:guildId/:channelId/messages', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    const channelId = String(req.params.channelId || '');
    const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 50, 100));
    const afterRaw = String(req.query.after ?? '');
    const beforeRaw = String(req.query.before ?? '');
    const afterIsSnow = /^\d{17,25}$/.test(afterRaw);
    const beforeIsSnow = /^\d{17,25}$/.test(beforeRaw);
    const positiveInt = (raw) => {
      const n = parseInt(raw, 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const after = afterIsSnow ? 0 : positiveInt(afterRaw);
    const before = beforeIsSnow ? 0 : positiveInt(beforeRaw);
    const afterMid = afterIsSnow ? afterRaw : null;
    const beforeMid = beforeIsSnow ? beforeRaw : null;

    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      const chanAuth = await authorizeChannelAccess(guildAuth, channelId, { checkSend: false });
      if (!chanAuth.ok) return res.status(chanAuth.status).json({ error: chanAuth.error });

      const ch = chanAuth.channel;
      prune(deps.memoryRun, dirty).catch(() => {});

      const cursorOf = async (rowId, snowflake) => {
        try {
          if (snowflake) {

            const r = await deps.memoryGet(
              'SELECT created_at, message_id FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
              [guildId, channelId, snowflake]
            );
            if (r) return r;


            return { message_id: snowflake, created_at: null };
          }
          const r = await deps.memoryGet(
            'SELECT created_at, message_id FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND id = ?',
            [guildId, channelId, rowId]
          );
          return r || null;
        } catch { return null; }
      };




      const snowAfter = (a, b) => {
        const sa = String(a || ''), sb = String(b || '');
        if (!sa || !sb) return false;
        if (sa.length !== sb.length) return sa.length > sb.length;
        return sa > sb;
      };

      const rowsAfterCursor = async (cur, lim) => {
        if (cur.created_at == null) {


          try {
            const fetched = await ch.messages.fetch({ limit: Math.min(100, lim), after: cur.message_id });
            await storeFetched(fetched);
          } catch {}
          const latest = await deps.memoryAll(
            'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? ORDER BY created_at DESC, message_id DESC LIMIT ?',
            [guildId, channelId, Math.min(100, lim)]
          );
          return latest.reverse().filter(r => snowAfter(r.message_id, cur.message_id)).slice(-lim);
        }
        return deps.memoryAll(
          `SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ?
           AND (created_at > ? OR (created_at = ? AND message_id > ?))
           ORDER BY created_at ASC, message_id ASC LIMIT ?`,
          [guildId, channelId, cur.created_at, cur.created_at, cur.message_id, lim]
        );
      };

      const rowsBeforeCursor = async (cur, lim) => {
        if (cur.created_at == null) {
          try {
            const fetched = await ch.messages.fetch({ limit: Math.min(100, lim), before: cur.message_id });
            await storeFetched(fetched);
          } catch {}
          const latest = await deps.memoryAll(
            'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? ORDER BY created_at ASC, message_id ASC LIMIT ?',
            [guildId, channelId, Math.min(100, lim)]
          );
          return latest.filter(r => !snowAfter(r.message_id, cur.message_id) && String(r.message_id) !== String(cur.message_id)).slice(-lim);
        }
        const rows = await deps.memoryAll(
          `SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ?
           AND (created_at < ? OR (created_at = ? AND message_id < ?))
           ORDER BY created_at DESC, message_id DESC LIMIT ?`,
          [guildId, channelId, cur.created_at, cur.created_at, cur.message_id, lim]
        );
        return rows.reverse();
      };

      const bk = key(guildId, channelId);
      const backfillDue = (gapMs, at = bk) => {
        const last = backfillAt.get(at) || 0;
        if (Date.now() - last < gapMs) return false;
        backfillAt.set(at, Date.now());
        return true;
      };

      const storeFetched = async (fetched) => {
        if (!fetched || !fetched.size) return;
        const sorted = [...fetched.values()].sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
        let n = 0;
        for (const m of sorted) {
          if (await storeDiscordMessage(deps, guildId, channelId, m, null, { isBackfill: true })) n++;
        }
        if (n) dirty('beta_discord_messages');
      };

      const readDb = async () => {
        let rows;
        if (after || afterMid) {
          const cur = await cursorOf(after, afterMid);
          if (cur) {
            rows = await rowsAfterCursor(cur, limit);
          } else {
            rows = await deps.memoryAll(
              'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? ORDER BY created_at DESC, message_id DESC LIMIT ?',
              [guildId, channelId, limit]
            );
            rows = rows.reverse();
          }
        } else if (before || beforeMid) {
          const cur = await cursorOf(before, beforeMid);
          if (cur) {
            rows = await rowsBeforeCursor(cur, limit);
          } else {
            rows = [];
          }
        } else {
          rows = await deps.memoryAll(
            'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? ORDER BY created_at DESC, message_id DESC LIMIT ?',
            [guildId, channelId, limit]
          );
          rows = rows.reverse();
        }

        if (rows && rows.length > 0) {
          const replyIds = [...new Set(rows.map(r => r.reply_to).filter(Boolean))];
          if (replyIds.length > 0) {
            const known = new Map();
            for (const r of rows) {
              if (r.message_id) known.set(String(r.message_id), { username: r.username, content: r.content });
            }
            const missing = replyIds.filter(id => !known.has(String(id)));
            if (missing.length > 0) {
              const placeholders = missing.map(() => '?').join(',');
              try {
                const fetchedRefs = await deps.memoryAll(
                  `SELECT message_id, username, content FROM beta_discord_messages
                   WHERE guild_id = ? AND channel_id = ? AND message_id IN (${placeholders})`,
                  [guildId, channelId, ...missing.map(String)]
                );
                for (const f of fetchedRefs) {
                  known.set(String(f.message_id), { username: f.username, content: f.content });
                }
              } catch {}
            }
            for (const r of rows) {
              if (r.reply_to) {
                const ref = known.get(String(r.reply_to));
                if (ref) {
                  r.reply_author = ref.username;
                  r.reply_content = ref.content;
                }
              }
            }
          }
        }

        return rows.map(rowToMsg);
      };

      let rows = [];
      try { rows = await readDb(); } catch (err) { console.error('READDB ERR:', err); rows = []; }


      const newestInDb = rows.length > 0 ? rows[rows.length - 1] : null;
      const isMissingLatest = newestInDb && ch.lastMessageId && String(ch.lastMessageId) !== String(newestInDb.message_id);
      const hadGatewayInterruption = gatewayState.reconnectedAt && newestInDb && gatewayState.reconnectedAt > Number(newestInDb.created_at);

      if (!after && !before && !afterMid && !beforeMid) {


        const needsSync = isMissingLatest || hadGatewayInterruption || backfillDue(15000);
        if (needsSync) {
          try {
            const fetched = await ch.messages.fetch({ limit: Math.min(100, limit) });
            await storeFetched(fetched);
          } catch {}
          rows = await readDb();
        }
      } else if (after || afterMid) {

        if (!rows.length && (isMissingLatest || backfillDue(10000))) {
          try {
            const cur = await cursorOf(after, afterMid);
            const fetched = await ch.messages.fetch({
              limit: 25,
              ...(cur?.message_id ? { after: cur.message_id } : {})
            });
            await storeFetched(fetched);
          } catch {}
          rows = await readDb();
        }
      } else {

        // Its own pause: opening the channel a moment ago must not stop
        // "Load older messages".
        if (rows.length < limit && backfillDue(3000, `${bk}:older`)) {
          try {
            let oldest = null;
            try {
              const r = await deps.memoryGet(
                'SELECT message_id FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? ORDER BY created_at ASC, message_id ASC LIMIT 1',
                [guildId, channelId]
              );
              oldest = r?.message_id || null;
            } catch {}
            const fetched = await ch.messages.fetch({ limit: 100, ...(oldest ? { before: oldest } : {}) });
            await storeFetched(fetched);
            rows = await readDb();
          } catch {}
        }
      }

      res.json(rows);
    } catch {
      res.status(500).json({ error: 'Failed to load messages' });
    }
  });


  app.post('/api/beta/servers/:guildId/:channelId/messages', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    const channelId = String(req.params.channelId || '');
    const content = String(req.body?.content || '').trim().slice(0, 2000);
    const replyTo = req.body?.reply_to ? String(req.body.reply_to).slice(0, 64) : null;
    const idempotencyKey = req.body?.idempotency_key || req.body?.client_id || req.headers['x-idempotency-key'];

    if (!content) return res.status(400).json({ error: 'Message must be 1–2000 characters.' });
    if (rateLimited(req.user.userId)) return res.status(429).json({ error: 'Slow down — rate limited.' });

    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      const chanAuth = await authorizeChannelAccess(guildAuth, channelId, { checkSend: true });
      if (!chanAuth.ok) return res.status(chanAuth.status).json({ error: chanAuth.error });

      const scopedKey = idempotencyKey
        ? `${req.user.userId}:${guildId}:${channelId}:${String(idempotencyKey)}`
        : null;
      if (scopedKey) {
        const cached = idempotencyCache.get(scopedKey);
        if (cached?.response) return res.json(cached.response);
        if (cached?.promise) {
          try {
            return res.json(await cached.promise);
          } catch {
            return res.status(500).json({ error: 'Failed to send message' });
          }
        }
      }

      const ch = chanAuth.channel;
      const canMentionRoles = memberCanMentionEveryone(guildAuth, ch);
      const mentionParse = canMentionRoles ? ['users', 'roles'] : ['users'];
      const displayName = String(guildAuth.member.displayName || req.user.username || 'Member').slice(0, 32);
      let avatarURL = null;
      try { avatarURL = guildAuth.member.displayAvatarURL({ size: 64 }); } catch {}
      const discordContent = formatMentionsForDiscord(guildAuth.guild, content, { allowRoles: canMentionRoles });

      const runSend = async () => {
        let sent = null;
        let viaWebhook = true;

        if (replyTo) {
          viaWebhook = false;
          try {
            sent = await ch.send({
              content: `**${displayName}:** ${discordContent}`,
              reply: { messageReference: replyTo, failIfNotExists: false },
              allowedMentions: { parse: mentionParse, repliedUser: true },
            });
          } catch {
            sent = await ch.send({
              content: `**${displayName}:** ${discordContent}`,
              allowedMentions: { parse: mentionParse, repliedUser: true },
            });
          }
        } else {
          try {
            sent = await withLiveWebhook(ch, (hook) => hook.send({
              content: discordContent,
              username: displayName,
              avatarURL: avatarURL || undefined,
              allowedMentions: { parse: mentionParse },
            }));
          } catch { sent = null; }
          if (!sent) {
            viaWebhook = false;
            sent = await ch.send({
              content: `**${displayName}:** ${discordContent}`,
              allowedMentions: { parse: mentionParse },
            });
          }
        }

        const color = guildAuth.member.displayHexColor && guildAuth.member.displayHexColor !== '#000000' ? guildAuth.member.displayHexColor : null;
        const stored = await storeDiscordMessage(deps, guildId, channelId, sent, {
          id: req.user.userId,
          username: displayName,
          avatar: avatarURL,
          replyTo,
          replyAuthor: req.body?.reply_author ? String(req.body.reply_author).slice(0, 64) : null,
          replyContent: req.body?.reply_content ? String(req.body.reply_content).slice(0, 500) : null,
        });

        if (stored && color && !stored.color) {
          try {
            await deps.memoryRun('UPDATE beta_discord_messages SET color = ? WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
              [color, guildId, channelId, stored.message_id]);
            stored.color = color;
          } catch {}
        }

        if (stored) {
          dirty('beta_discord_messages');
          bus.emit(key(guildId, channelId), stored);
        }
        return stored
          ? { ...stored, via: viaWebhook ? 'webhook' : 'bot' }
          : { success: true, via: viaWebhook ? 'webhook' : 'bot' };
      };

      if (scopedKey) {
        const pending = runSend();
        setIdempotencyEntry(scopedKey, { ts: Date.now(), promise: pending });
        try {
          const responsePayload = await pending;
          setIdempotencyEntry(scopedKey, { ts: Date.now(), response: responsePayload });
          return res.json(responsePayload);
        } catch (err) {
          if (idempotencyCache.get(scopedKey)?.promise === pending) idempotencyCache.delete(scopedKey);
          throw err;
        }
      }

      const responsePayload = await runSend();
      res.json(responsePayload);
    } catch {
      res.status(500).json({ error: 'Failed to send message' });
    }
  });



  async function ownBetaMessage(guildId, channelId, messageId, user, { isAdmin = false } = {}) {
    let row = null;
    try {
      row = await deps.memoryGet(
        'SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND message_id = ?',
        [guildId, channelId, String(messageId)]
      );
    } catch { row = null; }
    if (!row) return { ok: false, status: 404, error: 'Message not found.' };


    const canAct = String(row.author_id) === String(user.userId) || isBotOwner(user.userId, user.role) || isAdmin;
    if (!canAct) return { ok: false, status: 403, error: 'You can only edit or delete your own messages.' };
    return { ok: true, row };
  }


  app.patch('/api/beta/servers/:guildId/:channelId/messages/:messageId', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    const channelId = String(req.params.channelId || '');
    const messageId = String(req.params.messageId || '').slice(0, 64);
    const content = String(req.body?.content || '').trim().slice(0, 2000);

    if (!content) return res.status(400).json({ error: 'Message must be 1–2000 characters.' });
    if (rateLimited(req.user.userId)) return res.status(429).json({ error: 'Slow down — rate limited.' });

    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      const chanAuth = await authorizeChannelAccess(guildAuth, channelId, { checkSend: true });
      if (!chanAuth.ok) return res.status(chanAuth.status).json({ error: chanAuth.error });

      const found = await ownBetaMessage(guildId, channelId, messageId, req.user, { isAdmin: guildAuth.isAdmin });
      if (!found.ok) return res.status(found.status).json({ error: found.error });

      const canMentionRoles = memberCanMentionEveryone(guildAuth, chanAuth.channel);
      const mentionParse = canMentionRoles ? ['users', 'roles'] : ['users'];
      const discordContent = formatMentionsForDiscord(guildAuth.guild, content, { allowRoles: canMentionRoles });
      const ch = chanAuth.channel;
      let edited = false;


      try {
        await withLiveWebhook(ch, (hook) => hook.editMessage(messageId, { content: discordContent, allowedMentions: { parse: mentionParse } }));
        edited = true;
      } catch {}
      if (!edited) {
        try {
          const msg = await ch.messages.fetch(messageId);
          await msg.edit({ content: discordContent, allowedMentions: { parse: mentionParse } });
          edited = true;
        } catch {}
      }
      if (!edited) return res.status(502).json({ error: 'Discord would not accept the edit.' });

      const updated = await updateDiscordMessage(deps, guildId, channelId, { id: messageId, content: discordContent });
      if (updated) {
        dirty('beta_discord_messages');
        bus.emit(key(guildId, channelId), updated);
        return res.json(updated);
      }
      res.json({ success: true });
    } catch {
      res.status(500).json({ error: 'Failed to edit message' });
    }
  });


  app.delete('/api/beta/servers/:guildId/:channelId/messages/:messageId', requireAuth, async (req, res) => {
    const client = needClient(res);
    if (!client) return;
    const guildId = String(req.params.guildId || '');
    const channelId = String(req.params.channelId || '');
    const messageId = String(req.params.messageId || '').slice(0, 64);

    if (rateLimited(req.user.userId)) return res.status(429).json({ error: 'Slow down — rate limited.' });

    try {
      const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
      if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });

      const chanAuth = await authorizeChannelAccess(guildAuth, channelId, { checkSend: true });
      if (!chanAuth.ok) return res.status(chanAuth.status).json({ error: chanAuth.error });

      const found = await ownBetaMessage(guildId, channelId, messageId, req.user, { isAdmin: guildAuth.isAdmin });
      if (!found.ok) return res.status(found.status).json({ error: found.error });

      const ch = chanAuth.channel;
      let removed = false;
      try {
        await withLiveWebhook(ch, (hook) => hook.deleteMessage(messageId));
        removed = true;
      } catch {}
      if (!removed) {
        try {
          const msg = await ch.messages.fetch(messageId);
          await msg.delete();
          removed = true;
        } catch {}
      }
      if (!removed) return res.status(502).json({ error: 'Discord would not delete the message.' });

      const deleted = await deleteDiscordMessage(deps, guildId, channelId, messageId);
      if (deleted) {
        dirty('beta_discord_messages');
        bus.emit(key(guildId, channelId), deleted);
      }
      res.json({ success: true, message_id: messageId });
    } catch {
      res.status(500).json({ error: 'Failed to delete message' });
    }
  });


  const unfurlCache = new Map();
  const UNFURL_HOSTS = new Set(['tenor.com', 'www.tenor.com', 'giphy.com', 'www.giphy.com', 'media.tenor.com', 'media.giphy.com', 'media0.giphy.com', 'media1.giphy.com', 'media2.giphy.com', 'media3.giphy.com', 'media4.giphy.com', 'i.giphy.com']);



  app.post('/api/beta/translate', requireAuth, async (req, res) => {
    const rl = checkRateLimit(`tr:${req.user?.userId || 'anon'}`, 10);
    if (rl) return res.status(429).json({ error: 'Too many translation requests — slow down.' });
    const out = await translate(req.body?.q, {
      to: String(req.body?.to || ''),
      from: String(req.body?.from || 'auto'),
    });
    if (!out.ok) return res.status(out.status).json({ error: out.error });
    res.json({ text: out.text, detected: out.detected, same: out.same });
  });


  app.get('/api/beta/translate/langs', optionalAuth, (req, res) => {
    res.json({ langs: LANGS });
  });

  app.get('/api/beta/unfurl', optionalAuth, async (req, res) => {
    // Public endpoint triggers outbound fetches, so cap calls per caller
    // (signed-in user, else IP) well below the shared bucket limit.
    const callerKey = `unfurl:${req.user?.userId || req.ip || 'anon'}`;
    if (rateLimited(callerKey)) return res.status(429).json({ error: 'Slow down — rate limited.' });
    const raw = String(req.query.url || '').slice(0, 500);
    let host = '';
    try { host = new URL(raw).hostname.toLowerCase(); } catch { return res.status(400).json({ error: 'Bad URL' }); }
    if (!UNFURL_HOSTS.has(host)) return res.status(400).json({ error: 'Unsupported host' });
    const hit = unfurlCache.get(raw);
    if (hit && !hit.negative && Date.now() - hit.at < 600000) return res.json(hit.body);
    // Negative cache: repeated bad/broken URLs do not re-hit the network for a minute.
    if (hit?.negative && Date.now() - hit.at < 60000) return res.status(502).json({ error: 'Unfurl failed' });
    // Covers reading the body too, so a host that stalls half-way cannot hold this open.
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    try {
      const endpoint = host.includes('giphy')
        ? 'https://giphy.com/services/oembed?url=' + encodeURIComponent(raw)
        : 'https://tenor.com/oembed?url=' + encodeURIComponent(raw);
      const r = await fetch(endpoint, { signal: ctrl.signal, headers: { 'User-Agent': 'MoonStomperBeta/1.0' } });
      if (!r.ok) {
        unfurlCache.set(raw, { at: Date.now(), negative: true });
        return res.status(502).json({ error: 'Unfurl failed' });
      }
      const j = await r.json();
      const direct = j.url || (j.data && (j.data.images?.original?.url || j.data.image_url)) || null;
      if (!direct) {
        unfurlCache.set(raw, { at: Date.now(), negative: true });
        return res.status(502).json({ error: 'No media found' });
      }
      const body = { type: /\.mp4(\?|#|$)/i.test(direct) ? 'video' : 'gif', url: String(direct).slice(0, 500) };
      unfurlCache.set(raw, { at: Date.now(), body });
      if (unfurlCache.size > 500) {
        let n = 0;
        for (const key of unfurlCache.keys()) {
          unfurlCache.delete(key);
          if (++n >= 50) break;
        }
      }
      res.json(body);
    } catch {
      unfurlCache.set(raw, { at: Date.now(), negative: true });
      res.status(502).json({ error: 'Unfurl failed' });
    } finally {
      clearTimeout(t);
    }
  });


  app.get('/api/beta/stream', requireAuth, async (req, res) => {
    const guildId = String(req.query.guild || '');
    const channelId = String(req.query.channel || '');
    if (!guildId || !channelId) return res.status(400).json({ error: 'guild + channel required' });

    const client = botClient(deps);
    if (!client) {



      return res.status(503).json({ error: 'Bot offline — try again shortly.' });
    }
    const guildAuth = await authorizeGuildAccess(client, guildId, req.user);
    if (!guildAuth.ok) return res.status(guildAuth.status).json({ error: guildAuth.error });
    const chanAuth = await authorizeChannelAccess(guildAuth, channelId, { checkSend: false });
    if (!chanAuth.ok) return res.status(chanAuth.status).json({ error: chanAuth.error });

    const userId = String(req.user?.userId || '');
    const k = key(guildId, channelId);
    if (activeBetaStreams.size >= MAX_BETA_STREAMS ||
        (betaStreamsByUser.get(userId) || 0) >= MAX_BETA_STREAMS_PER_USER ||
        (betaStreamsByChannel.get(k) || 0) >= MAX_BETA_STREAMS_PER_CHANNEL) {
      return res.status(429).json({ error: 'Too many live streams.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;




    try {
      const eng = deps.engine;
      if (eng && typeof eng.markChannelOpen === 'function' && req.user?.userId) {
        eng.markChannelOpen(req.user.userId, guildId, channelId).catch(() => {});
      }
    } catch {}

    const onMsg = (msg) => {
      if (closed || res.writableEnded) return;
      try {
        const eventId = msg.message_id || msg.id || Date.now();
        res.write(`id: ${eventId}\n`);
        res.write(`data: ${JSON.stringify(msg)}\n\n`);
        res.flush?.();
      } catch {}
    };

    bus.on(k, onMsg);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      bus.off(k, onMsg);
      activeBetaStreams.delete(streamEntry);
      const uc = (betaStreamsByUser.get(userId) || 1) - 1;
      if (uc > 0) betaStreamsByUser.set(userId, uc);
      else betaStreamsByUser.delete(userId);
      const cc = (betaStreamsByChannel.get(k) || 1) - 1;
      if (cc > 0) betaStreamsByChannel.set(k, cc);
      else betaStreamsByChannel.delete(k);
      stopBetaStreamHeartbeatIfIdle();
      try {
        const eng = deps.engine;
        if (eng && typeof eng.markChannelClosed === 'function' && req.user?.userId) {
          eng.markChannelClosed(req.user.userId, guildId, channelId);
        }
      } catch {}
    };
    let lastAccessCheck = Date.now();
    let notFound = 0;
    const recheckAccess = async () => {
      if (Date.now() - lastAccessCheck < BETA_STREAM_ACCESS_CHECK_MS) return;
      lastAccessCheck = Date.now();
      try {
        let allowed = !isSessionRevoked(req.user);
        if (allowed) {
          const live = botClient(deps);
          if (!live) return; // Discord is away: keep the reader connected.
          const g = await authorizeGuildAccess(live, guildId, req.user);
          const c = g.ok ? await authorizeChannelAccess(g, channelId, { checkSend: false }) : g;
          // "Not found" can also be Discord not answering, so it has to repeat.
          notFound = c.status === 404 ? notFound + 1 : 0;
          allowed = c.ok || (![401, 403].includes(c.status) && notFound < 2);
        }
        if (!allowed) streamEntry.close();
      } catch {}
    };
    const streamEntry = {
      ping: () => {
        if (closed || res.writableEnded) return;
        recheckAccess();
        try {
          res.write(': ping\n\n');
          res.flush?.();
        } catch {}
      },
      close: () => {
        if (closed) return;
        try { res.end?.(); } catch {}
        cleanup();
      },
    };
    activeBetaStreams.add(streamEntry);
    betaStreamsByUser.set(userId, (betaStreamsByUser.get(userId) || 0) + 1);
    betaStreamsByChannel.set(k, (betaStreamsByChannel.get(k) || 0) + 1);
    ensureBetaStreamHeartbeat();

    req.on('close', cleanup);
    res.on('close', cleanup);
    req.on('error', cleanup);
    res.on('error', cleanup);


    const lastEventId = req.headers['last-event-id'] || req.query.last_event_id || req.query.after;
    if (lastEventId) {
      try {
        const cur = await deps.memoryGet(
          'SELECT created_at, message_id FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ? AND (message_id = ? OR id = ?)',
          [guildId, channelId, String(lastEventId), String(lastEventId)]
        );
        if (cur) {
          const replayRows = await deps.memoryAll(
            `SELECT * FROM beta_discord_messages WHERE guild_id = ? AND channel_id = ?
             AND (created_at > ? OR (created_at = ? AND message_id > ?))
             ORDER BY created_at ASC, message_id ASC LIMIT 50`,
            [guildId, channelId, cur.created_at, cur.created_at, cur.message_id]
          );
          for (const r of replayRows || []) {
            if (closed || res.writableEnded) break;
            const m = rowToMsg(r);
            res.write(`id: ${m.message_id}\n`);
            res.write(`data: ${JSON.stringify(m)}\n\n`);
            res.flush?.();
          }
        }
      } catch {}
    }
  });
}
