import crypto from 'crypto';
import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = _discordPkg;
import { getProfile, saveProfile } from '../database/db.js';
import { memoryGet, memoryAll, memoryRun } from '../database/turso.js';
import { getClient } from '../utils/clientInstance.js';

const SNOWFLAKE_REGEX = /^\d{17,20}$/;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DISCIPLE_LIMIT = 5;
const INVITE_TYPES = new Set(['partner', 'disciple']);

function isValidSnowflake(id) {
  return typeof id === 'string' && SNOWFLAKE_REGEX.test(id);
}

// --- persistence -----------------------------------------------------------
// The bot DM buttons and the app inbox share these functions, so a given
// invitation can only be accepted once. Tests inject their own deps.
function withDeps(overrides = {}) {
  return {
    memoryGet,
    memoryAll,
    memoryRun,
    getProfile,
    saveProfile,
    markTableDirty: () => {},
    ...overrides,
  };
}

function markDirty(deps, table = 'user_invitations') {
  try { deps.markTableDirty?.(table); } catch {}
}

export function invitationLimitFor(profile, otherSect, deps = withDeps()) {
  if (profile?.sect !== 'Velvet Shade') return 1;
  const partners = profile?.partners || [];
  const hasNonVelvet = partners.some((pid) => {
    const partner = deps.getProfile(pid);
    return partner?.sect !== 'Velvet Shade';
  });
  if (hasNonVelvet) return 1;
  return otherSect === 'Velvet Shade' ? 5 : 1;
}

async function purgeExpiredInvites(deps) {
  const now = Date.now();
  try {
    await deps.memoryRun(
      "UPDATE user_invitations SET status = 'expired', updated_at = ? WHERE status = 'pending' AND expires_at <= ?",
      [now, now]
    );
  } catch {}
}

async function namesForUserIds(userIds, deps) {
  const ids = [...new Set((userIds || []).map(String).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => '?').join(', ');
  let rows = [];
  try {
    rows = await deps.memoryAll(
      `SELECT user_id, username, profile_data FROM profiles WHERE user_id IN (${placeholders})`,
      ids
    );
  } catch {
    rows = [];
  }
  const names = new Map();
  for (const row of rows || []) {
    let gameName = '';
    try {
      gameName = JSON.parse(row.profile_data || '{}').game_username || '';
    } catch {}
    names.set(String(row.user_id), gameName || row.username || 'Member');
  }
  return names;
}

function invitationDto(row, names) {
  const inviterName = names.get(String(row.inviter_id)) || 'Member';
  const inviteeName = names.get(String(row.invitee_id)) || 'Member';
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    message: row.message || '',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    expiresAt: Number(row.expires_at) || 0,
    decidedAt: Number(row.decided_at) || 0,
    inviter: { id: String(row.inviter_id), name: inviterName },
    invitee: { id: String(row.invitee_id), name: inviteeName },
  };
}

export async function listInvitations(userId, overrides = {}) {
  const deps = withDeps(overrides);
  const uid = String(userId || '');
  if (!uid) return { incoming: [], outgoing: [], counts: { incoming: 0, outgoing: 0 } };
  await purgeExpiredInvites(deps);
  const rows = await deps.memoryAll(
    `SELECT * FROM user_invitations
     WHERE invitee_id = ? OR inviter_id = ?
     ORDER BY created_at DESC LIMIT 60`,
    [uid, uid]
  ) || [];
  const names = await namesForUserIds(
    rows.flatMap((row) => [row.inviter_id, row.invitee_id]),
    deps
  );
  const incoming = [];
  const outgoing = [];
  for (const row of rows) {
    const dto = invitationDto(row, names);
    if (String(row.invitee_id) === uid) incoming.push(dto);
    else outgoing.push(dto);
  }
  return {
    incoming,
    outgoing,
    counts: {
      incoming: incoming.filter((i) => i.status === 'pending').length,
      outgoing: outgoing.filter((i) => i.status === 'pending').length,
    },
  };
}

export async function createInviteRecord({ type, inviterId, inviteeId, message = '', deps: overrides = {} }) {
  const deps = withDeps(overrides);
  const t = String(type || '');
  const inviter = String(inviterId || '');
  const invitee = String(inviteeId || '');
  if (!INVITE_TYPES.has(t)) return { success: false, code: 'bad_type', error: 'Unknown invitation type.' };
  if (!inviter || !invitee) return { success: false, code: 'bad_member', error: 'Choose a player to invite.' };
  if (inviter === invitee) return { success: false, code: 'self', error: 'You cannot invite yourself.' };
  if (!isValidSnowflake(invitee)) return { success: false, code: 'bad_member', error: 'Invalid member.' };

  const duplicate = await deps.memoryGet(
    "SELECT id FROM user_invitations WHERE type = ? AND inviter_id = ? AND invitee_id = ? AND status = 'pending' LIMIT 1",
    [t, inviter, invitee]
  );
  if (duplicate) {
    return { success: false, code: 'duplicate', error: 'An invitation is already waiting for that player.', invitationId: duplicate.id };
  }

  const inviterProfile = deps.getProfile(inviter);
  const inviteeProfile = deps.getProfile(invitee);

  if (t === 'partner') {
    if ((inviterProfile.partners || []).includes(invitee)) {
      return { success: false, code: 'already_linked', error: 'This user is already your partner.' };
    }
    if ((inviteeProfile.partners || []).includes(inviter)) {
      return { success: false, code: 'already_linked', error: 'This user is already your partner.' };
    }
    const inviterMax = invitationLimitFor(inviterProfile, inviteeProfile.sect, deps);
    if ((inviterProfile.partners || []).length >= inviterMax) {
      return { success: false, code: 'limit', error: `Cannot invite: you have reached your maximum partner limit of ${inviterMax}. Remove an existing partner first.` };
    }
    const inviteeMax = invitationLimitFor(inviteeProfile, inviterProfile.sect, deps);
    if ((inviteeProfile.partners || []).length >= inviteeMax) {
      return { success: false, code: 'limit', error: 'That player is already at their partner limit, so they cannot accept another partner request.' };
    }
  } else {
    if ((inviterProfile.disciples || []).includes(invitee)) {
      return { success: false, code: 'already_linked', error: 'This user is already your disciple.' };
    }
    if ((inviterProfile.disciples || []).length >= DISCIPLE_LIMIT) {
      return { success: false, code: 'limit', error: `Cannot invite: you have already reached your maximum disciple limit of ${DISCIPLE_LIMIT}.` };
    }
  }

  const now = Date.now();
  const id = crypto.randomUUID();
  const expiresAt = now + INVITE_TTL_MS;
  try {
    await deps.memoryRun(
      `INSERT INTO user_invitations (id, type, inviter_id, invitee_id, status, message, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      [id, t, inviter, invitee, String(message || ''), now, now, expiresAt]
    );
  } catch (err) {
    if (/unique|constraint/i.test(String(err?.message || ''))) {
      return { success: false, code: 'duplicate', error: 'An invitation is already waiting for that player.' };
    }
    throw err;
  }
  markDirty(deps);
  return {
    success: true,
    invitation: {
      id,
      type: t,
      status: 'pending',
      createdAt: now,
      expiresAt,
      inviter: { id: inviter },
      invitee: { id: invitee },
    },
  };
}

// Applies the profile link for a claimed invitation. Profiles are re-read
// here so a DM accept and an app accept cannot double-add the same id.
function applyAcceptedInvite(row, deps) {
  const inviter = String(row.inviter_id);
  const invitee = String(row.invitee_id);
  const inviterProfile = deps.getProfile(inviter);
  const inviteeProfile = deps.getProfile(invitee);
  if (row.type === 'partner') {
    const inviterPartners = inviterProfile.partners || [];
    if (!inviterPartners.includes(invitee)) {
      deps.saveProfile(inviter, { partners: [...inviterPartners, invitee] }, inviterProfile.username || '');
    }
    const inviteePartners = inviteeProfile.partners || [];
    if (!inviteePartners.includes(inviter)) {
      deps.saveProfile(invitee, { partners: [...inviteePartners, inviter] }, inviteeProfile.username || '');
    }
    return { linkedAs: 'partner', inviterId: inviter, inviteeId: invitee };
  }
  const disciples = inviterProfile.disciples || [];
  if (!disciples.includes(invitee)) {
    deps.saveProfile(inviter, { disciples: [...disciples, invitee] }, inviterProfile.username || '');
  }
  return { linkedAs: 'disciple', inviterId: inviter, inviteeId: invitee };
}

function validateAccept(row, deps) {
  const inviter = String(row.inviter_id);
  const invitee = String(row.invitee_id);
  if (row.type === 'partner') {
    const inviterProfile = deps.getProfile(inviter);
    const inviteeProfile = deps.getProfile(invitee);
    if ((inviterProfile.partners || []).includes(invitee) && (inviteeProfile.partners || []).includes(inviter)) {
      return { ok: true, alreadyLinked: true };
    }
    const inviterMax = invitationLimitFor(inviterProfile, inviteeProfile.sect, deps);
    if ((inviterProfile.partners || []).length >= inviterMax) {
      return { ok: false, error: `${inviter} is already at their partner limit (${inviterMax}).` };
    }
    const inviteeMax = invitationLimitFor(inviteeProfile, inviterProfile.sect, deps);
    if ((inviteeProfile.partners || []).length >= inviteeMax) {
      return { ok: false, error: `You have reached your maximum number of partners (${inviteeMax}). Remove a partner first.` };
    }
    return { ok: true };
  }
  const inviterProfile = deps.getProfile(inviter);
  if ((inviterProfile.disciples || []).includes(invitee)) return { ok: true, alreadyLinked: true };
  if ((inviterProfile.disciples || []).length >= DISCIPLE_LIMIT) {
    return { ok: false, error: `${inviter} already has the maximum number of disciples (${DISCIPLE_LIMIT}).` };
  }
  return { ok: true };
}

export async function acceptInviteRecord({ inviteId, inviteeId, deps: overrides = {} }) {
  const deps = withDeps(overrides);
  const id = String(inviteId || '');
  const uid = String(inviteeId || '');
  const row = await deps.memoryGet('SELECT * FROM user_invitations WHERE id = ?', [id]);
  if (!row) return { success: false, code: 'not_found', error: 'Invitation not found.' };
  if (String(row.invitee_id) !== uid) {
    return { success: false, code: 'forbidden', error: 'This invitation is not yours.' };
  }
  if (row.status === 'accepted') return { success: true, already: true, status: 'accepted' };
  if (row.status !== 'pending') {
    return { success: false, code: row.status, error: `This invitation is ${row.status}.` };
  }
  const now = Date.now();
  if (Number(row.expires_at) <= now) {
    await deps.memoryRun("UPDATE user_invitations SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'", [now, id]);
    markDirty(deps);
    return { success: false, code: 'expired', error: 'This invitation has expired.' };
  }
  const verdict = validateAccept(row, deps);
  if (!verdict.ok) return { success: false, code: 'limit', error: verdict.error };

  // Claim first: exactly one process/button wins the pending -> accepted
  // transition. Losing callers see "accepted" and report success.
  const claim = await deps.memoryRun(
    "UPDATE user_invitations SET status = 'accepted', updated_at = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    [now, now, id]
  );
  if (!claim?.rowsAffected) {
    const current = await deps.memoryGet('SELECT status FROM user_invitations WHERE id = ?', [id]);
    if (current?.status === 'accepted') return { success: true, already: true, status: 'accepted' };
    return { success: false, code: current?.status || 'conflict', error: `This invitation is ${current?.status || 'no longer pending'}.` };
  }
  if (!verdict.alreadyLinked) applyAcceptedInvite(row, deps);
  markDirty(deps);
  return { success: true, status: 'accepted', type: row.type, inviterId: String(row.inviter_id) };
}

export async function declineInviteRecord({ inviteId, inviteeId, deps: overrides = {} }) {
  const deps = withDeps(overrides);
  const id = String(inviteId || '');
  const uid = String(inviteeId || '');
  const row = await deps.memoryGet('SELECT * FROM user_invitations WHERE id = ?', [id]);
  if (!row) return { success: false, code: 'not_found', error: 'Invitation not found.' };
  if (String(row.invitee_id) !== uid) {
    return { success: false, code: 'forbidden', error: 'This invitation is not yours.' };
  }
  if (row.status === 'declined') return { success: true, already: true, status: 'declined' };
  if (row.status !== 'pending') {
    return { success: false, code: row.status, error: `This invitation is ${row.status}.` };
  }
  const now = Date.now();
  const res = await deps.memoryRun(
    "UPDATE user_invitations SET status = 'declined', updated_at = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    [now, now, id]
  );
  markDirty(deps);
  if (!res?.rowsAffected) return { success: true, already: true, status: 'declined' };
  return { success: true, status: 'declined', inviterId: String(row.inviter_id) };
}

export async function cancelInviteRecord({ inviteId, inviterId, deps: overrides = {} }) {
  const deps = withDeps(overrides);
  const id = String(inviteId || '');
  const uid = String(inviterId || '');
  const row = await deps.memoryGet('SELECT * FROM user_invitations WHERE id = ?', [id]);
  if (!row) return { success: false, code: 'not_found', error: 'Invitation not found.' };
  if (String(row.inviter_id) !== uid) {
    return { success: false, code: 'forbidden', error: 'Only the sender can cancel this invitation.' };
  }
  if (row.status !== 'pending') {
    return { success: false, code: row.status, error: `This invitation is ${row.status}.` };
  }
  const now = Date.now();
  await deps.memoryRun(
    "UPDATE user_invitations SET status = 'cancelled', updated_at = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    [now, now, id]
  );
  markDirty(deps);
  return { success: true, status: 'cancelled' };
}

export async function extendInviteRecord({ inviteId, inviterId, deps: overrides = {} }) {
  const deps = withDeps(overrides);
  const id = String(inviteId || '');
  const uid = String(inviterId || '');
  const row = await deps.memoryGet('SELECT * FROM user_invitations WHERE id = ?', [id]);
  if (!row) return { success: false, code: 'not_found', error: 'Invitation not found.' };
  if (String(row.inviter_id) !== uid) {
    return { success: false, code: 'forbidden', error: 'Only the sender can resend this invitation.' };
  }
  if (row.status !== 'pending') {
    return { success: false, code: row.status, error: `This invitation is ${row.status}.` };
  }
  const now = Date.now();
  if (Number(row.expires_at) <= now) {
    return { success: false, code: 'expired', error: 'This invitation has expired. Send a new one.' };
  }
  const expiresAt = now + INVITE_TTL_MS;
  await deps.memoryRun(
    'UPDATE user_invitations SET expires_at = ?, updated_at = ? WHERE id = ? AND status = ?',
    [expiresAt, now, id, 'pending']
  );
  markDirty(deps);
  return { success: true, invitation: { ...row, expires_at: expiresAt, updated_at: now } };
}

// --- Discord DM bridge -----------------------------------------------------
function inviteButtons(type, inviterId, inviteeId, invitationId = null) {
  // New buttons carry the invitation id (custom ids are capped at 100
  // chars), so a declined, cancelled or expired invitation cannot be
  // revived by clicking Accept on an old DM. Old buttons have no id and
  // only resolve while a pending row exists.
  const withId = (prefix) => {
    const id = `${prefix}${type}_${inviterId}_${inviteeId}${invitationId ? `_${invitationId}` : ''}`;
    return id.length <= 100 ? id : `${prefix}${type}_${inviterId}_${inviteeId}`;
  };
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(withId('btn_accept_'))
      .setLabel('Accept')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(withId('btn_decline_'))
      .setLabel('Decline')
      .setStyle(ButtonStyle.Danger)
  );
}

export async function sendInvitationDm({ type, inviterId, inviteeId, invitationId = null }) {
  const client = getClient();
  if (!client) return { sent: false, error: 'Discord bot client is not active.' };
  const inviteeUser = await client.users.fetch(inviteeId).catch(() => null);
  if (!inviteeUser) return { sent: false, error: 'Could not find selected user in Discord.' };
  const label = type === 'partner' ? 'Partner invite' : 'Disciple invite';
  const sent = await inviteeUser.send({
    content: `**${label}**\n<@${inviterId}> invited you to be their ${type}. Accept or decline below, or open Me > Invitations in the app.`,
    components: [inviteButtons(type, inviterId, inviteeId, invitationId)]
  }).then(() => true).catch(() => false);
  if (!sent) {
    return {
      sent: false,
      error: `Could not send a DM to <@${inviteeId}>. They can still accept in Me > Invitations.`
    };
  }
  return { sent: true };
}

// --- public invite senders (kept signatures; now persistent) ---------------
export async function sendPartnerInvite(inviterId, inviteeId, deps = {}) {
  if (!isValidSnowflake(inviteeId)) return { success: false, error: 'Invalid member.' };
  if (inviterId === inviteeId) return { success: false, error: 'You cannot invite yourself as a partner.' };
  if (!getClient()) return { success: false, error: 'Discord bot client is not active.' };

  const created = await createInviteRecord({ type: 'partner', inviterId, inviteeId, deps });
  if (!created.success) return { success: false, error: created.error };
  const dm = await sendInvitationDm({ type: 'partner', inviterId, inviteeId, invitationId: created.invitation.id });
  if (!dm.sent) {
    return { success: true, dmSent: false, invitationId: created.invitation.id, warning: dm.error, message: `Invitation created for <@${inviteeId}>. They can accept it in Me > Invitations.` };
  }
  return { success: true, dmSent: true, invitationId: created.invitation.id, message: `Invitation sent to <@${inviteeId}>.` };
}

export async function sendDiscipleInvite(inviterId, inviteeId, deps = {}) {
  if (!isValidSnowflake(inviteeId)) return { success: false, error: 'Invalid member.' };
  if (inviterId === inviteeId) return { success: false, error: 'You cannot invite yourself as a disciple.' };
  if (!getClient()) return { success: false, error: 'Discord bot client is not active.' };

  const created = await createInviteRecord({ type: 'disciple', inviterId, inviteeId, deps });
  if (!created.success) return { success: false, error: created.error };
  const dm = await sendInvitationDm({ type: 'disciple', inviterId, inviteeId, invitationId: created.invitation.id });
  if (!dm.sent) {
    return { success: true, dmSent: false, invitationId: created.invitation.id, warning: dm.error, message: `Invitation created for <@${inviteeId}>. They can accept it in Me > Invitations.` };
  }
  return { success: true, dmSent: true, invitationId: created.invitation.id, message: `Invitation sent to <@${inviteeId}>.` };
}

// DM buttons sent before ids were embedded carry only the two user ids;
// those resolve the latest pending row and nothing else. With an id, the
// row is resolved strictly by id. No matching pending row means the
// invitation is gone (declined, cancelled, expired or never existed).
export async function acceptInviteForParties({ type, inviterId, inviteeId, inviteId = null, deps: overrides = {} }) {
  const invalid = { success: false, code: 'not_found', error: 'This invitation is no longer valid.' };
  if (inviteId) {
    const result = await acceptInviteRecord({ inviteId, inviteeId, deps: overrides });
    return result.code === 'not_found' ? invalid : result;
  }
  const deps = withDeps(overrides);
  const pending = await deps.memoryGet(
    "SELECT id FROM user_invitations WHERE type = ? AND inviter_id = ? AND invitee_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    [type, inviterId, inviteeId]
  );
  if (!pending) return invalid;
  return acceptInviteRecord({ inviteId: pending.id, inviteeId, deps: overrides });
}

export async function declineInviteForParties({ type, inviterId, inviteeId, inviteId = null, deps: overrides = {} }) {
  if (inviteId) return declineInviteRecord({ inviteId, inviteeId, deps: overrides });
  const deps = withDeps(overrides);
  const pending = await deps.memoryGet(
    "SELECT id FROM user_invitations WHERE type = ? AND inviter_id = ? AND invitee_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    [type, inviterId, inviteeId]
  );
  if (!pending) return { success: true, already: true, status: 'declined' };
  return declineInviteRecord({ inviteId: pending.id, inviteeId, deps: overrides });
}
