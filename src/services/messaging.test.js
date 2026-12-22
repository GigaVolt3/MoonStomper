import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

let tempDir;
let db;
let messaging;

async function cleanup() {
  const tables = [
    'message_receipts', 'message_reactions', 'message_pins', 'message_hides',
    'message_attachments', 'messages', 'conversation_members', 'conversations',
    'chat_uploads', 'user_blocks', 'app_users'
  ];
  for (const table of tables) await db.appRun('DELETE FROM ' + table);
}

async function addUser(id, username, displayName) {
  const now = Date.now();
  await db.appRun(
    `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, username, displayName, 'test-hash', now, now]
  );
  return { id, username, displayName };
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-messaging-'));
  process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
  process.env.JWT_SECRET = 'test-secret';
  process.env.OTP_SECRET = 'test-otp-secret';
  vi.resetModules();
  db = await import('../database/appChatDb.js');
  messaging = await import('./messaging.js');
});

beforeEach(async () => {
  await cleanup();
});

afterAll(() => {
  db.closeAppDb();
  try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* Windows may still hold the WAL file. */ }
});

describe('messaging direct chats', () => {
  it('creates a single DM, sends messages and reads them back', async () => {
    const alice = await addUser('100000000000000101', 'alice', 'Alice');
    const bob = await addUser('100000000000000102', 'bob', 'Bob');

    const first = await messaging.createDirectConversation(alice.id, bob.id);
    expect(first.conversation).toMatchObject({ type: 'dm', title: 'Bob' });
    expect(first.members.map(m => m.id).sort()).toEqual([alice.id, bob.id]);

    const again = await messaging.createDirectConversation(alice.id, bob.id);
    expect(again.conversation.id).toBe(first.conversation.id);

    const sent = await messaging.sendMessage(first.conversation.id, alice.id, { content: 'Hello Bob' });
    expect(sent).toMatchObject({ content: 'Hello Bob', mine: true, kind: 'text' });
    expect(sent.sender).toMatchObject({ id: alice.id, displayName: 'Alice' });

    const list = await messaging.listMessages(first.conversation.id, bob.id);
    expect(list.messages).toHaveLength(1);
    expect(list.messages[0]).toMatchObject({ id: sent.id, content: 'Hello Bob', mine: false });
    expect(list.hasMore).toBe(false);
  });

  it('supports replies, edits, reactions and pins', async () => {
    const alice = await addUser('100000000000000111', 'alice', 'Alice');
    const bob = await addUser('100000000000000112', 'bob', 'Bob');
    const { conversation } = await messaging.createDirectConversation(alice.id, bob.id);
    const first = await messaging.sendMessage(conversation.id, bob.id, { content: 'Original' });
    const reply = await messaging.sendMessage(conversation.id, alice.id, {
      content: 'Replying',
      replyToId: first.id
    });
    expect(reply.replyTo).toMatchObject({ id: first.id, content: 'Original' });

    const edited = await messaging.editMessage(first.id, bob.id, 'Edited text');
    expect(edited.content).toBe('Edited text');
    expect(edited.editedAt).toBeTruthy();
    await expect(messaging.editMessage(first.id, alice.id, 'Hijack')).rejects.toMatchObject({ status: 403 });

    const reacted = await messaging.toggleReaction(first.id, alice.id, '\u{1F44D}');
    expect(reacted.reactions).toEqual([{ emoji: '\u{1F44D}', count: 1, mine: true }]);
    const removed = await messaging.toggleReaction(first.id, alice.id, '\u{1F44D}');
    expect(removed.reactions).toEqual([]);

    const pinned = await messaging.pinMessage(first.id, bob.id);
    expect(pinned.pinned).toBe(true);
    const pins = await messaging.listPinnedMessages(conversation.id, alice.id);
    expect(pins.map(message => message.id)).toContain(first.id);
    await messaging.unpinMessage(first.id, bob.id);
    expect(await messaging.listPinnedMessages(conversation.id, alice.id)).toHaveLength(0);

    expect(await messaging.searchMessages(conversation.id, alice.id, 'Edited')).toHaveLength(1);
    expect(await messaging.searchMessages(conversation.id, alice.id, '')).toHaveLength(0);
  });

  it('tracks read receipts and deletes only what the caller can see', async () => {
    const alice = await addUser('100000000000000121', 'alice', 'Alice');
    const bob = await addUser('100000000000000122', 'bob', 'Bob');
    const { conversation } = await messaging.createDirectConversation(alice.id, bob.id);
    const first = await messaging.sendMessage(conversation.id, alice.id, { content: 'Read me' });
    const second = await messaging.sendMessage(conversation.id, alice.id, { content: 'Delete me' });

    const read = await messaging.markConversationRead(conversation.id, bob.id, second.id);
    expect(read.lastReadMessageId).toBe(second.id);
    expect(await messaging.getUnreadTotal(bob.id)).toBe(0);

    const forAlice = await messaging.listMessages(conversation.id, alice.id);
    const readMessage = forAlice.messages.find(message => message.id === first.id);
    expect(readMessage.seenBy.map(user => user.userId)).toContain(bob.id);

    const hidden = await messaging.deleteMessage(second.id, bob.id, 'me');
    expect(hidden).toMatchObject({ scope: 'me', messageId: second.id });
    const bobView = await messaging.listMessages(conversation.id, bob.id);
    expect(bobView.messages.map(message => message.id)).not.toContain(second.id);
    const aliceView = await messaging.listMessages(conversation.id, alice.id);
    expect(aliceView.messages.map(message => message.id)).toContain(second.id);

    const deleted = await messaging.deleteMessage(second.id, alice.id, 'everyone');
    expect(deleted.scope).toBe('everyone');
    await expect(messaging.deleteMessage(second.id, bob.id, 'everyone')).rejects.toMatchObject({ status: 403 });
    const details = await messaging.getConversationDetails(conversation.id, alice.id);
    expect(details.conversation.id).toBe(conversation.id);
  });

  it('rejects messages from non-members', async () => {
    const alice = await addUser('100000000000000131', 'alice', 'Alice');
    const bob = await addUser('100000000000000132', 'bob', 'Bob');
    const eve = await addUser('100000000000000133', 'eve', 'Eve');
    const { conversation } = await messaging.createDirectConversation(alice.id, bob.id);
    await expect(messaging.sendMessage(conversation.id, eve.id, { content: 'Nope' }))
      .rejects.toMatchObject({ status: 403, code: 'NOT_A_MEMBER' });
  });

  it('blocks DMs, messages, calls, group adds and search in both directions', async () => {
    const alice = await addUser('100000000000000141', 'alice', 'Alice');
    const bob = await addUser('100000000000000142', 'bob', 'Bob');
    const carol = await addUser('100000000000000143', 'carol', 'Carol');
    const { conversation } = await messaging.createDirectConversation(alice.id, bob.id);
    await messaging.sendMessage(conversation.id, alice.id, { content: 'Before block' });
    const group = await messaging.createGroupConversation(alice.id, { name: 'Shared', memberIds: [bob.id, carol.id] });

    const blocked = await messaging.blockUser(alice.id, bob.id);
    expect(blocked).toMatchObject({ ok: true, userId: bob.id, blocked: true });
    expect(await messaging.listBlocks(alice.id)).toMatchObject([{ userId: bob.id }]);

    await expect(messaging.sendMessage(conversation.id, alice.id, { content: 'Nope' }))
      .rejects.toMatchObject({ status: 403, code: 'BLOCKED', message: "You can't message this person." });
    await expect(messaging.sendMessage(conversation.id, bob.id, { content: 'Nope' }))
      .rejects.toMatchObject({ status: 403, code: 'BLOCKED', message: "You can't message this person." });
    await expect(messaging.createDirectConversation(bob.id, alice.id))
      .rejects.toMatchObject({ status: 403, code: 'BLOCKED', message: "You can't message this person." });
    await expect(messaging.addGroupMember(group.conversation.id, alice.id, bob.id))
      .rejects.toMatchObject({ status: 403, code: 'BLOCKED' });
    await expect(messaging.createGroupConversation(alice.id, { memberIds: [bob.id] }))
      .rejects.toMatchObject({ status: 403, code: 'BLOCKED' });

    const groupMessage = await messaging.sendMessage(group.conversation.id, bob.id, { content: 'Group still works' });
    expect(groupMessage.content).toBe('Group still works');
    const aliceView = await messaging.listMessages(group.conversation.id, alice.id);
    expect(aliceView.messages.map(m => m.content)).toContain('Group still works');

    expect(await messaging.searchUsers(alice.id, 'bob')).toEqual([]);
    expect(await messaging.searchUsers(bob.id, 'alice')).toEqual([]);
    const contacts = await messaging.searchUsers(alice.id, '');
    expect(contacts.map(u => u.id)).not.toContain(bob.id);
    expect(contacts.map(u => u.id)).toContain(carol.id);

    await messaging.unblockUser(alice.id, bob.id);
    expect(await messaging.listBlocks(alice.id)).toEqual([]);
    expect((await messaging.searchUsers(alice.id, 'bob')).map(u => u.id)).toContain(bob.id);
    const sent = await messaging.sendMessage(conversation.id, bob.id, { content: 'After unblock' });
    expect(sent.content).toBe('After unblock');
  });

  it('limits short user searches and hides lastSeenAt from non-contacts', async () => {
    const alice = await addUser('100000000000000151', 'alice', 'Alice');
    const bob = await addUser('100000000000000152', 'bob', 'Bob');
    const carol = await addUser('100000000000000153', 'carol', 'Carol');
    await db.appRun('UPDATE app_users SET last_seen_at = ? WHERE discord_user_id IN (?, ?, ?)', [5000, alice.id, bob.id, carol.id]);
    await messaging.createDirectConversation(alice.id, bob.id);

    expect(await messaging.searchUsers(alice.id, 'c')).toEqual([]);
    const carolResult = await messaging.searchUsers(alice.id, 'car');
    expect(carolResult).toMatchObject([{ id: carol.id, lastSeenAt: null }]);
    const bobResult = await messaging.searchUsers(alice.id, 'bo');
    expect(bobResult).toMatchObject([{ id: bob.id, lastSeenAt: 5000 }]);
    const contactsOnly = await messaging.searchUsers(alice.id, '');
    expect(contactsOnly.map(u => u.id)).toEqual([bob.id]);
    expect(contactsOnly[0].lastSeenAt).toBe(5000);
  });
});

describe('messaging groups and media', () => {
  it('creates groups, manages admins and joins by invite', async () => {
    const alice = await addUser('100000000000000141', 'alice', 'Alice');
    const bob = await addUser('100000000000000142', 'bob', 'Bob');
    const carol = await addUser('100000000000000143', 'carol', 'Carol');

    const group = await messaging.createGroupConversation(alice.id, {
      name: 'Moon Squad',
      memberIds: [bob.id]
    });
    expect(group.conversation).toMatchObject({ type: 'group', name: 'Moon Squad', memberCount: 2 });
    expect(group.myRole).toBe('admin');

    const added = await messaging.addGroupMember(group.conversation.id, alice.id, carol.id);
    expect(added.members.map(member => member.id)).toContain(carol.id);

    const promoted = await messaging.setGroupMemberRole(group.conversation.id, alice.id, bob.id, 'admin');
    expect(promoted.members.find(member => member.id === bob.id).role).toBe('admin');

    const renamed = await messaging.updateGroup(group.conversation.id, alice.id, { name: 'Moon Crew' });
    expect(renamed.conversation.name).toBe('Moon Crew');

    const invite = await messaging.rotateInviteCode(group.conversation.id, alice.id);
    expect(invite.path).toBe('/messages?invite=' + invite.inviteCode);
    const preview = await messaging.getInvitePreview(invite.inviteCode);
    expect(preview).toMatchObject({ conversationId: group.conversation.id, memberCount: 3 });

    const joined = await messaging.joinByInviteCode(carol.id, invite.inviteCode);
    expect(joined.members.map(member => member.id)).toContain(carol.id);

    const removed = await messaging.removeGroupMember(group.conversation.id, alice.id, carol.id);
    expect(removed.members.map(member => member.id)).not.toContain(carol.id);

    const left = await messaging.leaveGroup(group.conversation.id, bob.id);
    expect(left.left).toBe(true);
    const details = await messaging.getConversationDetails(group.conversation.id, alice.id);
    expect(details.members.map(member => member.id)).not.toContain(bob.id);
  });

  it('forwards attachments and lists shared media', async () => {
    const alice = await addUser('100000000000000151', 'alice', 'Alice');
    const bob = await addUser('100000000000000152', 'bob', 'Bob');
    const dm = await messaging.createDirectConversation(alice.id, bob.id);
    const group = await messaging.createGroupConversation(alice.id, { name: 'Media', memberIds: [bob.id] });
    const attachmentId = crypto.randomUUID();

    await db.appRun(
      `INSERT INTO chat_uploads (id, stored_name, filename, mime_type, size_bytes, uploader_id, created_at)
       VALUES (?, 'moon.png', 'moon.png', 'image/png', 2048, ?, ?)`,
      [attachmentId, alice.id, Date.now()]
    );

    const sent = await messaging.sendMessage(dm.conversation.id, alice.id, {
      content: '',
      attachments: [{
        id: attachmentId,
        filename: 'moon.png',
        mimeType: 'image/png',
        sizeBytes: 2048,
        url: '/api/messages/attachments/' + attachmentId + '/file'
      }]
    });
    expect(sent.kind).toBe('image');
    expect(sent.attachments).toHaveLength(1);

    const media = await messaging.listConversationMedia(dm.conversation.id, bob.id);
    expect(media[0]).toMatchObject({ id: attachmentId, mimeType: 'image/png', messageId: sent.id });

    const forwarded = await messaging.forwardMessage(sent.id, alice.id, [group.conversation.id]);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].forwardedFrom).toBe('Alice');
    expect(forwarded[0].attachments).toHaveLength(1);
    expect(forwarded[0].attachments[0].id).not.toBe(attachmentId);
  });

  it('enforces group admin actions and membership caps', async () => {
    const alice = await addUser('100000000000000161', 'alice', 'Alice');
    const bob = await addUser('100000000000000162', 'bob', 'Bob');
    const group = await messaging.createGroupConversation(alice.id, { name: 'Admin only', memberIds: [bob.id] });
    await expect(messaging.rotateInviteCode(group.conversation.id, bob.id)).rejects.toMatchObject({ status: 403 });
    await expect(messaging.updateGroup(group.conversation.id, bob.id, { name: 'Nope' })).rejects.toMatchObject({ status: 403 });
    await expect(messaging.createGroupConversation(alice.id, { memberIds: [] })).rejects.toMatchObject({ code: 'NEEDS_MEMBERS' });
    await expect(messaging.forwardMessage(1, alice.id, [])).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
  });
});


describe('group invite auto-generation and allowEmpty (unit)', () => {
  let prevAppDb;
  let tempDir;

  beforeAll(async () => {
    const fs = await import('fs');
    const os = await import('os');
    const path = await import('path');
    const db = await import('../database/appChatDb.js');
    prevAppDb = process.env.MOONSTOMPER_APP_DB;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-messaging-invites-'));
    process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
    db.resetAppDbForTests();
  });

  afterAll(async () => {
    const fs = await import('fs');
    const db = await import('../database/appChatDb.js');
    db.resetAppDbForTests();
    if (prevAppDb === undefined) delete process.env.MOONSTOMPER_APP_DB;
    else process.env.MOONSTOMPER_APP_DB = prevAppDb;
    try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  });

  it('auto-generates inviteCode on createGroupConversation and permits allowEmpty: true', async () => {
    const db = await import('../database/appChatDb.js');
    const now = Date.now();
    for (const [id, name] of [['901', 'alice_u'], ['902', 'bob_u'], ['903', 'carol_u']]) {
      await db.appRun(
        `INSERT OR REPLACE INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, name, name, 'hash', now, now]
      );
    }
    const { createGroupConversation, joinByInviteCode } = await import('./messaging.js');
    const regular = await createGroupConversation('901', {
      name: 'Auto Code Group',
      memberIds: ['902']
    });
    expect(regular.conversation.inviteCode).toBeTruthy();

    const solo = await createGroupConversation('901', {
      name: 'Solo Party',
      memberIds: [],
      allowEmpty: true
    });
    expect(solo.conversation.inviteCode).toBeTruthy();
    expect(solo.conversation.memberCount).toBe(1);

    const joined = await joinByInviteCode('903', solo.conversation.inviteCode);
    expect(joined.members.map(member => member.id)).toContain('903');
  });
});
