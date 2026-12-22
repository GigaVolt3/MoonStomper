import { LRUCache } from 'lru-cache';

const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;

// Profiles are shared by all servers, so most registered players are not in a
// given server. Remembering that for a while saves asking Discord every sync.
const knownAbsent = new LRUCache({ max: 20000, ttl: 10 * 60 * 1000 });

/**
 * Looks one member up. `left` is true only when Discord says the user is not in
 * the server; after a timeout or rate limit both fields are empty, and callers
 * must not treat that as a departure.
 */
export async function findGuildMember(guild, userId) {
  const cached = guild.members.cache.get(userId);
  if (cached) return { member: cached, left: false };
  try {
    const member = await guild.members.fetch(userId);
    return { member: member || null, left: false };
  } catch (err) {
    return { member: null, left: err?.code === UNKNOWN_MEMBER || err?.code === UNKNOWN_USER };
  }
}

/**
 * Returns the members of the server among the given user IDs. The bot caches at
 * most 200 members per server, so the cache alone misses people.
 */
/**
 * Members holding a role named "leader". The cache only keeps about 200
 * members per server, so when it looks incomplete the full member list is
 * fetched instead of silently skipping uncached leaders.
 */
export async function guildLeaderMembers(guild) {
  const isLeader = (m) => m.roles?.cache?.some(r => String(r.name || '').toLowerCase() === 'leader');
  let members = guild.members.cache;
  const incomplete = guild.memberCount != null && members.size < guild.memberCount;
  if (incomplete) {
    try {
      const fetched = await guild.members.fetch();
      if (fetched && fetched.size > 0) members = fetched;
    } catch {}
  }
  return [...members.values()].filter(isLeader);
}

export async function fetchMembersByIds(guild, userIds) {
  const found = new Map();
  const missing = [];
  for (const id of new Set(userIds)) {
    const cached = guild.members.cache.get(id);
    if (cached) found.set(id, cached);
    else if (!knownAbsent.has(`${guild.id}:${id}`)) missing.push(id);
  }

  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    try {
      const members = await guild.members.fetch({ user: chunk, time: 15000 });
      for (const id of chunk) {
        const member = members.get(id);
        if (member) found.set(id, member);
        else knownAbsent.set(`${guild.id}:${id}`, true);
      }
    } catch (err) {
      console.warn(`[Members] Could not load ${chunk.length} members of ${guild.id}: ${err.message}`);
      break;
    }
  }
  return found;
}
