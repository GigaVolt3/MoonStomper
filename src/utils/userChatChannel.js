import { LRUCache } from 'lru-cache';

const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = parseInt(process.env.USER_CHAT_CHANNEL_CACHE_MAX ?? '500', 10);

const _dmChannelCache = new LRUCache({
  max: Number.isFinite(MAX_ENTRIES) && MAX_ENTRIES > 0 ? MAX_ENTRIES : 500,
  ttl: TTL_MS,
  updateAgeOnGet: false,
});

export const DM_CHANNEL_CACHE_TTL_MS = TTL_MS;
export function __clearUserChatChannelCache() { _dmChannelCache.clear(); }

export async function resolveUserChatChannel(clientInstance, userId) {
  const fallback = `web-chat-${userId}`;
  if (!clientInstance || !userId || userId.startsWith('guest_')) return fallback;
  const cached = _dmChannelCache.get(userId);
  if (cached) return cached;
  try {
    const discordUser = await clientInstance.users.fetch(userId);
    if (!discordUser) return fallback;
    const dmChannel = await discordUser.createDM();
    const channelId = dmChannel?.id || fallback;
    _dmChannelCache.set(userId, channelId);
    return channelId;
  } catch {
    return fallback;
  }
}
