// Regressions found in the release review of December 2026.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-review-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
process.env.MOONSTOMPER_APP_DB = path.join(dir, 'app-chat.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(dir, 'ghdb');
delete process.env.GITHUB_DB_TOKEN;
delete process.env.GITHUB_TOKEN;
delete process.env.GROQ_API_KEY;

const SECRET = 'review-test-secret-0123456789abcdef0123456789';
let base; let db; let appDb; let serial = 0;
const sign = (userId, extra = {}) => jwt.sign(
  { userId, username: userId, role: 'user', jti: `session-${++serial}`, ...extra }, SECRET, { expiresIn: '1h' }
);
const owner = () => sign('owner-1', { role: 'owner' });

async function call(route, { token, method = 'GET', body, type = 'application/json' } = {}) {
  const res = await fetch(base + route, {
    method,
    redirect: 'manual',
    headers: { ...(type ? { 'content-type': type } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: res.status, json, text };
}

beforeAll(async () => {
  const memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  appDb = await import('../database/appChatDb.js');
  const { startTestDashboard } = await import('../test/helpers/dashboardServer.js');
  base = (await startTestDashboard({ jwtSecret: SECRET })).baseUrl;
}, 60000);

describe('a signed-out session', () => {
  it('is treated as signed out everywhere, and cannot link a new device', async () => {
    const token = sign('u-1');
    expect((await call('/auth/user', { token })).json.loggedIn).toBe(true);
    expect((await call('/auth/app-login?from=login', { token })).text).toContain('code-val');

    await appDb.revokeSessionToken(token, jwt.decode(token));

    expect((await call('/auth/user', { token })).json.loggedIn).toBe(false);
    expect((await call('/auth/app-login?from=login', { token })).text).not.toContain('code-val');
    expect((await call('/api/user/chat', { token, method: 'POST', body: { message: 'hi' } })).status).toBe(401);
  });
});

describe('event templates', () => {
  it('never overwrite a template of another server', async () => {
    db.prepare("INSERT INTO event_templates (id, guild_id, name, roles_json, layout_config, created_by, created_at) VALUES ('tpl-b', '222', 'Theirs', '[]', '{}', 'x', 1)").run();
    const res = await call('/api/guild/111/event-templates', { token: owner(), method: 'POST', body: { id: 'tpl-b', name: 'Mine' } });
    expect(res.status).toBe(200);
    expect(res.json.id).not.toBe('tpl-b');
    expect(db.prepare("SELECT guild_id, name FROM event_templates WHERE id = 'tpl-b'").get()).toMatchObject({ guild_id: '222', name: 'Theirs' });
    const { saveTemplate } = await import('../database/eventsDb.js');
    saveTemplate({ id: 'tpl-b', guild_id: '111', name: 'Mine', created_by: 'x' });
    expect(db.prepare("SELECT name FROM event_templates WHERE id = 'tpl-b'").get().name).toBe('Theirs');
  });
});

describe('wiki editing', () => {
  beforeEach(() => {
    for (const t of ['guide_versions', 'guide_contributors', 'guide_changes', 'guide_pages', 'wiki_user_roles']) db.prepare(`DELETE FROM ${t}`).run();
    db.prepare("INSERT INTO wiki_user_roles (user_id, wiki_role, granted_by, granted_at) VALUES ('mod', 'moderator', 'x', 1), ('ed', 'trusted_editor', 'x', 1)").run();
    db.prepare("INSERT INTO guide_pages (id, slug, title, category, content, version, status, created_by, created_by_name, created_at, updated_at) VALUES ('p1', 'p1', 'Page', 'General', 'first', 1, 'published', 'someone', 's', 1, 1), ('d1', 'd1', 'Draft', 'General', 'hidden', 1, 'draft', 'someone', 's', 1, 1)").run();
    db.prepare("INSERT INTO guide_versions (id, guide_id, version, snapshot, changed_by, created_at) VALUES ('v1', 'p1', 1, 'first', 's', 1)").run();
  });
  const versions = () => db.prepare("SELECT version FROM guide_versions WHERE guide_id = 'p1' ORDER BY version").all().map((r) => r.version);

  it('keeps one of two edits made at the same moment and tells the other person', async () => {
    const edit = (content) => call('/api/wiki/pages/p1', { token: sign('mod'), method: 'PUT', body: { content, expected_version: 1 } });
    const results = await Promise.all([edit('a'), edit('b')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(versions()).toEqual([1, 2]);
  });

  it('restores an old version once, with its history entry', async () => {
    await call('/api/wiki/pages/p1', { token: sign('mod'), method: 'PUT', body: { content: 'second' } });
    const undo = () => call('/api/wiki/pages/p1/rollback', { token: sign('mod'), method: 'POST', body: { target_version: 1 } });
    expect((await undo()).status).toBe(200);
    expect(db.prepare("SELECT content, version FROM guide_pages WHERE id = 'p1'").get()).toMatchObject({ content: 'first', version: 3 });
    expect(versions()).toEqual([1, 2, 3]);
  });

  it('does not let an editor change a draft they cannot read', async () => {
    const res = await call('/api/wiki/pages/d1', { token: sign('ed'), method: 'PUT', body: { content: 'taken over' } });
    expect(res.status).toBe(403);
    expect(db.prepare("SELECT content FROM guide_pages WHERE id = 'd1'").get().content).toBe('hidden');
  });

  it('accepts an edit request (needs guide_changes.base_version)', async () => {
    const res = await call('/api/wiki/pages/p1/edit-request', { token: sign('reader'), method: 'POST', body: { new_content: 'better' } });
    expect(res.status).toBe(200);
  });
});

describe('answers that used to claim success', () => {
  it('a backup that cannot run says so', async () => {
    const res = await call('/api/bot/control/backup', { token: owner(), method: 'POST', body: {} });
    expect(res.status).toBe(503);
    expect(res.json.success).not.toBe(true);
  });

  it('changing something that does not exist is an error', async () => {
    expect((await call('/api/owner/keys/nope/revoke', { token: owner(), method: 'POST' })).status).toBe(404);
    expect((await call('/api/owner/keys/nope/restore', { token: owner(), method: 'POST' })).status).toBe(404);
    expect((await call('/api/guild/111/event-templates/nope', { token: owner(), method: 'DELETE' })).status).toBe(404);
  });
});

describe('notifications', () => {
  it('deleting one alert by address leaves the others', async () => {
    const add = db.prepare("INSERT INTO user_notifications (id, user_id, category, title, message, data_json, created_at) VALUES (?, 'u-9', 'system', 't', 'm', '{}', 1)");
    for (const id of ['n1', 'n2', 'n3']) add.run(id);
    const left = () => db.prepare("SELECT id FROM user_notifications WHERE user_id = 'u-9' ORDER BY id").all().map((r) => r.id);
    await call('/api/notifications/history?id=n1', { token: sign('u-9'), method: 'DELETE', body: {} });
    expect(left()).toEqual(['n2', 'n3']);
    await call('/api/notifications/history', { token: sign('u-9'), method: 'DELETE' });
    expect(left()).toEqual([]);
  });
});

describe('/metrics', () => {
  it('names servers and voice channels only for the owner', async () => {
    expect((await call('/metrics')).json.voice).toBeNull();
    expect((await call('/metrics', { token: owner() })).json.voice).not.toBeNull();
  });
});

describe('browser files', () => {
  it('are kept for good only under the version of a deployment', async () => {
    const res = await fetch(`${base}/app.js?v=anything`);
    expect(res.headers.get('cache-control')).toBe('no-cache, must-revalidate');
    expect(typeof (await call('/api/version')).json.version).toBe('string');
  });
});

describe('tournament judges', () => {
  const judges = () => db.prepare("SELECT user_id FROM tournament_judges WHERE event_id = 'jt' ORDER BY user_id").all().map((r) => r.user_id);

  it('are removed by id or by the name on the page, and a wrong name is an error', async () => {
    const { createEvent, addTournamentJudge } = await import('../database/eventsDb.js');
    createEvent({ id: 'jt', guild_id: '111', channel_id: '1', title: 'T', timestamp: Date.now(), start_time: Date.now(), leader_id: 'owner-1', status: 'published', event_type: 'tournament', tournament_format: '1v1' });
    db.prepare("INSERT INTO discord_users (user_id, username, ign, updated_at) VALUES ('100000000000000011', 'ann', 'Blade', 1)").run();
    addTournamentJudge('jt', '100000000000000011', 'owner-1');
    addTournamentJudge('jt', '100000000000000012', 'owner-1');
    const page = await call('/api/tournament/jt', { token: owner() });
    expect(page.json.judges).toContain('Blade (ann)');
    expect(page.json.judge_ids).toContain('100000000000000011');
    expect((await call('/api/tournament/jt')).json.judge_ids).toBeUndefined();

    expect((await call(`/api/tournament/jt/judges/${encodeURIComponent('Nobody')}`, { token: owner(), method: 'DELETE' })).status).toBe(404);
    expect(judges()).toHaveLength(2);
    expect((await call(`/api/tournament/jt/judges/${encodeURIComponent('Blade (ann)')}`, { token: owner(), method: 'DELETE' })).status).toBe(200);
    expect(judges()).toEqual(['100000000000000012']);
    expect((await call('/api/tournament/jt/judges/100000000000000012', { token: owner(), method: 'DELETE' })).status).toBe(200);
    expect(judges()).toEqual([]);
  });
});
