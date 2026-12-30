import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

let tempDir;
let uploadDir;
let db;
let server;
let baseUrl;
const dispatched = [];
const directReads = [];
const fakeChatFiles = new Map();
let fakeEngine;
let uploadGate = null;

function startServer(app) {
  return new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = 'http://127.0.0.1:' + server.address().port;
      resolve();
    });
  });
}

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
}

async function request(userId, pathname, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (userId) headers['x-test-user'] = String(userId);
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(baseUrl + pathname, Object.assign({}, options, { headers }));
  let data = {};
  try { data = await response.json(); } catch (e) { /* empty */ }
  return { status: response.status, data, headers: response.headers };
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-messaging-routes-'));
  uploadDir = path.join(tempDir, 'uploads');
  process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
  process.env.MOONSTOMPER_CHAT_UPLOAD_DIR = uploadDir;
  process.env.JWT_SECRET = 'test-secret';
  vi.resetModules();
  db = await import('../../database/appChatDb.js');
  const { registerMessagingRoutes } = await import('./messaging.js');

  const app = express();
  app.use(express.json());
  const requireAppAccount = (req, res, next) => {
    const userId = req.headers['x-test-user'];
    if (!userId) return res.status(401).json({ error: 'Unauthorized.', code: 'NO_SESSION' });
    req.appUser = { discord_user_id: String(userId) };
    next();
  };
  fakeEngine = {
    dispatchNotification: vi.fn(async (row) => {
      dispatched.push(row);
      return { notifId: row.id || 'fake-id', delivery: { alert: true } };
    }),
    markDirectRead: vi.fn(async (userId, conversationId) => {
      directReads.push([String(userId), String(conversationId)]);
      return { marked: 1, unread: 0 };
    })
  };
  registerMessagingRoutes(app, {
    requireAppAccount,
    maxUploadQueue: 2,
    engine: fakeEngine,
    chatFileStore: {
      upload: async (name, buf) => {
        if (uploadGate) await uploadGate;
        fakeChatFiles.set(name, Buffer.from(buf));
        return true;
      },
      download: async (name) => fakeChatFiles.get(name) || null
    }
  });
  app.use((error, req, res, next) => {
    res.status(500).json({ error: error.message });
  });
  await startServer(app);
});

beforeEach(async () => {
  dispatched.length = 0;
  directReads.length = 0;
  fakeChatFiles.clear();
  uploadGate = null;
  await cleanup();
  await addUser('100000000000000301', 'alice', 'Alice');
  await addUser('100000000000000302', 'bob', 'Bob');
  await addUser('100000000000000303', 'carol', 'Carol');
});

afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  db.closeAppDb();
  try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* Windows may still hold the WAL file. */ }
});

describe('messaging routes', () => {
  it('requires an app account for every endpoint', async () => {
    const response = await request(null, '/api/messages/conversations');
    expect(response.status).toBe(401);
    expect(response.data.code).toBe('NO_SESSION');
  });

  it('creates a DM and runs the message lifecycle over HTTP', async () => {
    const created = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    expect(created.status).toBe(200);
    const conversationId = created.data.conversation.id;
    expect(created.data.conversation).toMatchObject({ type: 'dm', title: 'Bob' });

    const sent = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Hello from HTTP' })
    });
    expect(sent.status).toBe(201);
    const messageId = sent.data.message.id;
    expect(sent.data.message).toMatchObject({ content: 'Hello from HTTP', mine: true });

    const list = await request('100000000000000302', '/api/messages/conversations/' + conversationId + '/messages');
    expect(list.status).toBe(200);
    expect(list.data.messages.map(message => message.id)).toContain(messageId);

    const details = await request('100000000000000302', '/api/messages/conversations/' + conversationId);
    expect(details.status).toBe(200);
    expect(details.data.members).toHaveLength(2);

    const reaction = await request('100000000000000302', '/api/messages/messages/' + messageId + '/reactions', {
      method: 'POST',
      body: JSON.stringify({ emoji: '\u{1F44D}' })
    });
    expect(reaction.status).toBe(200);
    expect(reaction.data.reactions[0]).toMatchObject({ count: 1, mine: true });

    const pinned = await request('100000000000000302', '/api/messages/messages/' + messageId + '/pin', { method: 'POST' });
    expect(pinned.status).toBe(200);
    const pins = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/pins');
    expect(pins.data.messages.map(message => message.id)).toContain(messageId);

    const edited = await request('100000000000000301', '/api/messages/messages/' + messageId, {
      method: 'PATCH',
      body: JSON.stringify({ content: 'Edited over HTTP' })
    });
    expect(edited.status).toBe(200);
    expect(edited.data.message.content).toBe('Edited over HTTP');

    const search = await request('100000000000000302', '/api/messages/conversations/' + conversationId + '/messages/search?q=Edited');
    expect(search.status).toBe(200);
    expect(search.data.messages).toHaveLength(1);

    const read = await request('100000000000000302', '/api/messages/conversations/' + conversationId + '/read', {
      method: 'POST',
      body: JSON.stringify({ messageId })
    });
    expect(read.status).toBe(200);
    expect(read.data.lastReadMessageId).toBe(messageId);

    const forbidden = await request('100000000000000303', '/api/messages/conversations/' + conversationId + '/messages');
    expect(forbidden.status).toBe(403);
    expect(forbidden.data.code).toBe('NOT_A_MEMBER');
  });

  it('uploads an attachment and exposes it through media and message routes', async () => {
    const created = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    const conversationId = created.data.conversation.id;

    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]);
    const form = new FormData();
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'moon.png');
    const uploaded = await request('100000000000000301', '/api/messages/uploads', {
      method: 'POST',
      body: form
    });
    expect(uploaded.status).toBe(200);
    const attachment = uploaded.data.attachment;
    expect(attachment).toMatchObject({ filename: 'moon.png', mimeType: 'image/png' });
    expect(attachment.url).toBe('/api/messages/attachments/' + attachment.id + '/file');

    const sent = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: '', attachments: [attachment] })
    });
    expect(sent.status).toBe(201);
    expect(sent.data.message.kind).toBe('image');
    expect(sent.data.message.attachments).toHaveLength(1);

    const media = await request('100000000000000302', '/api/messages/conversations/' + conversationId + '/media');
    expect(media.status).toBe(200);
    expect(media.data.media[0]).toMatchObject({ id: attachment.id, mimeType: 'image/png' });

    const file = await fetch(baseUrl + attachment.url, { headers: { 'x-test-user': '100000000000000302' } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toContain('image/png');
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(bytes[0]).toBe(0x89);
  });

  it('refuses a picture nobody could open, whatever its name says', async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(24)]);
    for (const [name, type] of [['photo.heic', 'image/heic'], ['photo.jpg', 'image/jpeg'], ['favicon.ico', 'image/x-icon']]) {
      const form = new FormData();
      form.append('file', new Blob([heic], { type }), name);
      const res = await request('100000000000000301', '/api/messages/uploads', { method: 'POST', body: form });
      expect(res.status, name).toBe(400);
      expect(res.data.error).toMatch(/not allowed/);
    }
  });

  it('stores chat files in GitHub and re-downloads them when the local copy is gone', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 9]);
    const form = new FormData();
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'gh-moon.png');
    const uploaded = await request('100000000000000301', '/api/messages/uploads', {
      method: 'POST',
      body: form
    });
    expect(uploaded.status).toBe(200);
    const attachment = uploaded.data.attachment;

    // Uploaded bytes landed in the (fake) GitHub store.
    expect(fakeChatFiles.size).toBe(1);
    const [storedName, storedBuf] = [...fakeChatFiles.entries()][0];
    expect(Buffer.compare(storedBuf, Buffer.from(pngBytes))).toBe(0);

    // Simulate ephemeral-disk loss: local file gone, GET must pull from GitHub.
    const localPath = path.join(uploadDir, storedName);
    expect(fs.existsSync(localPath)).toBe(true);
    fs.rmSync(localPath);
    const file = await fetch(baseUrl + attachment.url, { headers: { 'x-test-user': '100000000000000301' } });
    expect(file.status).toBe(200);
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(bytes[0]).toBe(0x89);
    expect(fs.existsSync(localPath)).toBe(true);
  });

  it('creates groups and joins them with an invite', async () => {
    const group = await request('100000000000000301', '/api/messages/conversations/group', {
      method: 'POST',
      body: JSON.stringify({ name: 'Route Squad', memberIds: ['100000000000000302'] })
    });
    expect(group.status).toBe(200);
    const conversationId = group.data.conversation.id;
    expect(group.data.myRole).toBe('admin');

    const invite = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/invite', {
      method: 'POST'
    });
    expect(invite.status).toBe(200);
    expect(invite.data.inviteCode).toBeTruthy();

    const preview = await request('100000000000000303', '/api/messages/invites/' + invite.data.inviteCode);
    expect(preview.status).toBe(200);
    expect(preview.data.invite).toMatchObject({ conversationId, memberCount: 2 });

    const joined = await request('100000000000000303', '/api/messages/invites/' + invite.data.inviteCode + '/join', {
      method: 'POST'
    });
    expect(joined.status).toBe(200);
    expect(joined.data.members.map(member => member.id)).toContain('100000000000000303');

    const conversations = await request('100000000000000303', '/api/messages/conversations');
    expect(conversations.data.conversations.map(conversation => conversation.id)).toContain(conversationId);

    const removed = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/members/100000000000000303', {
      method: 'DELETE'
    });
    expect(removed.status).toBe(200);
    expect(removed.data.members.map(member => member.id)).not.toContain('100000000000000303');
  });

  it('auto-generates inviteCode on group creation and supports allowEmpty invite groups', async () => {
    const autoGroup = await request('100000000000000301', '/api/messages/conversations/group', {
      method: 'POST',
      body: JSON.stringify({ name: 'Auto Invite Squad', memberIds: ['100000000000000302'] })
    });
    expect(autoGroup.status).toBe(200);
    expect(autoGroup.data.conversation.inviteCode).toBeTruthy();

    const emptyGroup = await request('100000000000000301', '/api/messages/conversations/group', {
      method: 'POST',
      body: JSON.stringify({ name: 'Open Invite Lobby', memberIds: [], allowEmpty: true })
    });
    expect(emptyGroup.status).toBe(200);
    const code = emptyGroup.data.conversation.inviteCode;
    expect(code).toBeTruthy();
    expect(emptyGroup.data.conversation.memberCount).toBe(1);

    const joined = await request('100000000000000303', '/api/messages/invites/' + code + '/join', {
      method: 'POST'
    });
    expect(joined.status).toBe(200);
    expect(joined.data.members.map(member => member.id)).toContain('100000000000000303');
  });

  it('searches users and forwards messages between chats', async () => {
    const dm = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    const group = await request('100000000000000301', '/api/messages/conversations/group', {
      method: 'POST',
      body: JSON.stringify({ name: 'Forward Target', memberIds: ['100000000000000302'] })
    });
    const sent = await request('100000000000000301', '/api/messages/conversations/' + dm.data.conversation.id + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Forward me' })
    });

    const search = await request('100000000000000301', '/api/messages/users/search?q=bob');
    expect(search.status).toBe(200);
    expect(search.data.users[0]).toMatchObject({ id: '100000000000000302' });

    const forward = await request('100000000000000301', '/api/messages/messages/' + sent.data.message.id + '/forward', {
      method: 'POST',
      body: JSON.stringify({ conversationIds: [group.data.conversation.id] })
    });
    expect(forward.status).toBe(200);
    expect(forward.data.messages[0]).toMatchObject({ content: 'Forward me', forwardedFrom: 'Alice' });

    const deleted = await request('100000000000000301', '/api/messages/messages/' + sent.data.message.id + '?scope=everyone', {
      method: 'DELETE'
    });
    expect(deleted.status).toBe(200);
    expect(deleted.data.scope).toBe('everyone');
  });

  it('dispatches a dm notification to the other member only, and clears it on read', async () => {
    const created = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    const conversationId = created.data.conversation.id;

    const sent = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'ping for tests' })
    });
    expect(sent.status).toBe(201);
    // notifyDirectMessage is fire-and-forget; let it land.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      userId: '100000000000000302',
      category: 'dm',
      subType: 'dm',
      priority: 'high',
      title: 'Alice',
      message: 'ping for tests'
    });
    expect(dispatched[0].id).toBe(`dm_${conversationId}_${sent.data.message.id}_100000000000000302`);
    expect(dispatched[0].data.conversationId).toBe(conversationId);
    expect(dispatched[0].data.deepLink).toEqual({
      view: 'messages',
      conversationId,
      messageId: String(sent.data.message.id)
    });
    expect(dispatched[0].guildId).toBeUndefined();
    expect(dispatched[0].channelId).toBeUndefined();

    const read = await request('100000000000000302', '/api/messages/conversations/' + conversationId + '/read', {
      method: 'POST',
      body: JSON.stringify({ messageId: sent.data.message.id })
    });
    expect(read.status).toBe(200);
    expect(directReads).toEqual([['100000000000000302', conversationId]]);
  });

  it('dispatches an urgent vc_call notification for private-chat calls, throttled', async () => {
    const created = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    const conversationId = created.data.conversation.id;

    const call = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/call', {
      method: 'POST',
      body: JSON.stringify({})
    });
    expect(call.status).toBe(200);
    expect(call.data.notified).toBe(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      userId: '100000000000000302',
      category: 'vc_call',
      subType: 'vc_call',
      priority: 'urgent',
      title: 'Alice',
      message: 'Alice is calling you'
    });
    expect(dispatched[0].data.conversationId).toBe(conversationId);

    const again = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/call', {
      method: 'POST',
      body: JSON.stringify({})
    });
    expect(again.status).toBe(200);
    expect(again.data.notified).toBe(0);
    expect(dispatched).toHaveLength(1);

    const outsider = await request('100000000000000303', '/api/messages/conversations/' + conversationId + '/call', {
      method: 'POST',
      body: JSON.stringify({})
    });
    expect(outsider.status).toBe(403);
  });

  it('blocks and unblocks users over HTTP and enforces the block on DMs and calls', async () => {
    const created = await request('100000000000000301', '/api/messages/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ userId: '100000000000000302' })
    });
    const conversationId = created.data.conversation.id;

    const block = await request('100000000000000302', '/api/messages/blocks/100000000000000301', {
      method: 'POST',
      body: JSON.stringify({})
    });
    expect(block.status).toBe(200);
    expect(block.data).toMatchObject({ ok: true, userId: '100000000000000301', blocked: true });

    const list = await request('100000000000000302', '/api/messages/blocks');
    expect(list.status).toBe(200);
    expect(list.data.blocks).toMatchObject([{ userId: '100000000000000301' }]);

    const send = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Blocked?' })
    });
    expect(send.status).toBe(403);
    expect(send.data).toMatchObject({ code: 'BLOCKED', error: "You can't message this person." });

    const call = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/call', {
      method: 'POST',
      body: JSON.stringify({})
    });
    expect(call.status).toBe(403);
    expect(call.data).toMatchObject({ code: 'BLOCKED', error: "You can't message this person." });

    const hidden = await request('100000000000000301', '/api/messages/users/search?q=bob');
    expect(hidden.data.users).toEqual([]);

    const unblock = await request('100000000000000302', '/api/messages/blocks/100000000000000301', {
      method: 'DELETE'
    });
    expect(unblock.status).toBe(200);
    expect(unblock.data).toMatchObject({ ok: true, blocked: false });
    const after = await request('100000000000000301', '/api/messages/conversations/' + conversationId + '/messages', {
      method: 'POST',
      body: JSON.stringify({ content: 'Works again' })
    });
    expect(after.status).toBe(201);
  });

  it('processes one upload at a time, queues up to two, then answers 503 with Retry-After', async () => {
    let releaseGate;
    uploadGate = new Promise((resolve) => { releaseGate = resolve; });
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]);
    const makeForm = (name) => {
      const form = new FormData();
      form.append('file', new Blob([pngBytes], { type: 'image/png' }), name);
      return form;
    };
    const uploadOne = (name) => request('100000000000000301', '/api/messages/uploads', {
      method: 'POST',
      body: makeForm(name)
    });
    const first = uploadOne('one.png');
    await new Promise((resolve) => setTimeout(resolve, 80));
    const second = uploadOne('two.png');
    const third = uploadOne('three.png');
    await new Promise((resolve) => setTimeout(resolve, 80));
    const filesBeforeBusy = fs.readdirSync(uploadDir).length;
    const fourth = await uploadOne('four.png');
    expect(fourth.status).toBe(503);
    expect(fourth.headers.get('retry-after')).toBe('5');
    expect(fourth.data.code).toBe('UPLOAD_BUSY');
    expect(fs.readdirSync(uploadDir).length).toBe(filesBeforeBusy);

    releaseGate();
    uploadGate = null;
    const results = await Promise.all([first, second, third]);
    expect(results.map(result => result.status)).toEqual([200, 200, 200]);
  });

  it('frees the upload queue when a waiting client disconnects', async () => {
    let releaseGate;
    uploadGate = new Promise((resolve) => { releaseGate = resolve; });
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]);
    const makeForm = (name) => {
      const form = new FormData();
      form.append('file', new Blob([pngBytes], { type: 'image/png' }), name);
      return form;
    };
    const uploadOne = (name, signal) => request('100000000000000301', '/api/messages/uploads', {
      method: 'POST',
      body: makeForm(name),
      ...(signal ? { signal } : {})
    });
    const first = uploadOne('hold.png');
    await new Promise((resolve) => setTimeout(resolve, 80));
    const controller = new AbortController();
    const abandoned = uploadOne('abandon.png', controller.signal).catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, 150));
    controller.abort();
    await abandoned;
    await new Promise((resolve) => setTimeout(resolve, 80));

    releaseGate();
    uploadGate = null;
    const firstRes = await first;
    expect(firstRes.status).toBe(200);
    const after = await uploadOne('after-abort.png');
    expect(after.status).toBe(200);
  });
});
