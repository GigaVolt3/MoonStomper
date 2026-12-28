import { describe, it, expect, vi, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';

vi.mock('../../services/githubMediaStore.js', () => ({
  getStorageOverview: vi.fn(async () => ({ totalFiles: 3, folders: [] })),
  reconcileStorage: vi.fn(async () => ({})),
  deleteMediaAsset: vi.fn(async () => ({ success: true })),
  ensureMediaSchema: vi.fn(async () => {}),
  getMediaConfig: vi.fn(() => ({}))
}));

import { registerOwnerStorageRoutes } from './ownerStorage.js';
import { getMediaConfig } from '../../services/githubMediaStore.js';
import { createAuthMiddleware } from '../middleware/auth.js';

const JWT_SECRET = 'owner-storage-test-secret-0123456789';

const auth = createAuthMiddleware({
  JWT_SECRET,
  memoryDb: { prepare: () => ({ get: () => null }) },
  discordAuthCache: new Map(),
  getClientInstance: () => null,
  OWNER_ID: 'owner-1',
  tursoHelpers: {}
});

function mount({ files = [] } = {}) {
  const routes = { get: {}, post: {}, delete: {} };
  const app = {
    get: (p, ...h) => { routes.get[p] = h; },
    post: (p, ...h) => { routes.post[p] = h; },
    delete: (p, ...h) => { routes.delete[p] = h; }
  };
  registerOwnerStorageRoutes(app, {
    requireAuth: auth.requireAuth,
    memoryGet: async () => null,
    memoryAll: async () => files,
    memoryRun: async () => ({ changes: 0 }),
    memoryBatch: async () => ({ success: true }),
    markTableDirty: () => {}
  });
  return routes;
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  };
}

async function run(handlers, headers = {}) {
  const res = mockRes();
  const req = { headers, cookies: {}, query: {}, params: {}, body: {} };
  for (const h of handlers) {
    let nextCalled = false;
    await h(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return res;
}

const token = (payload) => jwt.sign(payload, JWT_SECRET);
const bearer = (value) => ({ authorization: `Bearer ${value}` });

describe('GET /api/owner/storage/overview auth chain', () => {
  beforeAll(() => {
    process.env.BOT_OWNER_ID = 'owner-1';
  });

  it('returns 200 for the bot owner', async () => {
    const routes = mount();
    const res = await run(routes.get['/api/owner/storage/overview'], bearer(token({ userId: 'owner-1', role: 'owner' })));
    expect(res.statusCode).toBe(200);
    expect(res.body.totalFiles).toBe(3);
  });

  it('returns 403 for a non-owner admin', async () => {
    const routes = mount();
    const res = await run(routes.get['/api/owner/storage/overview'], bearer(token({ userId: 'admin-1', role: 'server_admin' })));
    expect(res.statusCode).toBe(403);
  });

  it('returns 401 without a session', async () => {
    const routes = mount();
    const res = await run(routes.get['/api/owner/storage/overview']);
    expect(res.statusCode).toBe(401);
  });
});

describe('GET /api/owner/storage/files', () => {
  it('links private files to the server, because the worker refuses them', async () => {
    getMediaConfig.mockReturnValueOnce({ workerBaseUrl: 'https://worker.test' });
    const routes = mount({ files: [{ id: 'm_1_aa', visibility: 'private' }, { id: 'm_2_bb', visibility: 'public' }] });
    const res = await run(routes.get['/api/owner/storage/files'], bearer(token({ userId: 'owner-1', role: 'owner' })));
    expect(res.body.items.map((file) => file.url)).toEqual(['/api/media/m_1_aa', 'https://worker.test/v1/media/m_2_bb']);
  });
});
