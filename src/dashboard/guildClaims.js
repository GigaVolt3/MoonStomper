// Shared guild-claim resolution for every authentication path (web OAuth and
// app password/OTP). Approved-guild membership is the gate; admin capability
// comes from Discord owner / Administrator / ManageGuild.

export const PERM_ADMINISTRATOR = 0x8n;
export const PERM_MANAGE_GUILD = 0x20n;

export function permissionBits(value) {
  try {
    return BigInt(value ?? 0);
  } catch {
    return 0n;
  }
}

export function computeGuildClaims({ userId, ownerId, memberships = [], approvedGuildIds = [] }) {
  const approved = new Set((approvedGuildIds || []).map(String));
  const sharedGuilds = [];
  const managedGuilds = [];

  for (const guild of memberships || []) {
    if (!guild?.member) continue;
    const guildId = String(guild.id || '');
    if (!guildId || !approved.has(guildId)) continue;
    sharedGuilds.push(guildId);
    if (guild.owner || guild.admin || guild.manageGuild) managedGuilds.push(guildId);
  }

  const isOwner = Boolean(ownerId) && String(userId) === String(ownerId);
  return {
    role: isOwner ? 'owner' : managedGuilds.length ? 'server_admin' : 'user',
    sharedGuilds,
    managedGuilds,
    allowed: isOwner || sharedGuilds.length > 0,
  };
}
