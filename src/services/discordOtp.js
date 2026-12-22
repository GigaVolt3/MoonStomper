import { LRUCache } from 'lru-cache';
import { getClient } from '../utils/clientInstance.js';

const DISCORD_API = 'https://discord.com/api/v10';
const SNOWFLAKE_RE = /^\d{15,20}$/;
const MAX_APPROVED_GUILDS = 10;
const missCache = new LRUCache({ max: 2000, ttl: 5 * 60 * 1000 });
let approvedGuildCache = { at: 0, ids: null };

async function getApprovedGuildIds() {
  if (approvedGuildCache.ids && Date.now() - approvedGuildCache.at < 60 * 1000) {
    return approvedGuildCache.ids;
  }
  try {
    const { memoryAll } = await import('../database/turso.js');
    const rows = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
    const ids = new Set((rows || []).map(row => String(row.guild_id)));
    approvedGuildCache = { at: Date.now(), ids };
    return ids;
  } catch {
    return null;
  }
}

export function getInviteUrl() {
  return process.env.DISCORD_INVITE_URL || process.env.DISCORD_COMMUNITY_INVITE || '';
}

function botToken() {
  return process.env.DISCORD_TOKEN || '';
}

function authHeaders() {
  return {
    Authorization: `Bot ${botToken()}`,
    'Content-Type': 'application/json'
  };
}

async function discordRequest(pathname, options = {}) {
  if (!botToken()) {
    return { ok: false, status: 0, code: 'BOT_OFFLINE', data: null };
  }
  try {
    const res = await fetch(`${DISCORD_API}${pathname}`, {
      ...options,
      signal: AbortSignal.timeout(8000),
      headers: { ...authHeaders(), ...(options.headers || {}) }
    });
    let data = null;
    try { data = await res.json(); } catch {}
    return { ok: res.ok, status: res.status, data, code: data?.code };
  } catch (e) {
    return { ok: false, status: 0, code: 'NETWORK', error: e };
  }
}

function normalizeUser(user) {
  if (!user) return null;
  const avatar = user.avatar
    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
    : `https://cdn.discordapp.com/embed/avatars/${Number(user.discriminator || 0) % 5}.png`;
  return {
    id: String(user.id),
    username: user.username,
    globalName: user.globalName || user.global_name || user.displayName || null,
    avatar,
    bot: Boolean(user.bot)
  };
}

function memberMatches(member, handle) {
  const user = member?.user || member;
  if (!user || user.bot) return false;
  const candidates = [user.username, user.globalName, user.global_name, member?.nick]
    .filter(Boolean)
    .map(v => String(v).toLowerCase());
  return candidates.includes(handle);
}

function liveClient(client) {
  return client && !client.isDummy && client.users && typeof client.users.fetch === 'function'
    ? client
    : null;
}

async function resolveWithClient(client, identifier) {
  if (!client) return null;
  if (SNOWFLAKE_RE.test(identifier)) {
    try {
      return normalizeUser(await client.users.fetch(identifier, { force: true }));
    } catch (e) {
      if (e?.code === 10013) return { notFound: true };
      return null;
    }
  }

  const handle = identifier.toLowerCase();
  const cached = client.users?.cache?.find(u =>
    !u.bot && (String(u.username).toLowerCase() === handle
      || String(u.globalName || '').toLowerCase() === handle)
  );
  if (cached) return normalizeUser(cached);

  const guilds = client.guilds?.cache ? [...client.guilds.cache.values()] : [];
  const approved = await getApprovedGuildIds();
  const allowedGuilds = approved ? guilds.filter(g => approved.has(String(g.id))) : guilds;
  for (const guild of allowedGuilds.slice(0, MAX_APPROVED_GUILDS)) {
    try {
      const members = await guild.members.search({ query: identifier, limit: 10 });
      const hit = members?.find?.(m => memberMatches(m, handle))
        || (members?.values ? [...members.values()].find(m => memberMatches(m, handle)) : null);
      if (hit) return normalizeUser(hit.user || hit);
    } catch {}
  }
  return null;
}

async function resolveWithRest(identifier) {
  if (SNOWFLAKE_RE.test(identifier)) {
    const res = await discordRequest(`/users/${identifier}`);
    if (res.status === 404 || res.code === 10013) return { notFound: true };
    if (!res.ok) return null;
    return normalizeUser(res.data);
  }

  const handle = identifier.toLowerCase();
  const approved = await getApprovedGuildIds();
  if (!approved || approved.size === 0) return null;
  for (const guildId of [...approved].slice(0, MAX_APPROVED_GUILDS)) {
    const search = await discordRequest(
      `/guilds/${encodeURIComponent(guildId)}/members/search?query=${encodeURIComponent(identifier)}&limit=10`
    );
    if (!search.ok || !Array.isArray(search.data)) continue;
    const hit = search.data.find(m => memberMatches(m, handle));
    if (hit) return normalizeUser(hit.user);
  }
  return null;
}

export async function resolveDiscordUser(identifier, { client = getClient() } = {}) {
  const raw = String(identifier || '').trim().replace(/^<@!?(\d+)>$/, '$1').replace(/^@/, '');
  if (!raw) return { ok: false, code: 'INVALID_IDENTIFIER', error: 'Enter your Discord User ID or username.' };

  const missKey = raw.toLowerCase();
  if (!SNOWFLAKE_RE.test(raw) && missCache.has(missKey)) {
    return {
      ok: false,
      code: 'UNKNOWN_USER',
      error: 'Could not find that Discord user. Use your numeric Discord ID (Developer Mode → Copy User ID).'
    };
  }

  const live = liveClient(client);
  let user = await resolveWithClient(live, raw);
  if (user?.notFound) {
    return {
      ok: false,
      code: 'UNKNOWN_USER',
      error: 'No Discord account matches that ID or username. Check the ID and try again.'
    };
  }
  if (!user) user = await resolveWithRest(raw);

  if (!user) {
    if (!botToken() && !live) {
      return { ok: false, code: 'BOT_OFFLINE', error: 'Discord verification is temporarily unavailable.' };
    }
    if (!SNOWFLAKE_RE.test(raw)) missCache.set(missKey, true);
    return {
      ok: false,
      code: 'UNKNOWN_USER',
      error: 'Could not find that Discord user. Use your numeric Discord ID (Developer Mode → Copy User ID).'
    };
  }
  if (user.bot) {
    return { ok: false, code: 'UNKNOWN_USER', error: 'Bot accounts cannot register.' };
  }
  return { ok: true, user };
}

function otpMessage(code, purpose) {
  const warning = 'Never share this code with anyone. MoonStomper staff will never ask you for it.';
  if (purpose === 'password_reset') {
    return `**Password reset code**\n\nYour verification code is:\n\n**${code}**\n\nIt expires in 5 minutes and can only be used once. ${warning}\n\nIf you did not request this, you can ignore this message.`;
  }
  return `**Your MoonStomper code**\n\nYour verification code is:\n\n**${code}**\n\nIt expires in 5 minutes and can only be used once. ${warning}`;
}

function dmClosedResult(context = '') {
  return {
    ok: false,
    code: 'DM_CLOSED',
    error: 'We could not send you a Discord DM. Join the MoonStomper server (or allow direct messages from server members), then request a new code.',
    inviteUrl: getInviteUrl(),
    context
  };
}

async function sendWithClient(client, user, content) {
  try {
    let target;
    try {
      target = await client.users.fetch(user.id, { force: true });
    } catch {
      target = client.users.cache.get(user.id);
    }
    if (!target) return { ok: false, code: 'DM_FAILED', error: 'Discord user is unavailable.' };
    const channel = await target.createDM();
    await channel.send(content);
    return { ok: true };
  } catch (e) {
    if (e?.code === 50007 || e?.code === 50001 || e?.status === 403) return dmClosedResult(e?.code);
    if (e?.code === 10013) return { ok: false, code: 'UNKNOWN_USER', error: 'That Discord account no longer exists.' };
    console.warn('[OTP DM] send failed:', e?.message || e);
    return { ok: false, code: 'DM_FAILED', error: 'Discord could not deliver the message. Please try again.' };
  }
}

async function sendWithRest(user, content) {
  const channel = await discordRequest('/users/@me/channels', {
    method: 'POST',
    body: JSON.stringify({ recipient_id: user.id })
  });
  if (!channel.ok) {
    if (channel.code === 50007 || channel.status === 403) return dmClosedResult(channel.code);
    if (channel.code === 10013) return { ok: false, code: 'UNKNOWN_USER', error: 'That Discord account no longer exists.' };
    if (channel.code === 'BOT_OFFLINE') {
      return { ok: false, code: 'BOT_OFFLINE', error: 'Discord verification is temporarily unavailable.' };
    }
    return { ok: false, code: 'DM_FAILED', error: 'Discord could not open a DM with you. Please try again.' };
  }

  const sent = await discordRequest(`/channels/${channel.data.id}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content })
  });
  if (!sent.ok) {
    if (sent.code === 50007 || sent.status === 403) return dmClosedResult(sent.code);
    return { ok: false, code: 'DM_FAILED', error: 'Discord could not deliver the message. Please try again.' };
  }
  return { ok: true };
}

export async function sendOtpDM({ discordUserId, code, purpose = 'signup', client = getClient() } = {}) {
  const content = otpMessage(code, purpose);
  const live = liveClient(client);
  const user = { id: String(discordUserId) };
  if (live) {
    const result = await sendWithClient(live, user, content);
    if (result.ok || result.code !== 'DM_FAILED') return result;
  }
  return sendWithRest(user, content);
}