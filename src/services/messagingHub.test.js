import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';

let tempDir;
let db;
let hub;
let server;
let baseUrl;
let token;
const userId = '100000000000000401';

function waitForMessage(socket, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('Timed out waiting for ' + type));
    }, 3000);
    function onMessage(raw) {
      let data;
      try { data = JSON.parse(raw.toString()); } catch (e) { return; }
      if (type && data.type !== type) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(data);
    }
    socket.on('message', onMessage);
  });
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-hub-'));
  process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
  process.env.JWT_SECRET = 'hub-test-secret';
  vi.resetModules();
  db = await import('../../src/database/appChatDb.js');
  const { signAuthToken } = await import('../dashboard/authTokens.js');
  const accounts = await import('./appAccounts.js');
  const { initMessagingHub } = await import('./messagingHub.js');

  const now = Date.now();
  await db.appRun(
    `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, 'hub_user', 'Hub User', 'test-hash', now, now]
  );
  const user = await accounts.getAppUser(userId);
  token = signAuthToken(accounts.sessionPayload(user), { expiresIn: '1h', secret: 'hub-test-secret' });

  hub = initMessagingHub({ JWT_SECRET: 'hub-test-secret', OWNER_ID: 'owner-1' });
  server = http.createServer((req, res) => {
    res.statusCode = 404;
    res.end('not found');
  });
  server.on('upgrade', (request, socket, head) => {
    hub.handleUpgrade(request, socket, head).catch(() => {
      try { socket.destroy(); } catch (e) { /* ignore */ }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    baseUrl = 'ws://127.0.0.1:' + server.address().port + '/ws/messages';
    resolve();
  }));
});

afterAll(async () => {
  if (hub) hub.close();
  await new Promise(resolve => server.close(resolve));
  db.closeAppDb();
  try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* Windows may still hold the WAL file. */ }
});

describe('messagingHub', () => {
  it('rejects upgrades without a valid app-account token', async () => {
    const noCookie = new WebSocket(baseUrl);
    const noCookieStatus = await new Promise((resolve) => {
      noCookie.on('unexpected-response', (req, res) => resolve(res.statusCode));
      noCookie.on('error', () => resolve('error'));
      noCookie.on('open', () => resolve('open'));
      setTimeout(() => resolve('timeout'), 1500);
    });
    expect(noCookieStatus).toBe(401);

    const badToken = new WebSocket(baseUrl, { headers: { Cookie: 'jwt_token=not-a-token' } });
    const badTokenStatus = await new Promise((resolve) => {
      badToken.on('unexpected-response', (req, res) => resolve(res.statusCode));
      badToken.on('error', () => resolve('error'));
      badToken.on('open', () => resolve('open'));
      setTimeout(() => resolve('timeout'), 1500);
    });
    expect(badTokenStatus).toBe(401);
  });

  it('greets an authenticated client and answers ping', async () => {
    const socket = new WebSocket(baseUrl, { headers: { Cookie: 'jwt_token=' + token } });
    const hello = await waitForMessage(socket, 'hello');
    expect(hello.user).toMatchObject({ id: userId, username: 'hub_user', displayName: 'Hub User' });
    expect(hub.connectionCount()).toBe(1);
    expect(hub.getPresence(userId).status).toBe('online');

    socket.send(JSON.stringify({ type: 'ping' }));
    const pong = await waitForMessage(socket, 'pong');
    expect(typeof pong.ts).toBe('number');

    const delivered = hub.emitToUser(userId, { type: 'test.event', value: 7 });
    expect(delivered).toBe(1);
    const custom = await waitForMessage(socket, 'test.event');
    expect(custom.value).toBe(7);

    const closed = new Promise(resolve => socket.once('close', resolve));
    socket.close();
    await closed;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(hub.connectionCount()).toBe(0);
    expect(hub.getPresence(userId).status).toBe('offline');
  });

  it('accepts an Authorization Bearer token without a cookie', async () => {
    const socket = new WebSocket(baseUrl, { headers: { Authorization: 'Bearer ' + token } });
    const hello = await waitForMessage(socket, 'hello');
    expect(hello.user).toMatchObject({ id: userId, username: 'hub_user' });
    const closed = new Promise(resolve => socket.once('close', resolve));
    socket.close();
    await closed;
    await new Promise(resolve => setTimeout(resolve, 30));
  });

  it('closes only sockets opened with the logged-out session token', async () => {
    const { signAuthToken } = await import('../dashboard/authTokens.js');
    const accounts = await import('./appAccounts.js');
    const { closeSessionConnections } = await import('./messagingHub.js');
    const user = await accounts.getAppUser(userId);
    const payload = accounts.sessionPayload(user);
    const tokenA = signAuthToken({ ...payload, jti: 'sess-a' }, { expiresIn: '1h', secret: 'hub-test-secret' });
    const tokenB = signAuthToken({ ...payload, jti: 'sess-b' }, { expiresIn: '1h', secret: 'hub-test-secret' });
    const sockA = new WebSocket(baseUrl, { headers: { Cookie: 'jwt_token=' + tokenA } });
    await waitForMessage(sockA, 'hello');
    const sockB = new WebSocket(baseUrl, { headers: { Cookie: 'jwt_token=' + tokenB } });
    await waitForMessage(sockB, 'hello');
    expect(hub.connectionCount()).toBe(2);

    const closedA = new Promise(resolve => sockA.once('close', resolve));
    closeSessionConnections({ jti: 'sess-a' }, tokenA);
    await closedA;
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(hub.connectionCount()).toBe(1);

    sockB.send(JSON.stringify({ type: 'ping' }));
    const pong = await waitForMessage(sockB, 'pong');
    expect(typeof pong.ts).toBe('number');
    const closedB = new Promise(resolve => sockB.once('close', resolve));
    sockB.close();
    await closedB;
    await new Promise(resolve => setTimeout(resolve, 30));
  });
});
