import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import net from 'net';





const h = vi.hoisted(() => ({
  rest: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  turso: {
    memoryGet: vi.fn(),
    memoryAll: vi.fn(),
    memoryRun: vi.fn(),
    memoryBatch: vi.fn(),
    triggerAsyncTursoSync: vi.fn()
  },
  upload: { resolveUploadedFile: vi.fn() },
  multerFile: null
}));

vi.mock('discord.js', () => ({
  default: { ActivityType: {}, ChannelType: {} },
  ActivityType: {},
  ChannelType: {},
  Routes: {
    guildEmojis: (g) => `/guilds/${g}/emojis`,
    guildEmoji: (g, i) => `/guilds/${g}/emojis/${i}`,
    guildStickers: (g) => `/guilds/${g}/stickers`,
    guildSticker: (g, i) => `/guilds/${g}/stickers/${i}`
  },
  REST: class MockREST {
    constructor(opts) { this.opts = opts; }
    setToken(token) { this.token = token; return this; }
    get(route) { return h.rest.get(route); }
    post(route, opts) { return h.rest.post(route, opts); }
    delete(route) { return h.rest.delete(route); }
  }
}));



vi.mock('multer', () => {
  class MulterError extends Error {}
  const single = () => (req, res, done) => {
    req.file = h.multerFile || {
      originalname: 'upload.png', filename: 'test-upload.png',
      path: 'test-upload.png', size: 100, mimetype: 'image/png'
    };
    req.body = {
      guild_id: req.headers['x-test-guild-id'] || 'global',
      name: req.headers['x-test-name'] || ''
    };
    if (typeof done === 'function') done();
  };

  const factory = () => ({ single, diskStorage: () => ({}) });
  factory.diskStorage = () => ({});
  factory.MulterError = MulterError;
  return { default: factory, MulterError, diskStorage: () => ({}) };
});

vi.mock('../database/turso.js', () => ({
  getDbMode: () => 'turso',
  setDbMode: vi.fn(),
  syncDatabases: vi.fn(),
  isStandaloneTursoMode: () => false,
  getMemoryClient: vi.fn(),
  invalidateTursoCache: vi.fn(),
  memoryGet: h.turso.memoryGet,
  memoryAll: h.turso.memoryAll,
  memoryRun: h.turso.memoryRun,
  memoryBatch: h.turso.memoryBatch,
  getSyncStatus: vi.fn(() => ({})),
  fullTursoUpdate: vi.fn(),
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

vi.mock('../database/db.js', () => ({ clearDbCaches: vi.fn() }));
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
vi.mock('../utils/uploadUtils.js', () => ({
  ALLOWED_MEDIA_EXTS: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'mp4'],
  ALLOWED_STICKER_EXTS: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'],
  allowedExtension: (name, list) => {
    const ext = String(name || '').toLowerCase().split('.').pop();
    return list.includes(ext) ? ext : null;
  },
  randomFilename: (ext) => 'test-' + Date.now() + ext,
  sanitizeName: (name, fallback, max) => String(name || fallback || '').trim().slice(0, max || 60) || fallback || 'x',
  resolveUploadedFile: h.upload.resolveUploadedFile,
  UploadValidationError: class UploadValidationError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
  }
}));



vi.mock('../database/mediaCache.js', () => ({}));

const JWT_SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
let baseUrl;
let serverModule;
let ownerToken;
let adminToken;
let strangerToken;
let demotedToken;

// Real, non-dummy Discord client so the fresh-admin recheck runs. demoted-1 is
// a member of guild-123 but no longer has Administrator.
const fakeClient = {
  isDummy: false,
  user: { id: 'bot-1' },
  guilds: {
    cache: new Map([
      ['guild-123', {
        id: 'guild-123',
        members: {
          fetch: async (userId) => ({
            id: userId,
            permissions: { has: () => String(userId) !== 'demoted-1' }
          })
        }
      }]
    ])
  }
};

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
  delete process.env.PORT;
  delete process.env.SERVER_PORT;



  process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';

  const module = await import('./server.js');
  serverModule = module;
  serverModule.startDashboardServer();
  serverModule.setDashboardClient(fakeClient);
  baseUrl = `http://127.0.0.1:${port}`;


  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${baseUrl}/api/dev/status`);
      if (r.ok) break;
    } catch {  }
    await new Promise(r => setTimeout(r, 100));
  }

  ownerToken = jwt.sign({ userId: 'owner-1', role: 'owner', managedGuilds: [] }, JWT_SECRET);
  adminToken = jwt.sign({ userId: 'admin-1', role: 'server_admin', managedGuilds: ['other-guild'] }, JWT_SECRET);
  strangerToken = jwt.sign({ userId: 'admin-2', role: 'server_admin', managedGuilds: ['guild-123'] }, JWT_SECRET);
  demotedToken = jwt.sign({ userId: 'demoted-1', role: 'server_admin', managedGuilds: ['guild-123'] }, JWT_SECRET);
});

beforeEach(() => {
  h.rest.get.mockReset().mockResolvedValue([]);
  h.rest.post.mockReset().mockResolvedValue({ id: '123', name: 'ms_emoji', animated: false });
  h.rest.delete.mockReset().mockResolvedValue({});
  h.turso.memoryGet.mockReset().mockResolvedValue(undefined);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue(undefined);
  h.turso.triggerAsyncTursoSync.mockReset();
  h.upload.resolveUploadedFile.mockReset().mockResolvedValue({
    buffer: Buffer.from('fakepngbytes'),
    diskPath: null,
    mimeType: 'image/png',
    meta: { format: 'png', width: 32, height: 32, animated: false },
    originalName: 'tank.png'
  });
  h.multerFile = null;
});

function uploadEmoji(guildId, name, token = ownerToken) {
  const headers = { authorization: `Bearer ${token}` };
  if (guildId !== undefined) headers['x-test-guild-id'] = guildId;
  if (name !== undefined) headers['x-test-name'] = name;
  return fetch(`${baseUrl}/api/emoji/upload`, { method: 'POST', headers });
}



describe('POST /api/emoji/upload', () => {
  it('creates a Discord emoji and persists it as a kind=emoji row', async () => {
    h.rest.get.mockResolvedValue([]);
    h.rest.post.mockResolvedValue({ id: '123', name: 'ms_tank', animated: false });

    const res = await uploadEmoji('guild-123', 'tank');
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.emoji).toEqual({
      id: '123', name: 'ms_tank',
      image_url: 'https://cdn.discordapp.com/emojis/123.png', animated: false
    });


    expect(h.rest.get).toHaveBeenCalledWith('/guilds/guild-123/emojis');
    expect(h.rest.post).toHaveBeenCalledTimes(1);
    const [postRoute, postOpts] = h.rest.post.mock.calls[0];
    expect(postRoute).toBe('/guilds/guild-123/emojis');
    expect(postOpts.body.name).toBe('ms_tank');
    expect(postOpts.body.image).toMatch(/^data:image\/png;base64,/);


    expect(h.upload.resolveUploadedFile).toHaveBeenCalledWith(expect.objectContaining({
      label: 'Emoji image', requireImage: true
    }));


    const insert = h.turso.memoryRun.mock.calls.find(c => String(c[0]).includes('INSERT INTO custom_stickers'));
    expect(insert).toBeTruthy();
    expect(insert[0]).toContain('kind');
    expect(insert[1]).toEqual(expect.arrayContaining([
      'guild-123', 'ms_tank', 'https://cdn.discordapp.com/emojis/123.png', 'emoji', '123'
    ]));
    expect(h.turso.triggerAsyncTursoSync).toHaveBeenCalled();
  });

  it('reuses an existing ms_ emoji instead of uploading a duplicate', async () => {
    h.rest.get.mockResolvedValue([{ id: '999', name: 'ms_tank', animated: false }]);

    h.turso.memoryGet.mockResolvedValue({ id: 'row-999', guild_id: 'guild-123', name: 'ms_tank' });

    const res = await uploadEmoji('guild-123', 'tank');
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.reused).toBe(true);
    expect(body.emoji.id).toBe('999');
    expect(body.emoji.image_url).toBe('https://cdn.discordapp.com/emojis/999.png');
    expect(h.rest.post).not.toHaveBeenCalled();



    const insert = h.turso.memoryRun.mock.calls.find(c => String(c[0]).includes('INSERT INTO custom_stickers'));
    expect(insert).toBeUndefined();
    expect(h.turso.triggerAsyncTursoSync).not.toHaveBeenCalled();
  });

  it('dedupes by name even when the Discord emoji was recreated', async () => {


    h.rest.get.mockResolvedValue([]);
    h.turso.memoryGet.mockResolvedValue({ id: 'row-999', guild_id: 'guild-123', name: 'ms_tank' });

    const res = await uploadEmoji('guild-123', 'tank');
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.reused).toBe(true);
    expect(h.rest.post).toHaveBeenCalledTimes(1);

    expect(h.turso.memoryGet).toHaveBeenCalledWith(
      expect.stringContaining("kind = 'emoji'"),
      ['guild-123', '123', 'ms_tank'], { cacheable: false }
    );
    const insert = h.turso.memoryRun.mock.calls.find(c => String(c[0]).includes('INSERT INTO custom_stickers'));
    expect(insert).toBeUndefined();
  });

  it('rejects uploads without a target guild (global → 400)', async () => {
    const res = await uploadEmoji(undefined, 'tank');
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toMatch(/specific Discord server/i);
    expect(h.rest.post).not.toHaveBeenCalled();
    expect(h.upload.resolveUploadedFile).not.toHaveBeenCalled();
  });

  it('rejects server admins who do not manage the guild', async () => {
    const res = await uploadEmoji('guild-123', 'tank', adminToken);

    expect(res.status).toBe(403);
    expect(h.rest.post).not.toHaveBeenCalled();
  });

  it('rejects a demoted admin whose token still lists the guild', async () => {
    const res = await uploadEmoji('guild-123', 'tank', demotedToken);

    expect(res.status).toBe(403);
    expect(h.rest.post).not.toHaveBeenCalled();
    expect(h.upload.resolveUploadedFile).not.toHaveBeenCalled();
  });
});



describe('DELETE /api/stickers/:stickerId', () => {
  it('deletes the Discord emoji and the stored row for kind=emoji', async () => {
    h.turso.memoryGet.mockResolvedValue({
      id: 'st1', guild_id: 'guild-123', uploaded_by: 'owner-1', name: 'ms_tank',
      image_url: 'https://cdn.discordapp.com/emojis/123.png',
      storage: 'remote', kind: 'emoji', discord_sticker_id: '123'
    });

    const res = await fetch(`${baseUrl}/api/stickers/st1`, {
      method: 'DELETE', headers: { authorization: `Bearer ${ownerToken}` }
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(h.turso.memoryGet).toHaveBeenCalledWith(
      'SELECT * FROM custom_stickers WHERE id = ?', ['st1'], { cacheable: false }
    );

    expect(h.rest.delete).toHaveBeenCalledWith('/guilds/guild-123/emojis/123');
    expect(h.turso.memoryRun).toHaveBeenCalledWith('DELETE FROM custom_stickers WHERE id = ?', ['st1']);
  });

  it('deletes the Discord sticker for kind=sticker rows', async () => {
    h.turso.memoryGet.mockResolvedValue({
      id: 'st2', guild_id: 'guild-123', uploaded_by: 'owner-1', name: 'RoleIcon',
      image_url: '/uploads/x.png', storage: 'disk', kind: 'sticker', discord_sticker_id: 'st9'
    });

    const res = await fetch(`${baseUrl}/api/stickers/st2`, {
      method: 'DELETE', headers: { authorization: `Bearer ${ownerToken}` }
    });

    expect(res.status).toBe(200);
    expect(h.rest.delete).toHaveBeenCalledWith('/guilds/guild-123/stickers/st9');
  });

  it('forbids deleting a row uploaded by someone else (non-owner)', async () => {
    h.turso.memoryGet.mockResolvedValue({
      id: 'st3', guild_id: 'guild-123', uploaded_by: 'someone-else', name: 'ms_tank',
      image_url: 'https://cdn.discordapp.com/emojis/x.png',
      storage: 'remote', kind: 'emoji', discord_sticker_id: 'x'
    });

    const res = await fetch(`${baseUrl}/api/stickers/st3`, {
      method: 'DELETE', headers: { authorization: `Bearer ${strangerToken}` }
    });

    expect(res.status).toBe(403);
    expect(h.rest.delete).not.toHaveBeenCalled();
    expect(h.turso.memoryRun).not.toHaveBeenCalled();
  });
});



describe('GET /api/emoji/list', () => {
  it('lists ms_ emojis that exist in Discord but have no custom_stickers row', async () => {
    h.rest.get.mockResolvedValue([
      { id: '111', name: 'ms_warrior', animated: false },
      { id: '222', name: 'ms_tank', animated: true },
      { id: '333', name: 'human_emoji', animated: false }
    ]);
    h.turso.memoryAll.mockResolvedValue([{ discord_sticker_id: '222' }]);

    const res = await fetch(`${baseUrl}/api/emoji/list?guild_id=guild-123`, {
      headers: { authorization: `Bearer ${ownerToken}` }
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.emojis).toEqual([{
      id: '111', name: 'ms_warrior',
      image_url: 'https://cdn.discordapp.com/emojis/111.png', animated: false
    }]);


    expect(h.rest.get).toHaveBeenCalledWith('/guilds/guild-123/emojis');
    expect(h.turso.memoryAll).toHaveBeenCalledWith(
      expect.stringContaining("kind = 'emoji'"), ['guild-123'], { cacheable: false }
    );
  });

  it('returns an empty list for global/no guild or missing token', async () => {
    const res = await fetch(`${baseUrl}/api/emoji/list?guild_id=global`, {
      headers: { authorization: `Bearer ${ownerToken}` }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ emojis: [] });
    expect(h.rest.get).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const res = await fetch(`${baseUrl}/api/emoji/list?guild_id=guild-123`);
    expect(res.status).toBe(401);
    expect(h.rest.get).not.toHaveBeenCalled();
  });
});



describe('DELETE /api/emoji/:emojiId', () => {
  it('deletes a bot-managed ms_ emoji straight from Discord', async () => {
    h.rest.get.mockResolvedValue([{ id: '111', name: 'ms_warrior', animated: false }]);

    const res = await fetch(`${baseUrl}/api/emoji/111?guild_id=guild-123`, {
      method: 'DELETE', headers: { authorization: `Bearer ${ownerToken}` }
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(h.rest.delete).toHaveBeenCalledWith('/guilds/guild-123/emojis/111');

    expect(h.turso.memoryRun).toHaveBeenCalledWith(
      expect.stringContaining('discord_sticker_id = ?'), ['111']
    );
  });

  it('404s when the emoji does not exist in the guild', async () => {
    h.rest.get.mockResolvedValue([{ id: '999', name: 'ms_other', animated: false }]);

    const res = await fetch(`${baseUrl}/api/emoji/111?guild_id=guild-123`, {
      method: 'DELETE', headers: { authorization: `Bearer ${ownerToken}` }
    });

    expect(res.status).toBe(404);
    expect(h.rest.delete).not.toHaveBeenCalled();
  });

  it('refuses to delete emojis that are not bot-managed (no ms_ prefix)', async () => {
    h.rest.get.mockResolvedValue([{ id: '111', name: 'human_emoji', animated: false }]);

    const res = await fetch(`${baseUrl}/api/emoji/111?guild_id=guild-123`, {
      method: 'DELETE', headers: { authorization: `Bearer ${ownerToken}` }
    });

    expect(res.status).toBe(400);
    expect(h.rest.delete).not.toHaveBeenCalled();
  });

  it('forbids admins who do not manage the guild', async () => {
    h.rest.get.mockResolvedValue([{ id: '111', name: 'ms_warrior', animated: false }]);

    const res = await fetch(`${baseUrl}/api/emoji/111?guild_id=guild-123`, {
      method: 'DELETE', headers: { authorization: `Bearer ${adminToken}` }
    });

    expect(res.status).toBe(403);
    expect(h.rest.delete).not.toHaveBeenCalled();
    expect(h.turso.memoryRun).not.toHaveBeenCalled();
  });

  it('forbids a demoted admin whose token still lists the guild', async () => {
    h.rest.get.mockResolvedValue([{ id: '111', name: 'ms_warrior', animated: false }]);

    const res = await fetch(`${baseUrl}/api/emoji/111?guild_id=guild-123`, {
      method: 'DELETE', headers: { authorization: `Bearer ${demotedToken}` }
    });

    expect(res.status).toBe(403);
    expect(h.rest.delete).not.toHaveBeenCalled();
    expect(h.turso.memoryRun).not.toHaveBeenCalled();
  });
});
