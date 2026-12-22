import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const A = await import('./src/database/guildActivityDb.js');
const R = await import('./src/database/rewardDb.js');
const assert = (cond, code) => { if (!cond) { console.error('assert failed code', code); process.exit(code); } };

const G = 'guild-9';
const fakeReport = (week, rows) => ({
  week_key: week, source: 'website', processing_location: 'server', trust_level: 'server_extracted',
  extractor: { engine: 'tesseract.js', version: '7.x', template_profile: 'pc_landscape_v1' },
  image_sha256: 'hash-' + Math.random(),
  submitted_by: 'u1',
  verification: { status: 'verified', claimed_ign: 'Volt-Z' },
  page: { activity_kind: 'last_week' },
  rows,
});
const mkRow = (i, userId, ign, activity) => ({
  row_index: i, name_raw: ign, matched_user_id: userId, matched_uid: '0019608928',
  matched_name: ign, position: 'Army Breaker', level: 100, online_status: 'Online',
  activity_kind: 'last_week', activity_value: activity,
  last_week_activity: activity, weekly_activity_table: null, hero_realm_clears: 2,
  is_selected: i === 0, confidence: { activity: 95 }, flags: [],
  card: i === 0 ? { weekly_activity_current: 4155, highest_floor: 19 } : null,
});

// Submission week W02 with last_week screenshots -> target activity week W01.
const rowSet = [mkRow(0, 'u1', 'Volt-Z', 6100), mkRow(1, 'u2', 'Mei', 5000)];
const saved = A.saveExtractorReport(fakeReport('2026-W02', rowSet), { guildId: G, submittedBy: 'u1', source: 'website' });
assert(saved.reportId && !saved.duplicate, 2);
const saved2 = A.saveExtractorReport(fakeReport('2026-W02', rowSet), { guildId: G, submittedBy: 'u2', source: 'website' });
assert(saved2.reportId !== saved.reportId, 3);
A.acceptReport(saved.reportId, G, 'u1', 'player');
A.acceptReport(saved2.reportId, G, 'u2', 'player');

// Unmatched raw row: stored, excluded from consensus until manually resolved.
const ghost = A.saveExtractorReport(fakeReport('2026-W02', [mkRow(0, null, 'GhostRaw', 7000)]), { guildId: G, submittedBy: 'u3', source: 'website' });
A.acceptReport(ghost.reportId, G, 'u3', 'player');
const resolved = A.resolveReportRow(ghost.reportId, G, 0, { matchedUserId: 'u9', matchedName: 'GhostUser', matchedUid: '0099999999', isAdmin: true }, 'admin1');
assert(resolved.matched_user_id === 'u9', 25);

// created_at is now (Dec 2026) which is AFTER the W02 window (Jan 2026):
// backdate reports into the W02 submission window so they count.
db.prepare("UPDATE guild_activity_reports SET created_at = ? WHERE guild_id = ?").run(Date.parse('2026-01-07T12:00:00Z'), G);

const built = A.buildWeeklySnapshot(G, '2026-W02', { lock: true, actorId: 'admin1' });
assert(built.targets.length === 1 && built.targets[0].week_key === '2026-W01', 4);
assert(built.targets[0].rows === 3 && built.targets[0].locked_version === 1, 5);
const weekly = R.listWeeklyRows(G, '2026-W01', { lockedOnly: true });
assert(weekly.length === 3, 6);
const u1row = weekly.find(r => r.user_id === 'u1');
assert(u1row.ign_registered === 'Volt-Z' && u1row.last_week_activity === 6100, 7);
assert(u1row.card && u1row.card.highest_floor === 19, 8);
assert(Array.isArray(u1row.consensus_flags), 26);

// Late report (after Monday 15:00 UTC deadline of its submission week) is excluded.
const late = A.saveExtractorReport(fakeReport('2026-W02', rowSet), { guildId: G, submittedBy: 'u3', source: 'website' });
A.acceptReport(late.reportId, G, 'u3', 'player');
db.prepare('UPDATE guild_activity_reports SET created_at = ? WHERE id = ?').run(Date.parse('2026-01-12T21:00:00Z'), late.reportId); // Monday after 15:00 deadline
const raw2 = A.buildWeeklySnapshot(G, '2026-W02', { lock: false, actorId: 'admin1' });
assert(raw2.excluded_late === 1, 9);

// Audit re-OCR without a stored original image reports unavailable honestly.
const auditRes = await A.auditClientReportWithReocr(saved.reportId, G, {});
assert(auditRes.status === 'image_unavailable', 27);

// Withdrawn report falls out of consensus inputs.
A.withdrawReport(saved2.reportId, G, 'u2', {});
const listed = A.listAcceptedReports(G, '2026-W02');
assert(!listed.some(e => e.report.id === saved2.reportId), 10);

// Content fingerprint: same table (different bytes) is a duplicate; changed numbers are not.
const big = [0, 1, 2, 3].map(i => mkRow(i, 'u' + i, 'P' + i, 1000 + i));
const fpA = A.contentFingerprint(big);
assert(fpA && A.contentFingerprint(big.slice(0, 2)) === null, 30);
const bigSaved = A.saveExtractorReport(fakeReport('2026-W07', big), { guildId: G, submittedBy: 'u1', source: 'website' });
assert(A.findReportByContent(G, '2026-W07', fpA, null)?.id === bigSaved.reportId, 31);
assert(A.findReportByContent(G, '2026-W07', fpA, bigSaved.reportId) === null, 32);
assert(A.findReportByContent(G, '2026-W08', fpA, null) === null, 33);
const changed = big.map((r, i) => (i === 2 ? { ...r, activity_value: 9999 } : r));
assert(A.findReportByContent(G, '2026-W07', A.contentFingerprint(changed), null) === null, 34);

// Owner "Clear all data" wipes screenshot reports, rows and weekly scores too.
const cleared = R.clearGuildRewardData(G, 'owner1', 'owner');
assert(cleared.reports > 0 && cleared.reportRows > 0 && cleared.weekly > 0, 40);
const left = (t) => db.prepare('SELECT COUNT(*) AS c FROM ' + t + ' WHERE guild_id = ?').get(G).c;
assert(left('guild_activity_reports') === 0 && left('guild_activity_report_rows') === 0 && left('guild_activity_weekly') === 0, 41);

process.exit(0);
`;

describe('guildActivityDb persistence + weekly snapshot build', () => {
  it('saves reports, attributes last_week screenshots to previous week, locks snapshot, excludes late proofs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-ga-db-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        },
        encoding: 'utf8',
        timeout: 90000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 180000);
});
