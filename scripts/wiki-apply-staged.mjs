// Validate staged wiki page JSON and (with --apply) write it into a local SQLite DB.
// Usage: node scripts/wiki-apply-staged.mjs <stagedDir> <dbPath> <mapJson> [--apply]
// mapJson: {"<staged-key>": "<guide_pages.id>" | null}  (null = create new page)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { validateBlock } from '../src/dashboard/public/wiki/blocks/schema.js';
import '../src/dashboard/public/wiki/blocks/schema-definitions.js';
import { blocksToMarkdown } from '../src/dashboard/public/wiki/content-sync.js';

const [dir, dbPath, mapPath] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));

function walk(blocks, errs, p = '') {
  blocks.forEach((b, i) => {
    const r = validateBlock(b);
    if (!r.valid) errs.push(`${p}[${i}] ${b && b.type}: ${r.errors.join('; ')}`);
    const kids = [];
    const d = (b && b.data) || {};
    if (Array.isArray(d.blocks)) kids.push(d.blocks);
    for (const k of ['columns', 'tabs']) if (Array.isArray(d[k])) d[k].forEach((c) => c && Array.isArray(c.blocks) && kids.push(c.blocks));
    if (Array.isArray(d.sections)) d.sections.forEach((c) => c && Array.isArray(c.blocks) && kids.push(c.blocks));
    kids.forEach((k) => walk(k, errs, `${p}[${i}]>`));
  });
}

const staged = [];
for (const key of Object.keys(map)) {
  const f = path.join(dir, key + '.json');
  if (!fs.existsSync(f)) { console.log('MISSING', key); continue; }
  let page;
  try { page = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log('BAD JSON', key, e.message); continue; }
  const errs = [];
  if (!Array.isArray(page.content_blocks) || !page.content_blocks.length) errs.push('no content_blocks');
  else walk(page.content_blocks, errs);
  const ids = new Set();
  (function dup(bs) { bs.forEach((b) => { if (b && b.id) { if (ids.has(b.id)) errs.push('dup id ' + b.id); ids.add(b.id); } const d = (b && b.data) || {}; [d.blocks, ...(d.columns || []).map((c) => c.blocks), ...(d.tabs || []).map((c) => c.blocks), ...(d.sections || []).map((c) => c.blocks)].forEach((k) => Array.isArray(k) && dup(k)); }); })(page.content_blocks || []);
  console.log(errs.length ? 'FAIL' : 'OK  ', key, 'blocks=' + (page.content_blocks || []).length, errs.slice(0, 8).join(' | '));
  if (!errs.length) staged.push({ key, page, id: map[key] });
}
if (!apply) { console.log('dry run; pass --apply'); process.exit(0); }

fs.copyFileSync(dbPath, dbPath + '.bak-wiki-' + new Date().toISOString().slice(0, 10));
const db = new DatabaseSync(dbPath);
const now = Date.now();
const known = db.prepare('select version from guide_pages where id=?');
const unknown = staged.filter((s) => s.id && !known.get(s.id));
if (unknown.length) {
  console.log('No such page:', unknown.map((s) => `${s.key} (${s.id})`).join(', '), '- nothing was changed');
  db.close();
  process.exit(1);
}
// All pages or none.
db.exec('begin immediate');
process.on('exit', () => { try { db.exec('rollback'); } catch { /* already finished */ } });
for (const { key, page, id } of staged) {
  const blocksJson = JSON.stringify(page.content_blocks);
  const md = blocksToMarkdown(page.content_blocks);
  const tags = JSON.stringify(page.tags || []);
  if (id) {
    const cur = db.prepare('select version from guide_pages where id=?').get(id);
    const v = cur.version + 1;
    db.prepare('update guide_pages set title=?,tags=?,game_version=?,summary=?,content=?,content_blocks=?,version=?,updated_at=?,last_verified_at=?,needs_update=0 where id=?')
      .run(page.title, tags, page.game_version || '', page.summary || '', md, blocksJson, v, now, now, id);
    db.prepare('insert into guide_versions (id,guide_id,version,snapshot,snapshot_blocks,changed_by,changed_by_id,reason,game_version,created_at) values (?,?,?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), id, v, md, blocksJson, 'wiki-audit', '', 'Fact audit vs web sources 2026-12-19', page.game_version || '', now);
    console.log('updated', key, 'v' + v);
  } else {
    const nid = crypto.randomUUID();
    const slug = key.replace(/^new-/, '');
    db.prepare("insert into guide_pages (id,slug,title,category,content,content_blocks,page_type,tags,game_version,summary,version,status,created_by_name,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,1,'published','wiki-audit',?,?)")
      .run(nid, slug, page.title, page.category || 'Where Winds Meet Guide', md, blocksJson, page.page_type || 'guide', tags, page.game_version || '', page.summary || '', now, now);
    db.prepare('insert into guide_versions (id,guide_id,version,snapshot,snapshot_blocks,changed_by,changed_by_id,reason,game_version,created_at) values (?,?,?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), nid, 1, md, blocksJson, 'wiki-audit', '', 'New page from web research 2026-12-19', page.game_version || '', now);
    console.log('created', key, slug);
  }
}
db.exec('commit');
db.close();
