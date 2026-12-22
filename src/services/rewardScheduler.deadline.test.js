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
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };

const deadline = {
  submission_deadline_weekday: 5,
  submission_deadline_time: '09:30',
  submission_deadline_timezone: 'Asia/Kolkata',
};
const mkSchedule = (guildId) => R.createSchedule(guildId, {
  name: 'Weekly', recurrence_type: 'weekly', timezone: 'UTC',
  start_at: '2026-01-05T10:00:00Z', run_time: '10:00', ...deadline,
}, 'admin1', 'admin');
const mkReport = (guildId, week, hash, createdAt) => {
  const saved = A.saveExtractorReport({
    week_key: week, source: 'website', processing_location: 'server', trust_level: 'server_extracted',
    extractor: { engine: 't', version: '1', template_profile: 'p' },
    image_sha256: hash, submitted_by: 'u1',
    verification: { status: 'verified' },
    page: { activity_kind: 'last_week' },
    rows: [{
      row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1', matched_name: 'Volt-Z',
      activity_kind: 'last_week', activity_value: 6100, last_week_activity: 6100,
      level: 100, hero_realm_clears: 2,
    }],
  }, { guildId, submittedBy: 'u1', source: 'website', status: 'accepted' });
  db.prepare('UPDATE guild_activity_reports SET created_at = ? WHERE id = ?').run(createdAt, saved.reportId);
  return saved.reportId;
};

const G1 = 'guild-deadline-1';
const G2 = 'guild-deadline-2';
const s1 = mkSchedule(G1);
const s2 = mkSchedule(G2);

// Effective config resolution follows the enabled schedule.
const resolved = A.resolveGuildDeadline(G1);
assert(resolved.source === 'schedule' && resolved.scheduleId === s1.id, 1, JSON.stringify(resolved));
assert(resolved.config.submission_deadline_weekday === 5
  && resolved.config.submission_deadline_time === '09:30'
  && resolved.config.submission_deadline_timezone === 'Asia/Kolkata', 2, JSON.stringify(resolved.config));

// Auto build/lock uses the schedule deadline (Friday 09:30 IST = 04:00 UTC),
// not the default Monday 15:00 UTC.
mkReport(G1, '2026-W02', 'sha-g1-w02', Date.parse('2026-01-08T12:00:00Z'));
const built = A.autoBuildAndLockDueWeeks(G1, { now: new Date('2026-01-09T04:05:00Z') });
assert(built.length === 1, 3, JSON.stringify(built));
assert(built[0].targets.some((t) => t.week_key === '2026-W01' && t.locked_version === 1), 4, JSON.stringify(built[0].targets));
assert(R.hasLockedSnapshot(G1, '2026-W01'), 5);

// Snapshot late filter uses the schedule deadline: Friday 05:00Z is late.
mkReport(G2, '2026-W02', 'sha-g2-late', Date.parse('2026-01-09T05:00:00Z'));
const lateBuilt = A.buildWeeklySnapshot(G2, '2026-W02', { lock: false });
assert(lateBuilt.excluded_late === 1, 6, JSON.stringify(lateBuilt));

// Late-report refile uses the schedule's Saturday 00:00 IST window opening
// (Friday 18:30 UTC), not the default Tuesday 00:00 UTC opening.
const lateId = mkReport(G2, '2026-W02', 'sha-g2-refile', Date.parse('2026-01-09T20:00:00Z'));
assert(A.refileLateReports() === 1, 7);
assert(A.getReport(lateId, G2).week_key === '2026-W03', 8, A.getReport(lateId, G2).week_key);
void s2;

// Two enabled schedules (Monday 15:00 and Friday 15:00) must resolve to the
// same config at any time of the week, so upload windows and locks agree.
const G3 = 'guild-deadline-multi';
R.createSchedule(G3, {
  name: 'Monday', recurrence_type: 'weekly', timezone: 'UTC',
  start_at: '2026-01-05T10:00:00Z', run_time: '10:00',
  submission_deadline_weekday: 1, submission_deadline_time: '15:00', submission_deadline_timezone: 'UTC',
}, 'admin1', 'admin');
R.createSchedule(G3, {
  name: 'Friday', recurrence_type: 'weekly', timezone: 'UTC',
  start_at: '2026-01-05T10:00:00Z', run_time: '10:00',
  submission_deadline_weekday: 5, submission_deadline_time: '15:00', submission_deadline_timezone: 'UTC',
}, 'admin1', 'admin');
const resMonday = A.resolveGuildDeadline(G3, { now: new Date('2026-01-05T10:00:00Z') });
const resTuesday = A.resolveGuildDeadline(G3, { now: new Date('2026-01-06T10:00:00Z') });
assert(resMonday.scheduleId === resTuesday.scheduleId, 9, JSON.stringify({ resMonday, resTuesday }));
assert(resMonday.config.submission_deadline_weekday === resTuesday.config.submission_deadline_weekday
  && resMonday.config.submission_deadline_time === resTuesday.config.submission_deadline_time
  && resMonday.config.submission_deadline_timezone === resTuesday.config.submission_deadline_timezone, 12, JSON.stringify({ resMonday, resTuesday }));
mkReport(G3, '2026-W02', 'sha-g3-ok', Date.parse('2026-01-08T12:00:00Z'));
const g3Built = A.buildWeeklySnapshot(G3, '2026-W02', { lock: false });
assert(g3Built.excluded_late === 0 && g3Built.targets.some((t) => t.week_key === '2026-W01' && t.rows === 1), 10, JSON.stringify(g3Built));
process.exit(0);
`;

describe('guild schedule deadline threading', () => {
  it('uses the enabled schedule deadline for build/lock, late filtering and refile', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-deadline-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
        cwd: repoRoot,
        input: script,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DEV_MODE: 'true',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        },
        encoding: 'utf8',
        timeout: 120000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 180000);
});
