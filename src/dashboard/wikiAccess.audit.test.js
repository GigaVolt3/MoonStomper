import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-wiki-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
process.env.GITHUB_DB_LOCAL_DIR = path.join(dir, 'ghdb');
delete process.env.GITHUB_DB_TOKEN;
delete process.env.GROQ_API_KEY;

const SECRET = 'wiki-test-secret-0123456789abcdef0123456789';
let base; let db; let gc; let knowledge;
const sign = (userId, role = 'user') => jwt.sign({ userId, username: userId, role }, SECRET, { expiresIn: '1h' });
const [AUTHOR, OTHER, MOD, VIEWER] = ['1001', '1002', '1003', '1004'];

async function call(route, { user, method = 'GET', body } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${sign(user)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

beforeAll(async () => {
  const memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  gc = await import('../utils/wikiMediaGC.js');
  knowledge = await import('../services/knowledgeEngine.js');
  const { startTestDashboard } = await import('../test/helpers/dashboardServer.js');
  base = (await startTestDashboard({ jwtSecret: SECRET })).baseUrl;
}, 60000);

beforeEach(() => {
  for (const t of ['wiki_comments', 'wiki_page_relations', 'guide_changes', 'guide_versions', 'guide_contributors', 'wiki_knowledge_proposals', 'guide_pages', 'wiki_user_roles', 'media_chunks', 'wiki_media']) {
    try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* created on first use */ }
  }
  const role = db.prepare('INSERT INTO wiki_user_roles (user_id, wiki_role, granted_by, granted_at) VALUES (?, ?, ?, ?)');
  role.run(MOD, 'moderator', 'x', 2);
  role.run(VIEWER, 'moderator', 'x', 1);
  role.run(VIEWER, 'viewer', 'x', 2);
  const page = db.prepare("INSERT INTO guide_pages (id, slug, title, category, content, content_blocks, version, status, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, 'General', ?, ?, 1, ?, ?, 'a', 1, 1)");
  page.run('p1', 'public-page', 'Public', 'text', '[{"type":"text"}]', 'published', AUTHOR);
  page.run('d1', 'draft-page', 'Secret draft', 'hidden', null, 'draft', AUTHOR);
  db.prepare("INSERT INTO guide_versions (id, guide_id, version, snapshot, changed_by, created_at) VALUES ('v1', 'd1', 1, 'hidden', 'a', 1)").run();
});

describe('wiki drafts', () => {
  it('are visible to the author and moderators only', async () => {
    const lists = ['/api/wiki/search', '/api/wiki/guides', '/api/wiki/sync', '/api/wiki/pages'];
    const direct = ['/api/wiki/guides/draft-page', '/api/wiki/pages/d1/versions', '/api/wiki/versions/v1', '/api/wiki/pages/d1/comments'];
    for (const user of [undefined, OTHER, VIEWER]) {
      for (const route of lists) expect(JSON.stringify((await call(route, { user })).body), `${route} ${user}`).not.toContain('Secret draft');
      for (const route of direct) expect((await call(route, { user })).status, `${route} ${user}`).toBe(404);
    }
    for (const user of [AUTHOR, MOD]) {
      expect(JSON.stringify((await call('/api/wiki/search', { user })).body)).toContain('Secret draft');
      for (const route of direct) expect((await call(route, { user })).status, `${route} ${user}`).toBe(200);
    }
  });

  it('cannot be skipped by asking for the published status', async () => {
    const made = await call('/api/wiki/pages', { user: OTHER, method: 'POST', body: { title: 'Mine', status: 'published' } });
    expect(db.prepare('SELECT status FROM guide_pages WHERE id = ?').get(made.body.id).status).toBe('draft');
    expect((await call('/api/wiki/pages', { user: VIEWER, method: 'POST', body: { title: 'No' } })).status).toBe(403);
    const byMod = await call('/api/wiki/pages', { user: MOD, method: 'POST', body: { title: 'Mod page' } });
    expect(db.prepare('SELECT status FROM guide_pages WHERE id = ?').get(byMod.body.id).status).toBe('published');
  });
});

describe('edit requests', () => {
  beforeEach(() => {
    db.prepare("INSERT INTO guide_changes (id, guide_id, user_id, username, old_content, new_content, status, base_version, created_at) VALUES ('c1', 'p1', ?, 'o', 'text', 'better', 'PENDING', 1, 1)").run(OTHER);
  });

  it('are listed for moderators and applied exactly once', async () => {
    expect((await call('/api/wiki/changes', { user: OTHER })).status).toBe(403);
    const results = await Promise.all([1, 2].map(() => call('/api/wiki/changes/c1/approve', { user: MOD, method: 'POST' })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(db.prepare("SELECT content, version FROM guide_pages WHERE id = 'p1'").get()).toMatchObject({ content: 'better', version: 2 });
    expect(db.prepare("SELECT snapshot_blocks FROM guide_versions WHERE guide_id = 'p1'").all()).toHaveLength(1);
    expect((await call('/api/wiki/changes/c1/reject', { user: MOD, method: 'POST', body: {} })).status).toBe(409);
  });

  it('keep the page blocks intact through an edit and a rollback', async () => {
    await call('/api/wiki/pages/p1', { user: MOD, method: 'PUT', body: { title: 'New title' } }).then((r) => expect(r.status).toBe(200));
    await call('/api/wiki/pages/p1/rollback', { user: MOD, method: 'POST', body: { target_version: 2 } }).then((r) => expect(r.status).toBe(200));
    expect(Array.isArray(JSON.parse(db.prepare("SELECT content_blocks FROM guide_pages WHERE id = 'p1'").get().content_blocks))).toBe(true);
  });
});

describe('knowledge proposals', () => {
  it('flag the page instead of adding an unchanged version', async () => {
    db.prepare("INSERT INTO wiki_knowledge_proposals (id, page_id, field_target, current_value, proposed_value, change_type, reason, evidence_type, evidence_payload, ai_confidence, status, created_at) VALUES ('k1', 'p1', 'Attack', '8', '9', 'stat_update', 'r', 'user_text', '{}', 0.9, 'PENDING', 1)").run();
    const result = await knowledge.approveProposal('k1', { userId: MOD, username: 'mod' });
    expect(result.applied).toBe(false);
    expect(db.prepare("SELECT version, needs_update FROM guide_pages WHERE id = 'p1'").get()).toMatchObject({ version: 1, needs_update: 1 });
    await expect(knowledge.rejectProposal('k1', { userId: MOD, username: 'mod' })).rejects.toThrow(/already reviewed/);
  });
});

describe('media cleanup', () => {
  it('keeps files still in use under another address, and chunks of a running upload', async () => {
    const media = db.prepare("INSERT INTO wiki_media (id, filename, url, mime_type, size_bytes, uploaded_by, storage, created_at) VALUES (?, 'f.png', ?, 'image/png', 1, 'u', ?, 1)");
    media.run('m_used', 'https://worker.example/v1/media/m_used', 'embedded');
    media.run('m_free', '/api/wiki/media/m_free/file', 'embedded');
    db.prepare("UPDATE guide_pages SET content = '![x](/v1/media/m_used)' WHERE id = 'p1'").run();
    const { MEDIA_CHUNKS_SCHEMA_SQL } = await import('../database/schema/features.js');
    db.exec(MEDIA_CHUNKS_SCHEMA_SQL);
    db.prepare("INSERT INTO media_chunks (media_id, chunk_index, chunk_data) VALUES ('uploading', 0, 'x')").run();
    await gc.runWikiMediaGC();
    expect(db.prepare('SELECT id FROM wiki_media').all().map((r) => r.id)).toEqual(['m_used']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM media_chunks').get().n).toBe(1);

    vi.useFakeTimers({ now: Date.now() + 2 * 3600000, toFake: ['Date'] });
    await gc.runWikiMediaGC();
    vi.useRealTimers();
    expect(db.prepare('SELECT COUNT(*) AS n FROM media_chunks').get().n).toBe(0);
  });
});
