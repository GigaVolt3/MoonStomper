import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ke-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');
delete process.env.GROQ_API_KEY;

let db; let knowledge;

beforeAll(async () => {
  const memory = await import('../database/memoryDb.js');
  memory.initializeMemorySchemas();
  db = memory.db;
  knowledge = await import('./knowledgeEngine.js');
}, 60000);

beforeEach(() => {
  for (const t of ['wiki_knowledge_proposals', 'guide_pages', 'wiki_knowledge_entities', 'wiki_knowledge_observations', 'wiki_evidence_log']) {
    try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* not created yet */ }
  }
  db.prepare("INSERT INTO guide_pages (id, slug, title, category, content, content_blocks, version, status, created_by_name, created_at, updated_at) VALUES ('p1', 'public-page', 'Public', 'General', 'orig', '[{\"type\":\"text\"}]', 1, 'published', 'a', 1, 1)").run();
  db.prepare("INSERT INTO wiki_knowledge_proposals (id, page_id, field_target, current_value, proposed_value, change_type, reason, evidence_type, evidence_payload, ai_confidence, status, created_at) VALUES ('k1', 'p1', 'Attack', '8', '9', 'stat_update', 'r', 'user_text', '{}', 0.9, 'PENDING', 1)").run();
});

describe('approveProposal (SB-H5)', () => {
  it('flags page, stores approved value in metadata, and does not bump version/content', async () => {
    const result = await knowledge.approveProposal('k1', { userId: '1001', username: 'mod' });
    expect(result).toMatchObject({ success: true, applied: false, value: '9' });
    const page = db.prepare("SELECT version, needs_update, content, metadata FROM guide_pages WHERE id = 'p1'").get();
    expect(page.version).toBe(1);
    expect(page.needs_update).toBe(1);
    expect(page.content).toBe('orig');
    expect(JSON.parse(page.metadata).approvedProposal).toMatchObject({ proposalId: 'k1', field: 'Attack', value: '9' });
  });

  it('cannot approve or reject an already reviewed proposal', async () => {
    await knowledge.approveProposal('k1', { userId: '1001', username: 'mod' });
    await expect(knowledge.rejectProposal('k1', { userId: '1001', username: 'mod' })).rejects.toThrow(/already reviewed/);
    await expect(knowledge.approveProposal('k1', { userId: '1001', username: 'mod' })).rejects.toThrow(/already/);
  });
});

describe('searchKnowledge short/wildcard queries (SB-L7, SB-M5)', () => {
  it('does not match nearly everything for a 1-char query', async () => {
    expect(await knowledge.searchKnowledge('a', 10)).toEqual([]);
  });

  it('treats % as a literal, not a wildcard', async () => {
    expect(await knowledge.searchKnowledge('%', 10)).toEqual([]);
  });

  it('finds a page when its name or alias is part of a longer question', async () => {
    const add = db.prepare("INSERT INTO wiki_knowledge_entities (id, canonical_name, entity_type, category, page_id, attributes_json, aliases_json, created_at, updated_at) VALUES (?, ?, 'page', 'General', 'p1', '{}', ?, 1, 1)");
    add.run('e1', 'Zorblax Fan', '[]');
    add.run('e2', 'Some Other Name', '["quuxblade"]');
    const names = async (q) => (await knowledge.searchKnowledge(q, 10)).map((r) => r.canonical_name);
    expect(await names('how do I play zorblax fan well?')).toContain('Zorblax Fan');
    expect(await names('is quuxblade any good')).toContain('Some Other Name');
  });

  it('still finds exact 2-char abbreviations', async () => {
    const results = await knowledge.searchKnowledge('ss', 5);
    expect(results.some((r) => r.canonical_name.includes('Affinity') || r.canonical_name.toLowerCase().includes('stonesplit'))).toBe(true);
  });
});
