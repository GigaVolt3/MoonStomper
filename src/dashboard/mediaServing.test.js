import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import net from 'net';
import sharp from 'sharp';

const h = vi.hoisted(() => ({
  rest: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  turso: {
    memoryGet: vi.fn(),
    memoryAll: vi.fn(),
    memoryRun: vi.fn(),
    memoryBatch: vi.fn(),
    triggerAsyncTursoSync: vi.fn()
  }
}));

vi.mock('discord.js', () => ({
  default: { ActivityType: {}, ChannelType: {} },
  ActivityType: {},
  ChannelType: {},
  Routes: {},
  REST: class MockREST {
    setToken() { return this; }
    get() { return []; }
    post() { return {}; }
    delete() { return {}; }
  }
}));

vi.mock('../database/turso.js', () => ({
  getDbMode: () => 'sqlite',
  setDbMode: vi.fn(),
  syncDatabases: vi.fn(),
  isStandaloneTursoMode: () => false,
  getMemoryClient: vi.fn(() => null),
  invalidateTursoCache: vi.fn(),
  memoryGet: h.turso.memoryGet,
  memoryAll: h.turso.memoryAll,
  memoryRun: h.turso.memoryRun,
  memoryBatch: h.turso.memoryBatch,
  getSyncStatus: vi.fn(() => ({})),
  getFullTursoUpdateStatus: vi.fn(),
  getGameClient: vi.fn()
}));

vi.mock('../database/memoryDb.js', () => ({
  db: {
    prepare: () => ({ get: () => null, all: () => [], run: () => ({ changes: 0 }) }),
    exec: () => {}, pragma: () => {}, transaction: (fn) => (...args) => fn(...args)
  },
  triggerAsyncTursoSync: h.turso.triggerAsyncTursoSync
}));

vi.mock('../database/db.js', () => ({
  clearDbCaches: vi.fn(),
  getProfile: vi.fn((userId) => ({ user_id: userId, game_username: 'TesterIGN' }))
}));

vi.mock('../services/botBridge.js', () => ({
  botBridge: {
    clearCaches: vi.fn(), reloadCommands: vi.fn(), reloadConfig: vi.fn(),
    sendAnnouncement: vi.fn(), syncMemberProfile: vi.fn(), updatePresence: vi.fn()
  }
}));
vi.mock('../utils/syncManager.js', () => ({
  isBotActive: vi.fn(() => false), getBotState: vi.fn(() => 'ACTIVE'),
  getBotRole: vi.fn(() => 'PRIMARY'), getLastHeartbeatTime: vi.fn(() => 0)
}));
vi.mock('../utils/instanceRegistry.js', () => ({
  getCachedPrimaryUrl: vi.fn(() => ''), getCachedStatus: vi.fn(() => 'ok'),
  getSelf: vi.fn(() => null), getClusterStatus: vi.fn(() => ({})),
  getClusterConfig: vi.fn(() => ({ instances: [] })), startClusterMonitor: vi.fn(),
  isSelfPrimary: vi.fn(() => false)
}));
vi.mock('../utils/groqChat.js', () => ({
  generateChatResponse: vi.fn(), generateChatStreamResponse: vi.fn()
}));

const JWT_SECRET = 'upload-serving-test-secret-0123456789abc';
let baseUrl;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  const port = await getFreePort();
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.DASHBOARD_PORT = String(port);
  process.env.DISCORD_TOKEN = 'test-discord-token';
  process.env.BOT_OWNER_ID = 'owner-1';

  delete process.env.GITHUB_MEDIA_TOKEN;
  delete process.env.GITHUB_DB_TOKEN;
  delete process.env.PORT;
  delete process.env.SERVER_PORT;
  delete process.env.DEV_MODE;
  delete process.env.TRUSTED_PROXY_HOPS;
  delete process.env.TRUSTED_CLIENT_IP_HEADER;
  delete process.env.TRUSTED_PROXY_IPS;

  const serverModule = await import('./server.js');
  serverModule.startDashboardServer();
  baseUrl = `http://127.0.0.1:${port}`;

  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${baseUrl}/api/dev/status`);
      if (r.ok) break;
    } catch {  }
    await new Promise(r => setTimeout(r, 100));
  }
}, 30000);

beforeEach(() => {
  h.turso.memoryGet.mockReset().mockResolvedValue(undefined);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue(undefined);
  h.turso.memoryBatch.mockReset().mockResolvedValue({ success: true });
  h.turso.triggerAsyncTursoSync.mockReset();
});

const ownerToken = () => jwt.sign(
  { userId: 'owner-1', username: 'Owner', role: 'owner', managedGuilds: [], sharedGuilds: [] },
  JWT_SECRET
);


async function upload(fileName, bytes, declaredType) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: declaredType }), fileName);
  const res = await fetch(`${baseUrl}/api/wiki/media/upload`, {
    method: 'POST',
    headers: { authorization: `Bearer ${ownerToken()}` },
    body: form
  });
  const json = await res.json().catch(() => null);
  const insert = h.turso.memoryRun.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO wiki_media'));
  return { res, json, insertArgs: insert ? insert[1] : null };
}

function rowFromInsert(args) {
  return {
    id: args[0],
    filename: args[1],
    url: args[2],
    mime_type: args[3],
    size_bytes: args[4],
    uploaded_by: args[5],
    storage: args[6],
    data: args[7]
  };
}

describe('wiki media upload → serve', () => {
  it('stores a text payload declared as text/html as text/plain and serves it as an attachment', async () => {
    const html = Buffer.from('<html><body><script>alert(document.cookie)</script></body></html>');
    const { res, json, insertArgs } = await upload('note.txt', html, 'text/html');

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(insertArgs, 'wiki_media insert should have run').toBeTruthy();

    expect(insertArgs[3]).toBe('text/plain');

    h.turso.memoryGet.mockResolvedValueOnce(rowFromInsert(insertArgs));
    const served = await fetch(`${baseUrl}/api/wiki/media/${insertArgs[0]}/file`);

    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(served.headers.get('content-type')).not.toContain('html');
    expect(served.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await served.arrayBuffer()).toString('utf8')).toBe(html.toString('utf8'));
  }, 30000);

  it('keeps a real PNG inline as an image with nosniff', async () => {
    const png = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 12, g: 200, b: 90, alpha: 1 } }
    }).png().toBuffer();

    const { res, json, insertArgs } = await upload('pic.png', png, 'application/octet-stream');
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(insertArgs[3]).toMatch(/^image\/(png|webp)$/);

    h.turso.memoryGet.mockResolvedValueOnce(rowFromInsert(insertArgs));
    const served = await fetch(`${baseUrl}/api/wiki/media/${insertArgs[0]}/file`);
    const contentType = served.headers.get('content-type');

    expect(served.status).toBe(200);
    expect(contentType).toMatch(/^image\/(png|webp)$/);
    expect(served.headers.get('content-disposition')).toMatch(/^inline;/);
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await served.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }, 30000);

  it('serves a pre-existing row whose stored mime_type is text/html safely (no migration needed)', async () => {
    const body = Buffer.from('<script>alert("stored-xss")</script>');
    h.turso.memoryGet.mockResolvedValueOnce({
      id: 'legacy1',
      filename: 'old-note.txt',
      url: '/api/wiki/media/legacy1/file',
      mime_type: 'text/html',
      storage: 'embedded',
      data: body.toString('base64')
    });

    const served = await fetch(`${baseUrl}/api/wiki/media/legacy1/file`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(served.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
  }, 30000);

  it('rejects an upload whose bytes are not the declared permitted type', async () => {
    const { res, json, insertArgs } = await upload('evil.png', Buffer.from('<svg onload=alert(1)>'), 'image/png');
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/not a valid image/i);
    expect(insertArgs).toBeNull();
  }, 30000);
});
