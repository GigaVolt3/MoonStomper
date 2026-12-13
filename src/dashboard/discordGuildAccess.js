import { permissionBits, PERM_ADMINISTRATOR, PERM_MANAGE_GUILD } from './guildClaims.js';

const GUILD_CACHE_TTL_MS = 5 * 60 * 1000;
const GUILD_CACHE_MAX = 2000;
const guildCache = new Map();

export function clearDiscordGuildAccessCache() {
  guildCache.clear();
}

async function discordGet(path, { botToken = process.env.DISCORD_TOKEN, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  if (!botToken) return null;
  const res = await fetchImpl(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bot ${botToken}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`Discord API ${res.status}`), { status: res.status });
  return res.json();
}

async function getGuildMetadata(guildId, opts) {
  const key = String(guildId);
  const cached = guildCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const guild = await discordGet(`/guilds/${key}`, opts);
  if (!guild) return null;

  const roles = new Map();
  for (const role of guild.roles || []) {
    roles.set(String(role.id), permissionBits(role.permissions));
  }
  const value = {
    ownerId: String(guild.owner_id || ''),
    roles,
    everyone: roles.get(key) || 0n,
  };
  if (guildCache.size >= GUILD_CACHE_MAX) guildCache.delete(guildCache.keys().next().value);
  guildCache.set(key, { value, expiresAt: Date.now() + GUILD_CACHE_TTL_MS });
  return value;
}

// Bot-token fallback for web nodes that have no live Discord client cache.
// Returns null when the user is not a member of the guild.
export async function getGuildMemberPermissions(guildId, userId, opts = {}) {
  const gid = String(guildId);
  const uid = String(userId);
  const [member, metadata] = await Promise.all([
    discordGet(`/guilds/${gid}/members/${uid}`, opts),
    getGuildMetadata(gid, opts),
  ]);
  if (!member || !metadata) return null;

  let permissions = metadata.everyone;
  for (const roleId of member.roles || []) {
    permissions |= metadata.roles.get(String(roleId)) || 0n;
  }
  return {
    owner: metadata.ownerId === uid,
    admin: (permissions & PERM_ADMINISTRATOR) === PERM_ADMINISTRATOR,
    manageGuild: (permissions & PERM_MANAGE_GUILD) === PERM_MANAGE_GUILD,
  };
}
