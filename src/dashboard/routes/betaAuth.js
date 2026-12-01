import { ChannelType, PermissionFlagsBits } from '../../utils/discordConstants.js';
import { getBotOwnerId } from '../../utils/constants.js';


export const TEXT_CHANNEL_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement
]);

export function getConfiguredOwnerId() {
  return String(getBotOwnerId());
}





export function isBotOwner(userId, role) {
  const ownerId = getConfiguredOwnerId();
  if (userId && String(userId) === ownerId) return true;
  if (role === 'owner') return true;
  return false;
}

export function getBotClient(deps) {
  try {
    const c = deps.getClientInstance ? deps.getClientInstance() : null;
    if (c && !c.isDummy) return c;
  } catch {}
  return null;
}

export async function fetchGuild(client, guildId) {
  if (!client || !guildId) return null;
  try {
    return client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId);
  } catch {
    return null;
  }
}

export async function fetchMember(guild, userId) {
  if (!guild || !userId) return null;
  try {
    return guild.members.cache.get(userId) || await guild.members.fetch(userId);
  } catch {
    return null;
  }
}








const MEMBER_CACHE_MAX = 2000;
const MEMBER_CACHE_TTL_MS = 5 * 60 * 1000;
const MEMBER_MISS_TTL_MS = 30 * 1000;
const memberCache = new Map();

function memberCacheGet(guildId, userId) {
  const hit = memberCache.get(`${guildId}:${userId}`);
  if (!hit) return undefined;
  const ttl = hit.member ? MEMBER_CACHE_TTL_MS : MEMBER_MISS_TTL_MS;
  if (Date.now() - hit.at > ttl) { memberCache.delete(`${guildId}:${userId}`); return undefined; }
  return hit.member;
}

function memberCacheSet(guildId, userId, member) {
  memberCache.set(`${guildId}:${userId}`, { at: Date.now(), member: member || null });
  while (memberCache.size > MEMBER_CACHE_MAX) {
    memberCache.delete(memberCache.keys().next().value);
  }
}

export async function resolveMemberCached(guild, userId) {
  if (!guild || !userId) return null;
  try {
    const fast = guild.members.cache.get(userId);
    if (fast) return fast;
    const cached = memberCacheGet(guild.id, userId);
    if (cached !== undefined) return cached;
    const fresh = await guild.members.fetch(userId).catch(() => null);
    memberCacheSet(guild.id, userId, fresh);
    return fresh;
  } catch {
    return null;
  }
}



export function resetMemberCache() {
  memberCache.clear();
}

export function getBotMember(guild, client) {
  if (!guild || !client) return null;
  return guild.members?.me || guild.members?.cache?.get(client.user?.id) || null;
}






export async function authorizeGuildAccess(client, guildId, user) {
  if (!guildId) {
    return { ok: false, status: 400, error: 'Guild ID is required.' };
  }

  const guild = await fetchGuild(client, guildId);
  if (!guild) {
    return { ok: false, status: 404, error: 'Guild not found or bot is not in this guild.' };
  }

  let bot = getBotMember(guild, client);
  if (!bot && client.user?.id) {
    bot = await resolveMemberCached(guild, client.user.id);
  }
  if (!bot) {
    return { ok: false, status: 403, error: 'Bot is not an active member of this guild.' };
  }

  const userId = user?.userId ? String(user.userId) : '';
  const userRole = user?.role || '';
  const isOwner = isBotOwner(userId, userRole);

  let member = userId ? await resolveMemberCached(guild, userId) : null;


  if (isOwner) {
    const effectiveMember = member || bot;
    return {
      ok: true,
      guild,
      member: effectiveMember,
      bot,
      isOwner: true,
      isGuildOwner: guild.ownerId === userId,
      isAdmin: true,
      hasPersonalMembership: Boolean(member)
    };
  }

  if (!member) {
    return { ok: false, status: 403, error: 'You are not a member of this server.' };
  }

  const isGuildOwner = guild.ownerId === userId;
  let isAdmin = isGuildOwner;
  try {
    if (!isAdmin && member.permissions?.has(PermissionFlagsBits.Administrator)) {
      isAdmin = true;
    }
  } catch {}

  return {
    ok: true,
    guild,
    member,
    bot,
    isOwner: false,
    isGuildOwner,
    isAdmin,
    hasPersonalMembership: true
  };
}







export async function authorizeChannelAccess(guildAuth, channelId, { checkSend = false } = {}) {
  if (!guildAuth || !guildAuth.ok) return guildAuth;
  if (!channelId) {
    return { ok: false, status: 400, error: 'Channel ID is required.' };
  }

  const { guild, member, bot, isOwner, isGuildOwner, isAdmin } = guildAuth;

  let ch = (typeof channelId === 'object' && channelId !== null && channelId.id)
    ? channelId
    : guild.channels?.cache?.get(String(channelId));

  if (!ch && guild.channels?.fetch) {
    try {
      ch = await guild.channels.fetch(String(channelId));
    } catch {
      ch = null;
    }
  }

  if (!ch) {
    return { ok: false, status: 404, error: 'Channel not found in this server.' };
  }

  const isEligible = TEXT_CHANNEL_TYPES.has(ch.type) && !(typeof ch.isThread === 'function' && ch.isThread());
  if (!isEligible) {
    return { ok: false, status: 400, error: 'Channel is not an eligible text channel.' };
  }


  let bp = null;
  let botCanRead = false;
  let botCanSend = false;
  try {
    bp = ch.permissionsFor ? ch.permissionsFor(bot) : null;
    if (bp && typeof bp.has === 'function') {
      botCanRead = Boolean(bp.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]));
      botCanSend = Boolean(bp.has(PermissionFlagsBits.SendMessages));
    }
  } catch {}

  if (!botCanRead) {
    return { ok: false, status: 403, error: 'Bot lacks read permissions for this channel.' };
  }

  if (checkSend && !botCanSend) {
    return { ok: false, status: 403, error: 'Bot lacks permission to send messages in this channel.' };
  }


  if (isOwner || isGuildOwner || isAdmin) {
    return {
      ok: true,
      channel: ch,
      canSend: botCanSend,
      isOwner: Boolean(isOwner),
      isGuildOwner: Boolean(isGuildOwner),
      isAdmin: Boolean(isAdmin)
    };
  }


  let mp = null;
  let memberCanRead = false;
  let memberCanSend = false;
  try {
    mp = ch.permissionsFor ? ch.permissionsFor(member) : null;
    if (mp && typeof mp.has === 'function') {
      memberCanRead = Boolean(mp.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]));
      memberCanSend = Boolean(mp.has(PermissionFlagsBits.SendMessages));
    }
  } catch {}

  if (!memberCanRead) {
    return { ok: false, status: 403, error: 'You do not have permission to view this channel.' };
  }

  const canSend = memberCanSend && botCanSend;
  if (checkSend && !memberCanSend) {
    return { ok: false, status: 403, error: 'You do not have permission to send messages in this channel.' };
  }

  return {
    ok: true,
    channel: ch,
    canSend,
    isOwner: false,
    isGuildOwner: false,
    isAdmin: false
  };
}
