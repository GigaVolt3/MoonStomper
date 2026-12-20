// Profile picture source selection: Discord avatar or linked Where Winds Meet avatar.
// Default (auto): custom Discord picture first, then linked in-game picture,
// then Discord's default placeholder picture.
export const AVATAR_SOURCES = ['auto', 'discord', 'wwm'];

export function normalizeAvatarSource(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return raw === 'discord' || raw === 'wwm' ? raw : 'auto';
}

export function isDefaultDiscordAvatar(url) {
  const text = String(url ?? '').trim();
  if (!text) return true;
  return /cdn\.discordapp\.com\/embed\/avatars\//i.test(text) || /\/embed\/avatars\//i.test(text);
}

export function resolveProfileAvatar({ preference, discordAvatar, wwmAvatar } = {}) {
  const pref = normalizeAvatarSource(preference);
  const discord = String(discordAvatar ?? '').trim();
  const wwm = String(wwmAvatar ?? '').trim();

  if (pref === 'discord') {
    if (discord) return { url: discord, source: 'discord', preference: pref };
    if (wwm) return { url: wwm, source: 'wwm', preference: pref };
    return { url: '', source: '', preference: pref };
  }
  if (pref === 'wwm') {
    if (wwm) return { url: wwm, source: 'wwm', preference: pref };
    if (discord) return { url: discord, source: 'discord', preference: pref };
    return { url: '', source: '', preference: pref };
  }
  // auto: real Discord picture first, else game picture, else Discord placeholder.
  if (discord && !isDefaultDiscordAvatar(discord)) {
    return { url: discord, source: 'discord', preference: pref };
  }
  if (wwm) return { url: wwm, source: 'wwm', preference: pref };
  if (discord) return { url: discord, source: 'discord', preference: pref };
  return { url: '', source: '', preference: pref };
}

export async function loadUserAvatarSettings(userId, { fallbackDiscordAvatar = '' } = {}) {
  const uid = String(userId ?? '');
  let discordAvatar = String(fallbackDiscordAvatar ?? '').trim();
  let wwmAvatar = '';
  let wwmLinked = false;
  let preference = 'auto';

  try {
    const { getAppUser } = await import('./appAccounts.js');
    const appUser = await getAppUser(uid);
    if (appUser?.avatar) discordAvatar = String(appUser.avatar).trim();
  } catch {}
  try {
    const { wwmDb } = await import('../wwm/wwmDb.js');
    const linkRow = await wwmDb.getLink(uid);
    if (linkRow?.link_json) {
      wwmLinked = true;
      try {
        const link = JSON.parse(linkRow.link_json);
        wwmAvatar = String(link?.avatarUrl || '').trim();
      } catch {}
    }
  } catch {}
  try {
    const { memoryGet } = await import('../database/turso.js');
    const row = await memoryGet('SELECT profile_data FROM profiles WHERE user_id = ?', [uid]);
    if (row?.profile_data) {
      try {
        const parsed = JSON.parse(row.profile_data);
        preference = normalizeAvatarSource(parsed?.avatar_source);
      } catch {}
    }
  } catch {}

  const resolved = resolveProfileAvatar({ preference, discordAvatar, wwmAvatar });
  return {
    ...resolved,
    preference,
    discordAvatar,
    wwmAvatar,
    wwmLinked,
  };
}
