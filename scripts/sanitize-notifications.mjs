import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// One-off cleanup of old generic message notifications.
// Safe by default: prints counts only. Pass --apply to delete, after a
// VACUUM INTO backup copy is written next to each database.
export const OLD_MESSAGE_MS = 7 * 86400000;
export const KEEP_PER_USER = 20;

export function parseArgs(argv = []) {
  const apply = argv.includes('--apply');
  const exportPathArg = argv.find((a) => a.startsWith('--export='));
  const exportPath = exportPathArg ? exportPathArg.slice('--export='.length) : null;
  const dbPaths = argv.filter((a) => !a.startsWith('--'));
  return { apply, exportPath, dbPaths };
}

export function timestampStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

export function planCounts(db, now = Date.now()) {
  const total = db.prepare('SELECT count(*) as count FROM user_notifications').get().count;
  const oldMessages = db.prepare(
    "SELECT count(*) as count FROM user_notifications WHERE category = 'message' AND created_at < ?",
  ).get(now - OLD_MESSAGE_MS).count;
  // Excess per user beyond the newest KEEP_PER_USER message rows.
  const users = db.prepare(
    "SELECT user_id, count(*) as count FROM user_notifications WHERE category = 'message' GROUP BY user_id",
  ).all();
  const excess = users.reduce((sum, u) => sum + Math.max(0, Number(u.count) - KEEP_PER_USER), 0);
  return { total, oldMessages, excessPerUser: excess };
}

function backupDb(dbPath, db) {
  const stamp = timestampStamp();
  const backupPath = `${dbPath}.backup-${stamp}`;
  const escaped = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return backupPath;
}

function sanitizeDb(dbPath, { apply, now = Date.now() } = {}) {
  if (!fs.existsSync(dbPath)) {
    console.log(`Skipping ${dbPath} (does not exist)`);
    return { dbPath, skipped: true };
  }
  const db = new Database(dbPath);
  try {
    const plan = planCounts(db, now);
    console.log(`\n${dbPath}: rows=${plan.total} oldMessages(>7d)=${plan.oldMessages} excessPerUser(>${KEEP_PER_USER})=${plan.excessPerUser}`);
    if (!apply) {
      console.log('  Dry run: nothing deleted. Re-run with --apply to sanitize.');
      return { dbPath, plan };
    }
    const beforeSize = fs.statSync(dbPath).size;
    const backupPath = backupDb(dbPath, db);
    console.log(`  Backup written: ${backupPath}`);

    const sevenDaysAgo = now - OLD_MESSAGE_MS;
    const delOld = db.prepare("DELETE FROM user_notifications WHERE category = 'message' AND created_at < ?").run(sevenDaysAgo);
    console.log(`  Deleted old message notifications (>7 days): ${delOld.changes}`);

    const users = db.prepare("SELECT DISTINCT user_id FROM user_notifications WHERE category = 'message'").all();
    let trimmedCount = 0;
    for (const { user_id } of users) {
      const res = db.prepare(`
        DELETE FROM user_notifications WHERE id IN (
          SELECT id FROM user_notifications WHERE user_id = ? AND category = 'message' ORDER BY created_at DESC LIMIT -1 OFFSET ${KEEP_PER_USER}
        )
      `).run(user_id);
      trimmedCount += res.changes;
    }
    console.log(`  Trimmed excess generic messages per user: ${trimmedCount}`);

    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.exec('VACUUM;');
    const totalAfter = db.prepare('SELECT count(*) as count FROM user_notifications').get().count;
    console.log(`  Remaining rows: ${totalAfter}`);
    const afterSize = fs.statSync(dbPath).size;
    console.log(`  Final size: ${(afterSize / 1048576).toFixed(2)} MB (Saved ${((beforeSize - afterSize) / 1048576).toFixed(2)} MB)`);
    return { dbPath, plan, backupPath };
  } finally {
    db.close();
  }
}

function exportAllDbs(dbPaths, jsonPath) {
  // Merge rows from every database (first copy of an id wins) so rows that
  // only exist in the second DB are not lost from the GitHub-sync export.
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  const seen = new Set();
  const rows = [];
  for (const dbPath of dbPaths) {
    if (!fs.existsSync(dbPath)) continue;
    const db = new Database(dbPath, { readonly: true });
    try {
      for (const row of db.prepare('SELECT * FROM user_notifications ORDER BY created_at ASC').all()) {
        const key = String(row.id);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
    } finally {
      db.close();
    }
  }
  rows.sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0));
  const fd = fs.openSync(jsonPath, 'w');
  try {
    fs.writeSync(fd, '[\n');
    rows.forEach((row, i) => {
      if (i > 0) fs.writeSync(fd, ',\n');
      fs.writeSync(fd, '  ' + JSON.stringify(row));
    });
    if (rows.length) fs.writeSync(fd, '\n');
    fs.writeSync(fd, ']');
  } finally {
    fs.closeSync(fd);
  }
  console.log(`Exported ${rows.length} rows to ${jsonPath}`);
  return rows.length;
}

function main() {
  const defaults = ['src/database/memory.db', 'src/database/memory.web.db'];
  const { apply, exportPath, dbPaths } = parseArgs(process.argv.slice(2));
  const targets = dbPaths.length ? dbPaths : defaults;
  const jsonPath = exportPath || 'src/database/.github_db_store/tables/user_notifications.json';

  console.log(apply ? '=== SANITIZING USER_NOTIFICATIONS TABLE (--apply) ===' : '=== USER_NOTIFICATIONS DRY RUN (pass --apply to delete) ===');
  for (const dbPath of targets) sanitizeDb(dbPath, { apply });

  if (apply) {
    exportAllDbs(targets, jsonPath);
  } else {
    console.log(`Dry run: export to ${jsonPath} skipped.`);
  }
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) main();
