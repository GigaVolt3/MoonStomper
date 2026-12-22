import crypto from 'crypto';
import { appGet, appAll, appRun, appTransaction, markAppChatDirty } from '../database/appChatDb.js';

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_GROUP_MEMBERS = 50;
export const MAX_ATTACHMENTS = 10;
export const DEFAULT_PAGE_SIZE = 30;

export class MessagingError extends Error {
  constructor(message, { code = 'MESSAGING_ERROR', status = 400 } = {}) {
    super(message);
    this.name = 'MessagingError';
    this.code = code;
    this.status = status;
  }
}

function fail(message, code, status = 400) {
  throw new MessagingError(message, { code, status });
}

function placeholders(count) {
  return new Array(count).fill('?').join(',');
}

function dmKey(a, b) {
  return [String(a), String(b)].sort().join(':');
}

function escapeLike(value) {
  return String(value || '').replace(/[\\%_]/g, ch => '\\' + ch);
}

function clampLimit(value, fallback = DEFAULT_PAGE_SIZE, max = 100) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

export function userSummary(row) {
  if (!row) return null;
  return {
    id: row.discord_user_id || row.user_id,
    // Public handle is the Discord username; app username is only a fallback.
    username: row.discord_username || row.username || null,
    appUsername: row.username || null,
    displayName: row.display_name || row.discord_username || row.username || 'Unknown',
    avatar: row.avatar || null,
    lastSeenAt: row.last_seen_at || null
  };
}

export async function isBlockedBetween(a, b) {
  const first = String(a || '');
  const second = String(b || '');
  if (!first || !second || first === second) return false;
  const row = await appGet(
    `SELECT 1 AS hit FROM user_blocks
     WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1`,
    [first, second, second, first]
  );
  return Boolean(row);
}

export async function blockedUserIdsFor(userId) {
  const uid = String(userId || '');
  if (!uid) return new Set();
  const rows = await appAll(
    'SELECT blocker_id, blocked_id FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?',
    [uid, uid]
  );
  return new Set(rows.map(row => (row.blocker_id === uid ? row.blocked_id : row.blocker_id)));
}

export async function blockUser(userId, targetId) {
  const blocker = String(userId || '');
  const blocked = String(targetId || '');
  if (!blocked) fail('Choose a user to block.', 'INVALID_TARGET');
  if (blocker === blocked) fail('You cannot block yourself.', 'INVALID_TARGET');
  const target = await appGet('SELECT discord_user_id FROM app_users WHERE discord_user_id = ?', [blocked]);
  if (!target) fail('That user does not have a MoonStomper account.', 'USER_NOT_FOUND', 404);
  await appRun(
    'INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
    [blocker, blocked, Date.now()]
  );
  return { ok: true, userId: blocked, blocked: true };
}

export async function unblockUser(userId, targetId) {
  const blocker = String(userId || '');
  const blocked = String(targetId || '');
  if (!blocked) fail('Choose a user to unblock.', 'INVALID_TARGET');
  await appRun(
    'DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?',
    [blocker, blocked]
  );
  return { ok: true, userId: blocked, blocked: false };
}

export async function listBlocks(userId) {
  const rows = await appAll(
    `SELECT b.blocked_id, b.created_at, u.username, u.discord_username, u.display_name, u.avatar
     FROM user_blocks b
     LEFT JOIN app_users u ON u.discord_user_id = b.blocked_id
     WHERE b.blocker_id = ?
     ORDER BY b.created_at DESC`,
    [String(userId || '')]
  );
  return rows.map(row => ({
    userId: row.blocked_id,
    username: row.discord_username || row.username || null,
    displayName: row.display_name || row.discord_username || row.username || 'Unknown',
    avatar: row.avatar || null,
    blockedAt: row.created_at
  }));
}

export async function getConversation(conversationId) {
  return appGet('SELECT * FROM conversations WHERE id = ?', [String(conversationId)]);
}

export async function getMembership(conversationId, userId) {
  return appGet(
    'SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
    [String(conversationId), String(userId)]
  );
}

export async function conversationMemberIds(conversationId) {
  const rows = await appAll(
    'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
    [String(conversationId)]
  );
  return rows.map(r => r.user_id);
}

export async function requireMembership(conversationId, userId) {
  const conversation = await getConversation(conversationId);
  if (!conversation) fail('Conversation not found.', 'CONVERSATION_NOT_FOUND', 404);
  const membership = await getMembership(conversationId, userId);
  if (!membership) fail('You are not a member of this conversation.', 'NOT_A_MEMBER', 403);
  return { conversation, membership };
}

async function requireAdmin(conversationId, userId) {
  const ctx = await requireMembership(conversationId, userId);
  if (ctx.membership.role !== 'admin') {
    fail('Only group admins can do that.', 'ADMIN_REQUIRED', 403);
  }
  return ctx;
}

export async function getMemberRows(conversationId) {
  return appAll(
    `SELECT cm.user_id, cm.role, cm.joined_at, u.username, u.discord_username, u.display_name, u.avatar, u.last_seen_at
     FROM conversation_members cm
     LEFT JOIN app_users u ON u.discord_user_id = cm.user_id
     WHERE cm.conversation_id = ?
     ORDER BY CASE cm.role WHEN 'admin' THEN 0 ELSE 1 END, cm.joined_at ASC`,
    [String(conversationId)]
  );
}

function memberSummary(row) {
  return {
    id: row.user_id,
    username: row.discord_username || row.username || null,
    appUsername: row.username || null,
    displayName: row.display_name || row.discord_username || row.username || 'Unknown',
    avatar: row.avatar || null,
    role: row.role,
    joinedAt: row.joined_at,
    lastSeenAt: row.last_seen_at || null
  };
}

export function conversationTitle(conversation, members, viewerId) {
  if (conversation.type === 'dm') {
    const other = members.find(m => m.id !== viewerId) || members[0];
    return {
      title: other?.displayName || other?.username || 'Direct message',
      avatar: conversation.avatar || other?.avatar || null,
      otherUser: other || null
    };
  }
  const names = members.filter(m => m.id !== viewerId).map(m => m.displayName || m.username);
  const fallback = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  return {
    title: conversation.name || fallback || 'Group chat',
    avatar: conversation.avatar || null,
    otherUser: null
  };
}

function conversationSummary(conversation, members, unreadCount, viewerId) {
  const { title, avatar, otherUser } = conversationTitle(conversation, members, viewerId);
  return {
    id: conversation.id,
    type: conversation.type,
    title,
    avatar,
    name: conversation.name || null,
    otherUser,
    memberCount: members.length,
    members: members.map(m => ({ ...m, avatar: m.avatar })),
    unreadCount,
    inviteCode: conversation.my_role === 'admin' ? (conversation.invite_code || null) : null,
    createdAt: conversation.created_at,
    updatedAt: conversation.updated_at,
    lastMessage: conversation.last_id ? {
      id: Number(conversation.last_id),
      content: conversation.last_deleted_at ? '' : (conversation.last_content || ''),
      kind: conversation.last_deleted_at ? 'deleted' : conversation.last_kind,
      senderId: conversation.last_sender_id,
      createdAt: conversation.last_created_at,
      deleted: Boolean(conversation.last_deleted_at)
    } : null
  };
}

async function membersByConversation(conversationIds) {
  if (!conversationIds.length) return new Map();
  const rows = await appAll(
    `SELECT cm.conversation_id, cm.user_id, cm.role, cm.joined_at, u.username, u.discord_username, u.display_name, u.avatar, u.last_seen_at
     FROM conversation_members cm
     LEFT JOIN app_users u ON u.discord_user_id = cm.user_id
     WHERE cm.conversation_id IN (${placeholders(conversationIds.length)})
     ORDER BY CASE cm.role WHEN 'admin' THEN 0 ELSE 1 END, cm.joined_at ASC`,
    conversationIds
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.conversation_id)) map.set(row.conversation_id, []);
    map.get(row.conversation_id).push(memberSummary(row));
  }
  return map;
}

export async function listConversations(userId) {
  const rows = await appAll(
    `SELECT c.*, cm.role AS my_role, cm.last_read_message_id,
       m.id AS last_id, m.sender_id AS last_sender_id, m.content AS last_content,
       m.kind AS last_kind, m.created_at AS last_created_at, m.deleted_at AS last_deleted_at
     FROM conversations c
     JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
     LEFT JOIN messages m ON m.id = (
       SELECT m2.id FROM messages m2
       WHERE m2.conversation_id = c.id AND m2.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m2.id AND h.user_id = ?)
       ORDER BY m2.id DESC LIMIT 1
     )
     ORDER BY COALESCE(m.created_at, c.updated_at) DESC`,
    [String(userId), String(userId)]
  );
  if (!rows.length) return [];

  const ids = rows.map(r => r.id);
  const members = await membersByConversation(ids);
  const unreadRows = await appAll(
    `SELECT m.conversation_id, COUNT(*) AS unread
     FROM messages m
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
     WHERE m.deleted_at IS NULL AND m.sender_id <> ? AND m.id > cm.last_read_message_id
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
     GROUP BY m.conversation_id`,
    [String(userId), String(userId), String(userId)]
  );
  const unread = new Map(unreadRows.map(r => [r.conversation_id, Number(r.unread)]));

  return rows.map(row => conversationSummary(row, members.get(row.id) || [], unread.get(row.id) || 0, userId));
}

export async function getConversationDetails(conversationId, userId) {
  const { conversation, membership } = await requireMembership(conversationId, userId);
  const memberRows = await getMemberRows(conversationId);
  const members = memberRows.map(memberSummary);
  const { title, avatar, otherUser } = conversationTitle(conversation, members, userId);
  const uid = String(userId);
  const lastRow = await appGet(
    `SELECT m.id, m.sender_id, m.content, m.kind, m.created_at
     FROM messages m
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
     ORDER BY m.id DESC LIMIT 1`,
    [String(conversationId), uid]
  );
  const unreadRow = await appGet(
    `SELECT COUNT(*) AS unread FROM messages m
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.sender_id <> ?
       AND m.id > ?
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)`,
    [String(conversationId), uid, Number(membership.last_read_message_id) || 0, uid]
  );
  return {
    conversation: {
      id: conversation.id,
      type: conversation.type,
      title,
      avatar,
      name: conversation.name || null,
      otherUser,
      memberCount: members.length,
      unreadCount: Number(unreadRow?.unread) || 0,
      inviteCode: membership.role === 'admin' ? conversation.invite_code : null,
      lastMessage: lastRow ? {
        id: Number(lastRow.id),
        content: lastRow.content || '',
        kind: lastRow.kind,
        senderId: lastRow.sender_id,
        createdAt: lastRow.created_at,
        deleted: false
      } : null,
      createdAt: conversation.created_at,
      updatedAt: conversation.updated_at
    },
    members,
    myRole: membership.role
  };
}

export async function createDirectConversation(userId, otherUserId) {
  const other = String(otherUserId || '');
  if (!other || other === String(userId)) fail('Choose another user to message.', 'INVALID_RECIPIENT');
  const target = await appGet('SELECT * FROM app_users WHERE discord_user_id = ?', [other]);
  if (!target) fail('That user does not have a MoonStomper account.', 'USER_NOT_FOUND', 404);
  if (await isBlockedBetween(userId, other)) fail("You can't message this person.", 'BLOCKED', 403);

  const key = dmKey(userId, other);
  const existing = await appGet('SELECT * FROM conversations WHERE dm_key = ?', [key]);
  if (existing) return getConversationDetails(existing.id, userId);

  const now = Date.now();
  const id = crypto.randomUUID();
  await appRun(
    'INSERT INTO conversations (id, type, dm_key, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, 'dm', key, String(userId), now, now]
  );
  await appRun(
    'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
    [id, String(userId), 'member', now]
  );
  await appRun(
    'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
    [id, other, 'member', now]
  );
  // Priority: a crash/restart inside the regular 15-25min snapshot window
  // restores an older DB and the new conversation/friend vanishes.
  markAppChatDirty({ priority: true });
  return getConversationDetails(id, userId);
}

export async function createGroupConversation(userId, { name, memberIds = [], avatar = null, allowEmpty = false } = {}) {
  const requested = Array.isArray(memberIds) ? memberIds.map(String) : [];
  const unique = [...new Set([String(userId), ...requested.filter(Boolean)])];
  if (unique.length < 2 && !allowEmpty) fail('Add at least one other member to create a group.', 'NEEDS_MEMBERS');
  if (unique.length > MAX_GROUP_MEMBERS) fail(`Groups are limited to ${MAX_GROUP_MEMBERS} members.`, 'TOO_MANY_MEMBERS');

  const found = await appAll(
    `SELECT discord_user_id, display_name, username, discord_username FROM app_users
     WHERE discord_user_id IN (${placeholders(unique.length)})`,
    unique
  );
  const foundIds = new Set(found.map(r => r.discord_user_id));
  const missing = unique.filter(id => !foundIds.has(id));
  if (missing.length) fail('Some selected users do not have an account.', 'USER_NOT_FOUND', 404);
  for (const memberId of unique) {
    if (memberId === String(userId)) continue;
    if (await isBlockedBetween(userId, memberId)) fail("You can't add this person.", 'BLOCKED', 403);
  }

  const groupName = String(name || '').trim().slice(0, 64)
    || found.filter(u => u.discord_user_id !== String(userId)).slice(0, 3).map(u => u.display_name || u.discord_username || u.username).join(', ')
    || 'Invite Group';
  const safeAvatar = avatar && /^https?:\/\//i.test(String(avatar)) ? String(avatar).slice(0, 500) : null;

  const now = Date.now();
  const id = crypto.randomUUID();
  const inviteCode = crypto.randomBytes(9).toString('base64url');
  await appRun(
    'INSERT INTO conversations (id, type, name, avatar, invite_code, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, 'group', groupName, safeAvatar, inviteCode, String(userId), now, now]
  );
  for (const memberId of unique) {
    await appRun(
      'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
      [id, memberId, memberId === String(userId) ? 'admin' : 'member', now]
    );
  }
  markAppChatDirty({ priority: true });
  return getConversationDetails(id, userId);
}

export async function updateGroup(conversationId, userId, { name, avatar } = {}) {
  const { conversation } = await requireAdmin(conversationId, userId);
  if (conversation.type !== 'group') fail('Only group chats can be edited.', 'NOT_A_GROUP');

  let nextName = conversation.name;
  if (name !== undefined) {
    nextName = String(name || '').trim().slice(0, 64);
    if (!nextName) fail('Group name cannot be empty.', 'INVALID_NAME');
  }
  let nextAvatar = conversation.avatar;
  if (avatar !== undefined) {
    const value = String(avatar || '').trim();
    if (value && !/^https?:\/\//i.test(value)) fail('Group avatar must be an http(s) URL.', 'INVALID_AVATAR');
    nextAvatar = value ? value.slice(0, 500) : null;
  }
  await appRun(
    'UPDATE conversations SET name = ?, avatar = ?, updated_at = ? WHERE id = ?',
    [nextName, nextAvatar, Date.now(), String(conversationId)]
  );
  return getConversationDetails(conversationId, userId);
}

export async function addGroupMember(conversationId, userId, memberId) {
  const { conversation } = await requireAdmin(conversationId, userId);
  if (conversation.type !== 'group') fail('Only group chats support members.', 'NOT_A_GROUP');
  const target = await appGet('SELECT * FROM app_users WHERE discord_user_id = ?', [String(memberId)]);
  if (!target) fail('That user does not have a MoonStomper account.', 'USER_NOT_FOUND', 404);
  if (await isBlockedBetween(userId, memberId)) fail("You can't add this person.", 'BLOCKED', 403);
  const existing = await getMembership(conversationId, memberId);
  if (existing) fail('That user is already in the group.', 'ALREADY_MEMBER', 409);
  const count = await appGet(
    'SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id = ?',
    [String(conversationId)]
  );
  if (Number(count?.count) >= MAX_GROUP_MEMBERS) fail(`Groups are limited to ${MAX_GROUP_MEMBERS} members.`, 'TOO_MANY_MEMBERS');
  await appRun(
    'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
    [String(conversationId), String(memberId), 'member', Date.now()]
  );
  await appRun('UPDATE conversations SET updated_at = ? WHERE id = ?', [Date.now(), String(conversationId)]);
  return getConversationDetails(conversationId, userId);
}

export async function removeGroupMember(conversationId, userId, memberId) {
  const { conversation } = await requireAdmin(conversationId, userId);
  if (conversation.type !== 'group') fail('Only group chats support members.', 'NOT_A_GROUP');
  if (String(memberId) === String(userId)) fail('Use "Leave group" to remove yourself.', 'USE_LEAVE');
  const target = await getMembership(conversationId, memberId);
  if (!target) fail('That user is not in the group.', 'NOT_A_MEMBER', 404);

  if (target.role === 'admin') {
    const admins = await appAll(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ? AND role = 'admin'",
      [String(conversationId)]
    );
    if (admins.length <= 1) fail('Promote another admin before removing the last admin.', 'LAST_ADMIN');
  }
  await appRun(
    'DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
    [String(conversationId), String(memberId)]
  );
  await appRun('UPDATE conversations SET updated_at = ? WHERE id = ?', [Date.now(), String(conversationId)]);
  return getConversationDetails(conversationId, userId);
}

export async function setGroupMemberRole(conversationId, userId, memberId, role) {
  const { conversation } = await requireAdmin(conversationId, userId);
  if (conversation.type !== 'group') fail('Only group chats support roles.', 'NOT_A_GROUP');
  if (!['admin', 'member'].includes(role)) fail('Role must be admin or member.', 'INVALID_ROLE');
  const target = await getMembership(conversationId, memberId);
  if (!target) fail('That user is not in the group.', 'NOT_A_MEMBER', 404);
  if (role === 'member' && String(memberId) === String(userId)) {
    const admins = await appAll(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ? AND role = 'admin'",
      [String(conversationId)]
    );
    if (admins.length <= 1) fail('There must be at least one admin.', 'LAST_ADMIN');
  }
  await appRun(
    'UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND user_id = ?',
    [role, String(conversationId), String(memberId)]
  );
  return getConversationDetails(conversationId, userId);
}

export async function leaveGroup(conversationId, userId) {
  const { conversation } = await requireMembership(conversationId, userId);
  if (conversation.type !== 'group') fail('Use "Delete conversation" for direct messages.', 'NOT_A_GROUP');
  const membership = await getMembership(conversationId, userId);
  await appRun(
    'DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
    [String(conversationId), String(userId)]
  );

  const remaining = await getMemberRows(conversationId);
  if (!remaining.length) {
    const cid = String(conversationId);
    await appTransaction((tx) => {
      tx.prepare('DELETE FROM message_hides WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(cid);
      tx.prepare('DELETE FROM message_receipts WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(cid);
      tx.prepare('DELETE FROM message_reactions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(cid);
      tx.prepare('DELETE FROM message_pins WHERE conversation_id = ? OR message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(cid, cid);
      tx.prepare('DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(cid);
      tx.prepare('DELETE FROM messages WHERE conversation_id = ?').run(cid);
      tx.prepare('DELETE FROM conversation_members WHERE conversation_id = ?').run(cid);
      tx.prepare('DELETE FROM conversations WHERE id = ?').run(cid);
    });
    return { left: true, deleted: true, conversationId: cid, newAdminId: null };
  }

  let newAdminId = null;
  if (membership?.role === 'admin' && !remaining.some(m => m.role === 'admin')) {
    newAdminId = remaining[0].user_id;
    await appRun(
      "UPDATE conversation_members SET role = 'admin' WHERE conversation_id = ? AND user_id = ?",
      [String(conversationId), newAdminId]
    );
  }
  await appRun('UPDATE conversations SET updated_at = ? WHERE id = ?', [Date.now(), String(conversationId)]);
  return { left: true, deleted: false, conversationId: String(conversationId), newAdminId };
}

export async function rotateInviteCode(conversationId, userId) {
  const { conversation } = await requireAdmin(conversationId, userId);
  if (conversation.type !== 'group') fail('Invite links are for group chats.', 'NOT_A_GROUP');
  const code = crypto.randomBytes(9).toString('base64url');
  await appRun('UPDATE conversations SET invite_code = ?, updated_at = ? WHERE id = ?', [code, Date.now(), String(conversationId)]);
  return { inviteCode: code, path: `/messages?invite=${code}` };
}

export async function getInvitePreview(code) {
  const conversation = await appGet('SELECT * FROM conversations WHERE invite_code = ?', [String(code || '')]);
  if (!conversation || conversation.type !== 'group') fail('That invite link is not valid.', 'INVALID_INVITE', 404);
  const members = (await getMemberRows(conversation.id)).map(memberSummary);
  return {
    conversationId: conversation.id,
    name: conversation.name,
    avatar: conversation.avatar,
    memberCount: members.length,
    members: members.slice(0, 6)
  };
}

export async function joinByInviteCode(userId, code) {
  const conversation = await appGet('SELECT * FROM conversations WHERE invite_code = ?', [String(code || '')]);
  if (!conversation || conversation.type !== 'group') fail('That invite link is not valid.', 'INVALID_INVITE', 404);
  const existing = await getMembership(conversation.id, userId);
  if (!existing) {
    const count = await appGet(
      'SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id = ?',
      [conversation.id]
    );
    if (Number(count?.count) >= MAX_GROUP_MEMBERS) fail(`Groups are limited to ${MAX_GROUP_MEMBERS} members.`, 'TOO_MANY_MEMBERS');
    await appRun(
      'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
      [conversation.id, String(userId), 'member', Date.now()]
    );
  }
  return getConversationDetails(conversation.id, userId);
}

async function attachmentsFor(messageIds) {
  if (!messageIds.length) return new Map();
  const rows = await appAll(
    `SELECT * FROM message_attachments WHERE message_id IN (${placeholders(messageIds.length)})
     ORDER BY created_at ASC`,
    messageIds
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.message_id)) map.set(row.message_id, []);
    map.get(row.message_id).push({
      id: row.id,
      uploadId: row.upload_id || row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      width: row.width,
      height: row.height,
      durationMs: row.duration_ms,
      url: row.url
    });
  }
  return map;
}

async function reactionsFor(messageIds, viewerId) {
  if (!messageIds.length) return new Map();
  const rows = await appAll(
    `SELECT message_id, emoji, COUNT(*) AS count,
       MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
     FROM message_reactions
     WHERE message_id IN (${placeholders(messageIds.length)})
     GROUP BY message_id, emoji
     ORDER BY MIN(created_at) ASC`,
    [String(viewerId), ...messageIds]
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.message_id)) map.set(row.message_id, []);
    map.get(row.message_id).push({ emoji: row.emoji, count: Number(row.count), mine: Boolean(row.mine) });
  }
  return map;
}

export async function reactionsForMessage(messageId, viewerId) {
  const map = await reactionsFor([Number(messageId)], viewerId);
  return map.get(Number(messageId)) || [];
}

async function receiptsFor(messageIds) {
  if (!messageIds.length) return new Map();
  const rows = await appAll(
    `SELECT mr.message_id, mr.user_id, mr.delivered_at, mr.seen_at, u.username, u.discord_username, u.display_name, u.avatar
     FROM message_receipts mr
     LEFT JOIN app_users u ON u.discord_user_id = mr.user_id
     WHERE mr.message_id IN (${placeholders(messageIds.length)})`,
    messageIds
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.message_id)) map.set(row.message_id, []);
    map.get(row.message_id).push({
      userId: row.user_id,
      username: row.discord_username || row.username,
      appUsername: row.username,
      displayName: row.display_name || row.discord_username || row.username,
      avatar: row.avatar,
      deliveredAt: row.delivered_at,
      seenAt: row.seen_at
    });
  }
  return map;
}

async function pinsFor(conversationId) {
  const rows = await appAll('SELECT message_id FROM message_pins WHERE conversation_id = ?', [String(conversationId)]);
  return new Set(rows.map(r => Number(r.message_id)));
}

function mapMessage(row, viewerId, ctx) {
  const attachments = ctx.attachments.get(Number(row.id)) || [];
  const receipts = (ctx.receipts.get(Number(row.id)) || []).filter(r => r.userId !== row.sender_id);
  const seenBy = receipts.filter(r => r.seenAt).map(r => ({
    userId: r.userId, username: r.username, displayName: r.displayName, avatar: r.avatar, seenAt: r.seenAt
  }));
  const deliveredTo = receipts.filter(r => r.deliveredAt).map(r => r.userId);

  let replyTo = null;
  if (row.reply_to_id && row.reply_message_id) {
    replyTo = {
      id: Number(row.reply_message_id),
      content: row.reply_deleted_at ? '' : (row.reply_content || ''),
      kind: row.reply_deleted_at ? 'deleted' : row.reply_kind,
      deleted: Boolean(row.reply_deleted_at),
      sender: {
        id: row.reply_sender_id,
        username: row.reply_sender_discord_username || row.reply_sender_username,
        displayName: row.reply_sender_display_name || row.reply_sender_discord_username || row.reply_sender_username || 'Unknown',
        avatar: row.reply_sender_avatar || null
      }
    };
  }

  return {
    id: Number(row.id),
    conversationId: row.conversation_id,
    sender: {
      id: row.sender_id,
      username: row.sender_discord_username || row.sender_username,
      displayName: row.sender_display_name || row.sender_discord_username || row.sender_username || 'Unknown',
      avatar: row.sender_avatar || null
    },
    content: row.content || '',
    kind: row.kind,
    replyTo,
    forwardedFrom: row.forwarded_from || null,
    editedAt: row.edited_at || null,
    deletedAt: row.deleted_at || null,
    createdAt: row.created_at,
    attachments,
    reactions: ctx.reactions.get(Number(row.id)) || [],
    pinned: ctx.pins.has(Number(row.id)),
    seenBy,
    deliveredTo,
    mine: row.sender_id === String(viewerId)
  };
}

const MESSAGE_SELECT = `
  SELECT m.*,
    su.username AS sender_username, su.discord_username AS sender_discord_username, su.display_name AS sender_display_name, su.avatar AS sender_avatar,
    r.id AS reply_message_id, r.sender_id AS reply_sender_id, r.content AS reply_content,
    r.kind AS reply_kind, r.deleted_at AS reply_deleted_at,
    ru.username AS reply_sender_username, ru.discord_username AS reply_sender_discord_username, ru.display_name AS reply_sender_display_name, ru.avatar AS reply_sender_avatar
  FROM messages m
  LEFT JOIN app_users su ON su.discord_user_id = m.sender_id
  LEFT JOIN messages r ON r.id = m.reply_to_id
  LEFT JOIN app_users ru ON ru.discord_user_id = r.sender_id
`;

async function hydrate(rows, viewerId, conversationId) {
  const ids = rows.map(r => Number(r.id));
  const [attachments, reactions, receipts, pins] = await Promise.all([
    attachmentsFor(ids),
    reactionsFor(ids, viewerId),
    receiptsFor(ids),
    pinsFor(conversationId)
  ]);
  const ctx = { attachments, reactions, receipts, pins };
  return rows.map(row => mapMessage(row, viewerId, ctx));
}

export async function listMessages(conversationId, userId, { before = null, limit = DEFAULT_PAGE_SIZE } = {}) {
  await requireMembership(conversationId, userId);
  const size = clampLimit(limit);
  const params = [String(conversationId), String(userId)];
  let cursor = '';
  const beforeId = Number(before);
  if (Number.isFinite(beforeId) && beforeId > 0) {
    cursor = ' AND m.id < ?';
    params.push(beforeId);
  }
  params.push(size + 1);

  const rows = await appAll(
    `${MESSAGE_SELECT}
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
       ${cursor}
     ORDER BY m.id DESC LIMIT ?`,
    params
  );

  const hasMore = rows.length > size;
  const page = hasMore ? rows.slice(0, size) : rows;
  const hydrated = await hydrate(page, userId, conversationId);
  return { messages: hydrated.reverse(), hasMore };
}

export async function getMessageForUser(messageId, userId) {
  const row = await appGet(`${MESSAGE_SELECT} WHERE m.id = ? AND m.deleted_at IS NULL`, [Number(messageId)]);
  if (!row) return null;
  const membership = await getMembership(row.conversation_id, userId);
  if (!membership) return null;
  const [message] = await hydrate([row], userId, row.conversation_id);
  return message;
}

function deriveKind(content, attachments) {
  if (!attachments.length) return 'text';
  const mimes = attachments.map(a => String(a.mimeType || '').toLowerCase());
  const allImages = mimes.every(m => m.startsWith('image/'));
  const allAudio = mimes.every(m => m.startsWith('audio/'));
  const allVideo = mimes.every(m => m.startsWith('video/'));
  const base = allImages ? 'image' : allAudio ? 'audio' : allVideo ? 'video' : 'file';
  return content ? 'mixed' : base;
}

// The client only names its uploads. Everything stored with the message comes
// from the upload record, and only from uploads this person may use.
async function loadAttachments(attachments, userId) {
  if (!Array.isArray(attachments)) return [];
  if (attachments.length > MAX_ATTACHMENTS) fail(`You can attach up to ${MAX_ATTACHMENTS} files.`, 'TOO_MANY_ATTACHMENTS');
  const files = [];
  for (const att of attachments) {
    const uploadId = String(att?.uploadId || att?.id || '');
    const upload = /^[a-f0-9-]{16,64}$/i.test(uploadId)
      ? await appGet('SELECT * FROM chat_uploads WHERE id = ?', [uploadId])
      : null;
    if (!upload || !(await canUseUpload(upload, userId))) fail('Invalid attachment.', 'INVALID_ATTACHMENT');
    files.push({
      uploadId,
      filename: upload.filename,
      mimeType: upload.mime_type,
      sizeBytes: Number(upload.size_bytes) || 0,
      width: upload.width,
      height: upload.height,
      durationMs: upload.duration_ms,
      url: `/api/messages/attachments/${uploadId}/file`
    });
  }
  return files;
}

/** The uploader, and everyone in a chat where the file was posted. */
export async function canUseUpload(upload, userId) {
  if (String(upload.uploader_id) === String(userId)) return true;
  const shared = await appGet(
    `SELECT 1 AS ok FROM message_attachments a
     JOIN messages m ON m.id = a.message_id AND m.deleted_at IS NULL
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
     WHERE a.upload_id = ? LIMIT 1`,
    [String(userId), String(upload.id)]
  );
  return Boolean(shared);
}

export async function sendMessage(conversationId, userId, { content = '', replyToId = null, attachments = [], forwardedFrom = null, clientId = null } = {}) {
  const { conversation } = await requireMembership(conversationId, userId);
  if (conversation.type === 'dm') {
    const other = await appGet(
      'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ? LIMIT 1',
      [String(conversationId), String(userId)]
    );
    if (other && await isBlockedBetween(userId, other.user_id)) {
      fail("You can't message this person.", 'BLOCKED', 403);
    }
  }
  const sendId = clientId ? String(clientId).slice(0, 64) : null;
  const alreadySent = async () => {
    const row = sendId && await appGet(
      'SELECT id FROM messages WHERE conversation_id = ? AND sender_id = ? AND client_id = ?',
      [String(conversationId), String(userId), sendId]
    );
    return row ? { ...(await getMessageForUser(row.id, userId)), repeated: true } : null;
  };
  const earlier = await alreadySent();
  if (earlier) return earlier;

  const text = String(content || '').trim();
  if (text.length > MAX_MESSAGE_LENGTH) fail(`Messages are limited to ${MAX_MESSAGE_LENGTH} characters.`, 'MESSAGE_TOO_LONG');
  const files = await loadAttachments(attachments, userId);
  if (!text && !files.length) fail('Write a message or attach a file.', 'EMPTY_MESSAGE');

  let replyId = null;
  if (replyToId) {
    const reply = await appGet(
      'SELECT id, conversation_id FROM messages WHERE id = ? AND deleted_at IS NULL',
      [Number(replyToId)]
    );
    if (!reply || reply.conversation_id !== String(conversationId)) fail('That reply target is unavailable.', 'INVALID_REPLY');
    replyId = Number(replyToId);
  }

  const now = Date.now();
  const kind = deriveKind(text, files);
  let messageId;
  try {
    messageId = await appTransaction((tx) => {
      const result = tx.prepare(
        `INSERT INTO messages (conversation_id, sender_id, content, kind, reply_to_id, forwarded_from, client_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(String(conversationId), String(userId), text, kind, replyId, forwardedFrom, sendId, now);
      const id = Number(result.lastInsertRowid);
      const addFile = tx.prepare(
        `INSERT INTO message_attachments
          (id, upload_id, message_id, filename, mime_type, size_bytes, width, height, duration_ms, url, storage, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'disk', ?)`
      );
      const known = tx.prepare('SELECT 1 FROM message_attachments WHERE id = ?');
      for (const file of files) {
        const rowId = known.get(file.uploadId) ? crypto.randomUUID() : file.uploadId;
        addFile.run(rowId, file.uploadId, id, file.filename, file.mimeType, file.sizeBytes,
          file.width, file.height, file.durationMs, file.url, now);
      }
      tx.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, String(conversationId));
      return id;
    });
  } catch (err) {
    // Two copies of the same request arrived together; the other one was saved.
    const twin = await alreadySent();
    if (twin) return twin;
    throw err;
  }
  // Priority: coalesced 2-3min backup instead of the 15-25min regular
  // window, so a crash/restart cannot roll back just-sent messages.
  markAppChatDirty({ priority: true });
  return getMessageForUser(messageId, userId);
}

export async function editMessage(messageId, userId, content) {
  const row = await appGet('SELECT * FROM messages WHERE id = ?', [Number(messageId)]);
  if (!row || row.deleted_at) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  await requireMembership(row.conversation_id, userId);
  if (row.sender_id !== String(userId)) fail('You can only edit your own messages.', 'NOT_AUTHOR', 403);
  const text = String(content || '').trim();
  if (!text) fail('Message cannot be empty.', 'EMPTY_MESSAGE');
  if (text.length > MAX_MESSAGE_LENGTH) fail(`Messages are limited to ${MAX_MESSAGE_LENGTH} characters.`, 'MESSAGE_TOO_LONG');

  const now = Date.now();
  await appRun('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?', [text, now, Number(messageId)]);
  await appRun('UPDATE conversations SET updated_at = ? WHERE id = ?', [now, row.conversation_id]);
  return getMessageForUser(messageId, userId);
}

export async function deleteMessage(messageId, userId, scope = 'everyone') {
  const row = await appGet('SELECT * FROM messages WHERE id = ?', [Number(messageId)]);
  if (!row) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  const { membership } = await requireMembership(row.conversation_id, userId);

  if (scope === 'me') {
    await appRun(
      'INSERT OR REPLACE INTO message_hides (message_id, user_id, hidden_at) VALUES (?, ?, ?)',
      [Number(messageId), String(userId), Date.now()]
    );
    return { scope: 'me', messageId: Number(messageId), conversationId: row.conversation_id };
  }

  const canDelete = row.sender_id === String(userId) || membership.role === 'admin';
  if (!canDelete) fail('You cannot delete this message for everyone.', 'NOT_ALLOWED', 403);

  const now = Date.now();
  await appTransaction((tx) => {
    tx.prepare("UPDATE messages SET deleted_at = ?, content = '', kind = 'deleted' WHERE id = ?").run(now, Number(messageId));
    tx.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(Number(messageId));
    tx.prepare('DELETE FROM message_pins WHERE message_id = ?').run(Number(messageId));
    tx.prepare('DELETE FROM message_attachments WHERE message_id = ?').run(Number(messageId));
    tx.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, row.conversation_id);
  });
  return { scope: 'everyone', messageId: Number(messageId), conversationId: row.conversation_id, deletedAt: now };
}

export async function forwardMessage(messageId, userId, conversationIds = []) {
  const row = await appGet(`${MESSAGE_SELECT} WHERE m.id = ? AND m.deleted_at IS NULL`, [Number(messageId)]);
  if (!row) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  await requireMembership(row.conversation_id, userId);
  const targets = [...new Set((Array.isArray(conversationIds) ? conversationIds : []).map(String))];
  if (!targets.length) fail('Choose at least one chat to forward to.', 'NO_TARGET');
  if (targets.length > 10) fail('You can forward to 10 chats at a time.', 'TOO_MANY_TARGETS');

  const sourceAttachments = (await attachmentsFor([Number(messageId)])).get(Number(messageId)) || [];
  const forwardedFrom = row.sender_display_name || row.sender_discord_username || row.sender_username || 'a user';
  // All targets are checked first, so a refused one does not leave half of them sent.
  for (const target of targets) await requireMembership(target, userId);
  const sent = [];
  for (const target of targets) {
    sent.push(await sendMessage(target, userId, {
      content: row.content || '',
      attachments: sourceAttachments,
      forwardedFrom
    }));
  }
  return sent;
}

export async function toggleReaction(messageId, userId, emoji) {
  const symbol = String(emoji || '').trim();
  if (!symbol || symbol.length > 32 || /[\r\n]/.test(symbol)) fail('Invalid reaction.', 'INVALID_EMOJI');
  const row = await appGet('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL', [Number(messageId)]);
  if (!row) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  await requireMembership(row.conversation_id, userId);

  const existing = await appGet(
    'SELECT * FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
    [Number(messageId), String(userId), symbol]
  );
  if (existing) {
    await appRun(
      'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      [Number(messageId), String(userId), symbol]
    );
  } else {
    await appRun(
      'INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
      [Number(messageId), String(userId), symbol, Date.now()]
    );
  }
  const reactions = (await reactionsFor([Number(messageId)], userId)).get(Number(messageId)) || [];
  return { messageId: Number(messageId), conversationId: row.conversation_id, reactions };
}

export async function pinMessage(messageId, userId) {
  const row = await appGet('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL', [Number(messageId)]);
  if (!row) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  await requireMembership(row.conversation_id, userId);
  await appRun(
    'INSERT OR REPLACE INTO message_pins (conversation_id, message_id, pinned_by, pinned_at) VALUES (?, ?, ?, ?)',
    [row.conversation_id, Number(messageId), String(userId), Date.now()]
  );
  return { messageId: Number(messageId), conversationId: row.conversation_id, pinned: true };
}

export async function unpinMessage(messageId, userId) {
  const row = await appGet('SELECT * FROM messages WHERE id = ?', [Number(messageId)]);
  if (!row) fail('Message not found.', 'MESSAGE_NOT_FOUND', 404);
  await requireMembership(row.conversation_id, userId);
  await appRun('DELETE FROM message_pins WHERE message_id = ?', [Number(messageId)]);
  return { messageId: Number(messageId), conversationId: row.conversation_id, pinned: false };
}

export async function listPinnedMessages(conversationId, userId) {
  await requireMembership(conversationId, userId);
  const rows = await appAll(
    `${MESSAGE_SELECT}
     JOIN message_pins p ON p.message_id = m.id AND p.conversation_id = ?
     WHERE m.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
     ORDER BY p.pinned_at DESC LIMIT 50`,
    [String(conversationId), String(userId)]
  );
  return hydrate(rows, userId, conversationId);
}

export async function markConversationRead(conversationId, userId, messageId) {
  const { membership } = await requireMembership(conversationId, userId);
  const latest = await appGet(
    'SELECT MAX(id) AS max_id FROM messages WHERE conversation_id = ?',
    [String(conversationId)]
  );
  const requested = Number(messageId) || Number(membership.last_read_message_id) || 0;
  const maxId = Number(latest?.max_id) || 0;
  const next = Math.max(Number(membership.last_read_message_id) || 0, Math.min(requested, maxId));
  await appRun(
    'UPDATE conversation_members SET last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?',
    [next, String(conversationId), String(userId)]
  );

  const now = Date.now();
  await appRun(
    `INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at, seen_at)
     SELECT m.id, ?, ?, ? FROM messages m
     WHERE m.conversation_id = ? AND m.id <= ? AND m.sender_id <> ? AND m.deleted_at IS NULL`,
    [String(userId), now, now, String(conversationId), next, String(userId)]
  );
  await appRun(
    `UPDATE message_receipts SET seen_at = ?
     WHERE user_id = ? AND seen_at IS NULL
       AND message_id IN (SELECT id FROM messages WHERE conversation_id = ? AND id <= ?)`,
    [now, String(userId), String(conversationId), next]
  );
  return { conversationId: String(conversationId), lastReadMessageId: next, seenAt: now };
}

/** Marks everything waiting for this user as delivered and returns what was new. */
export async function markDelivered(userId) {
  const uid = String(userId);
  const waiting = await appAll(
    `SELECT m.id, m.conversation_id, m.sender_id FROM messages m
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
     WHERE m.sender_id <> ? AND m.deleted_at IS NULL AND m.id > COALESCE(cm.last_read_message_id, 0)
       AND NOT EXISTS (SELECT 1 FROM message_receipts r WHERE r.message_id = m.id AND r.user_id = ?)`,
    [uid, uid, uid]
  );
  if (!waiting.length) return [];
  const now = Date.now();
  await appTransaction((tx) => {
    const add = tx.prepare('INSERT OR IGNORE INTO message_receipts (message_id, user_id, delivered_at) VALUES (?, ?, ?)');
    for (const row of waiting) add.run(row.id, uid, now);
  });
  return waiting.map(row => ({
    messageId: Number(row.id), conversationId: String(row.conversation_id), senderId: String(row.sender_id)
  }));
}

export async function searchUsers(userId, query, limit = 20) {
  const uid = String(userId || '');
  const q = String(query || '').trim();
  const size = clampLimit(limit, 20, 50);
  // Without a search text only people you already chat with are listed.
  if (!q) {
    const rows = await appAll(
      `SELECT DISTINCT u.discord_user_id, u.username, u.discord_username, u.display_name, u.avatar, u.last_seen_at FROM app_users u
       JOIN conversation_members other ON other.user_id = u.discord_user_id
       JOIN conversation_members mine ON mine.conversation_id = other.conversation_id AND mine.user_id = ?
       WHERE u.discord_user_id <> ?
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks b
           WHERE (b.blocker_id = ? AND b.blocked_id = u.discord_user_id)
              OR (b.blocker_id = u.discord_user_id AND b.blocked_id = ?)
         )
       ORDER BY u.last_seen_at DESC LIMIT ?`,
      [uid, uid, uid, uid, size]
    );
    return rows.map(userSummary);
  }
  if (q.length < 2) return [];
  const like = `%${escapeLike(q)}%`;
  const rows = await appAll(
    `SELECT u.discord_user_id, u.username, u.discord_username, u.display_name, u.avatar,
       CASE WHEN EXISTS (
         SELECT 1 FROM conversation_members other
         JOIN conversation_members mine ON mine.conversation_id = other.conversation_id AND mine.user_id = ?
         WHERE other.user_id = u.discord_user_id
       ) THEN u.last_seen_at ELSE NULL END AS last_seen_at
     FROM app_users u
     WHERE u.discord_user_id <> ?
       AND (u.username LIKE ? ESCAPE '\\' OR u.discord_username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR u.discord_user_id LIKE ? ESCAPE '\\')
       AND NOT EXISTS (
         SELECT 1 FROM user_blocks b
         WHERE (b.blocker_id = ? AND b.blocked_id = u.discord_user_id)
            OR (b.blocker_id = u.discord_user_id AND b.blocked_id = ?)
       )
     ORDER BY CASE WHEN u.username = ? COLLATE NOCASE OR u.discord_username = ? COLLATE NOCASE THEN 0 ELSE 1 END, u.username ASC
     LIMIT ?`,
    [uid, uid, like, like, like, like, uid, uid, q, q, size]
  );
  return rows.map(userSummary);
}

export async function searchMessages(conversationId, userId, query, limit = 40) {
  await requireMembership(conversationId, userId);
  const q = String(query || '').trim();
  if (!q) return [];
  const like = `%${escapeLike(q)}%`;
  const rows = await appAll(
    `${MESSAGE_SELECT}
     WHERE m.conversation_id = ? AND m.deleted_at IS NULL AND m.content LIKE ? ESCAPE '\\'
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
     ORDER BY m.id DESC LIMIT ?`,
    [String(conversationId), like, String(userId), clampLimit(limit, 40, 100)]
  );
  return hydrate(rows, userId, conversationId);
}

export async function listConversationMedia(conversationId, userId, limit = 60) {
  await requireMembership(conversationId, userId);
  const rows = await appAll(
    `SELECT a.*, m.sender_id, m.created_at AS message_created_at,
       u.display_name AS sender_display_name, u.username AS sender_username, u.discord_username AS sender_discord_username
     FROM message_attachments a
     JOIN messages m ON m.id = a.message_id AND m.deleted_at IS NULL
     LEFT JOIN app_users u ON u.discord_user_id = m.sender_id
     WHERE m.conversation_id = ?
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)
     ORDER BY a.created_at DESC LIMIT ?`,
    [String(conversationId), String(userId), clampLimit(limit, 60, 200)]
  );
  return rows.map(row => ({
    id: row.id,
    messageId: Number(row.message_id),
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    url: row.url,
    createdAt: row.message_created_at,
    sender: {
      id: row.sender_id,
      displayName: row.sender_display_name || row.sender_discord_username || row.sender_username || 'Unknown'
    }
  }));
}

export async function getUnreadTotal(userId) {
  const row = await appGet(
    `SELECT COUNT(*) AS unread
     FROM messages m
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
     WHERE m.deleted_at IS NULL AND m.sender_id <> ? AND m.id > cm.last_read_message_id
       AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ?)`,
    [String(userId), String(userId), String(userId)]
  );
  return Number(row?.unread) || 0;
}

export function isUserInConversation(conversationId, userId) {
  return getMembership(conversationId, userId).then(Boolean);
}