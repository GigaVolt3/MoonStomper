import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocket } from 'ws';

const SECRET = 'messaging-audit-secret-0123456789abcdef';
const [ANN, BOB, CAT] = ['100000000000000001', '100000000000000002', '100000000000000003'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-msg-audit-'));
let db; let accounts; let messaging; let hubModule; let tokens; let server; let port;

beforeAll(async () => {
  process.env.MOONSTOMPER_APP_DB = path.join(dir, 'app.db');
  process.env.MOONSTOMPER_CHAT_UPLOAD_DIR = path.join(dir, 'uploads');
  process.env.OTP_SECRET = 'otp-secret-for-tests';
  db = await import('../database/appChatDb.js');
  accounts = await import('./appAccounts.js');
  messaging = await import('./messaging.js');
  hubModule = await import('./messagingHub.js');
  tokens = await import('../dashboard/authTokens.js');
  const { registerMessagingRoutes } = await import('../dashboard/routes/messaging.js');
  const now = Date.now();
  for (const [id, name] of [[ANN, 'ann'], [BOB, 'bob'], [CAT, 'cat']]) {
    await db.appRun(
      'INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, name, name, 'x', now, now]
    );
  }
  const app = express();
  app.use(express.json());
  registerMessagingRoutes(app, {
    requireAppAccount: (req, res, next) => { req.appUser = { discord_user_id: req.headers['x-user'] }; next(); },
    chatFileStore: null
  });
  server = http.createServer(app);
  const hub = hubModule.initMessagingHub({ JWT_SECRET: SECRET, OWNER_ID: 'owner' });
  server.on('upgrade', (req, socket, head) => { hub.handleUpgrade(req, socket, head); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
}, 30000);

afterAll(async () => {
  hubModule.closeMessagingHub();
  await new Promise((resolve) => server.close(resolve));
  db.closeAppDb();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still locked on Windows */ }
});

const sign = (id) => tokens.signAuthToken({ userId: id, username: id, role: 'user' }, { secret: SECRET, expiresIn: '1h' });
const post = async (user, route, body) => {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body || {})
  });
  return { status: res.status, body: await res.json() };
};
function connect(user, token = sign(user)) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `jwt_token=${token}` } });
  const events = [];
  ws.on('message', (raw) => events.push(JSON.parse(raw)));
  const next = (type) => expect.poll(() => events.find((e) => e.type === type), { timeout: 3000 }).toBeTruthy()
    .then(() => events.splice(events.findIndex((e) => e.type === type), 1)[0]);
  const opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return { ws, next, opened, closed: new Promise((resolve) => ws.on('close', resolve)) };
}

describe('messages', () => {
  it('sends every person their own view of a message', async () => {
    const chat = (await messaging.createDirectConversation(ANN, BOB)).conversation.id;
    const [ann, bob] = [connect(ANN), connect(BOB)];
    await Promise.all([ann.opened, bob.opened]);
    expect((await ann.next('hello')).presence[CAT]).toBeUndefined();
    const sent = await post(ANN, `/api/messages/conversations/${chat}/messages`, { content: 'hi' });
    expect((await bob.next('message.created')).message.mine).toBe(false);
    expect((await ann.next('message.created')).message.mine).toBe(true);

    await post(BOB, `/api/messages/messages/${sent.body.message.id}/reactions`, { emoji: '👍' });
    expect((await ann.next('message.reactions')).reactions[0].mine).toBe(false);
    expect((await bob.next('message.reactions')).reactions[0].mine).toBe(true);

    bob.ws.send(JSON.stringify({ type: 'delivered' }));
    const delivered = await ann.next('delivered.updated');
    expect(delivered).toMatchObject({ conversationId: chat, readerId: BOB });
    ann.ws.close();
    bob.ws.close();
  });

  it('saves a repeated send once', async () => {
    const chat = (await messaging.createDirectConversation(ANN, CAT)).conversation.id;
    const route = `/api/messages/conversations/${chat}/messages`;
    const results = await Promise.all([1, 2, 3].map(() => post(ANN, route, { content: 'once', clientId: 'tmp-1' })));
    expect(new Set(results.map((r) => r.body.message.id)).size).toBe(1);
    expect((await messaging.listMessages(chat, ANN)).messages).toHaveLength(1);
  });

  it('accepts only uploads the sender may use and keeps forwarded files readable', async () => {
    const id = crypto.randomUUID();
    fs.mkdirSync(process.env.MOONSTOMPER_CHAT_UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MOONSTOMPER_CHAT_UPLOAD_DIR, 'a.png'), 'png');
    await db.appRun(
      "INSERT INTO chat_uploads (id, stored_name, filename, mime_type, size_bytes, uploader_id, created_at) VALUES (?, 'a.png', 'a.png', 'image/png', 3, ?, ?)",
      [id, ANN, Date.now()]
    );
    const withBob = (await messaging.createDirectConversation(ANN, BOB)).conversation.id;
    const withCat = (await messaging.createDirectConversation(ANN, CAT)).conversation.id;
    const open = async (user) => (await fetch(`http://127.0.0.1:${port}/api/messages/attachments/${id}/file`, { headers: { 'x-user': user } })).status;

    expect((await post(BOB, `/api/messages/conversations/${withBob}/messages`, { attachments: [{ id, url: 'https://evil.example/x' }] })).status).toBe(400);
    const sent = await messaging.sendMessage(withBob, ANN, { attachments: [{ id, filename: 'fake.exe' }] });
    expect(sent.attachments[0].filename).toBe('a.png');
    expect(await open(CAT)).toBe(403);
    await messaging.forwardMessage(sent.id, ANN, [withCat]);
    await messaging.deleteMessage(sent.id, ANN, 'everyone');
    expect(await open(CAT)).toBe(200);
    expect(await open(BOB)).toBe(403);
  });

  it('forwards to all chosen chats or to none', async () => {
    const chat = (await messaging.createDirectConversation(ANN, BOB)).conversation.id;
    const message = await messaging.sendMessage(chat, ANN, { content: 'fwd' });
    const before = (await messaging.listMessages(chat, ANN)).messages.length;
    await expect(messaging.forwardMessage(message.id, ANN, [chat, 'not-mine'])).rejects.toBeTruthy();
    expect((await messaging.listMessages(chat, ANN)).messages).toHaveLength(before);
  });
});

describe('accounts', () => {
  it('ends older sessions and open sockets after a password change', async () => {
    const old = tokens.signAuthToken({ userId: CAT, username: 'cat', role: 'user', iat: Math.floor(Date.now() / 1000) - 60 }, { secret: SECRET, expiresIn: '1h' });
    const cat = connect(CAT, old);
    await cat.opened;
    await accounts.updateAppUserPassword(CAT, 'new-hash');
    hubModule.closeUserConnections(CAT);
    await cat.closed;
    await expect(connect(CAT, old).opened).rejects.toBeTruthy();
    const fresh = connect(CAT);
    await fresh.opened;
    fresh.ws.close();
  });

  it('counts parallel guesses of a code', async () => {
    const { otp } = await accounts.createOtpRecord({ discordUserId: ANN, purpose: 'password_reset' });
    const wrong = String((Number(otp) + 1) % 1000000).padStart(6, '0');
    await Promise.all(Array.from({ length: 30 }, () => accounts.verifyOtpRecord({ discordUserId: ANN, purpose: 'password_reset', otp: wrong })));
    expect((await accounts.verifyOtpRecord({ discordUserId: ANN, purpose: 'password_reset', otp })).ok).toBe(false);
  });
});
