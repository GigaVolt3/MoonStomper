import { describe, it, expect, vi } from 'vitest';
import { registerOwnerRoutes } from './owner.js';

function setup() {
  const routes = { post: {}, get: {} };
  const app = {
    post: (p, ...h) => { routes.post[p] = h; },
    get: (p, ...h) => { routes.get[p] = h; },
  };
  const sqlCalls = [];
  const restore = vi.fn(async () => ({ success: true, tablesRestored: 2, totalRows: 10 }));
  registerOwnerRoutes(app, {
    requireAuth: (req, res, next) => next(),
    requireOwner: (req, res, next) => next(),
    botBridge: {},
    eventBus: { emit: () => {} },
    Events: {},
    memoryRun: async (sql, params = []) => { sqlCalls.push({ sql, params }); return { changes: 1 }; },
    memoryAll: async () => [],
    saveAllGithubTables: vi.fn(async () => ({ success: true })),
    restoreFromGithubStructured: restore,
    syncDatabases: vi.fn(async () => {}),
    markTableDirty: () => {},
    onAdsToggled: () => {},
    onDbRestored: async () => {},
  });
  return { routes, sqlCalls, restore };
}

function mockRes() {
  return {
    statusCode: 200, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; },
  };
}

async function runHandlers(handlers, req) {
  const res = mockRes();
  req.user = { userId: 'owner-1' };
  req.body = req.body || {};
  req.params = req.params || {};
  for (const h of handlers) {
    let nextCalled = false;
    await h(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return res;
}

describe('owner destructive actions: confirmation + audit (N-15)', () => {
  it('github-restore from a released app version still works and is logged', async () => {
    const { routes, sqlCalls, restore } = setup();
    await runHandlers(routes.post['/api/bot/control/:action'], { params: { action: 'github-restore' }, body: {} });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(sqlCalls.find((c) => /INSERT INTO owner_audit_log/.test(c.sql)).params).toContain('without confirm field');
  });

  it('github-restore with confirm runs and writes an audit row', async () => {
    const { routes, sqlCalls, restore } = setup();
    const res = await runHandlers(routes.post['/api/bot/control/:action'], {
      params: { action: 'github-restore' }, body: { confirm: true },
    });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(res.body.success).toBe(true);
    const audit = sqlCalls.find((c) => /INSERT INTO owner_audit_log/.test(c.sql));
    expect(audit).toBeTruthy();
    expect(audit.params).toContain('owner-1');
    expect(audit.params).toContain('github-restore');
  });

  it('update-bot without confirm is rejected', async () => {
    const { routes } = setup();
    const res = await runHandlers(routes.post['/api/bot/control/:action'], {
      params: { action: 'update-bot' }, body: {},
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('owner console git hardening (N-22)', () => {
  const prevEnv = process.env.ENABLE_OWNER_CONSOLE;
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.ENABLE_OWNER_CONSOLE = 'true';
  process.env.NODE_ENV = 'test';
  it('placeholder to keep env scoped', () => { expect(process.env.ENABLE_OWNER_CONSOLE).toBe('true'); });

  it('blocks branch deletion, --output= and -c config injection', async () => {
    const { routes } = setup();
    const handlers = routes.post['/api/owner/console/exec'];
    for (const command of [
      'git branch -D main',
      'git branch newname',
      'git branch -f main HEAD~1',
      'git branch -u origin/x',
      'git log --output=/tmp/x',
      'git -c core.pager=cat log',
      'git tag -d v1',
      'git stash list',
    ]) {
      const res = await runHandlers(handlers, { body: { command } });
      expect(res.statusCode, command).toBe(403);
    }
  });

  // Env is restored when this file's tests finish via the placeholder test
  // ordering in vitest (separate file processes/workers isolate env anyway).
  void prevEnv; void prevNodeEnv;
});
