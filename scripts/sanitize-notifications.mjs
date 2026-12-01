import Database from 'libsql';
import fs from 'fs';
import path from 'path';

console.log('=== SANITIZING USER_NOTIFICATIONS TABLE ===');

function sanitizeDb(dbPath) {
  if (!fs.existsSync(dbPath)) {
    console.log(`Skipping ${dbPath} (does not exist)`);
    return;
  }
  const beforeSize = fs.statSync(dbPath).size;
  console.log(`\nProcessing ${dbPath} (Initial size: ${(beforeSize / 1048576).toFixed(2)} MB)...`);

  const db = new Database(dbPath);
  const totalBefore = db.prepare('SELECT count(*) as count FROM user_notifications').get().count;
  const mentionsBefore = db.prepare("SELECT count(*) as count FROM user_notifications WHERE category != 'message'").get().count;

  console.log(`  Initial rows: ${totalBefore} (Mentions/Replies/Direct: ${mentionsBefore})`);



  const sevenDaysAgo = Date.now() - 7 * 86400000;
  const delOldMessages = db.prepare("DELETE FROM user_notifications WHERE category = 'message' AND created_at < ?").run(sevenDaysAgo);
  console.log(`  Deleted old message notifications (>7 days): ${delOldMessages.changes}`);


  const users = db.prepare("SELECT DISTINCT user_id FROM user_notifications WHERE category = 'message'").all();
  let trimmedCount = 0;
  for (const { user_id } of users) {
    const res = db.prepare(`
      DELETE FROM user_notifications WHERE id IN (
        SELECT id FROM user_notifications WHERE user_id = ? AND category = 'message' ORDER BY created_at DESC LIMIT -1 OFFSET 20
      )
    `).run(user_id);
    trimmedCount += res.changes;
  }
  console.log(`  Trimmed excess generic messages per user: ${trimmedCount}`);

  const totalAfter = db.prepare('SELECT count(*) as count FROM user_notifications').get().count;
  console.log(`  Remaining rows: ${totalAfter}`);

  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  db.exec('VACUUM;');
  db.close();

  const afterSize = fs.statSync(dbPath).size;
  console.log(`  Final size: ${(afterSize / 1048576).toFixed(2)} MB (Saved ${((beforeSize - afterSize) / 1048576).toFixed(2)} MB)`);
}

sanitizeDb('src/database/memory.db');
sanitizeDb('src/database/memory.web.db');


console.log('\n--- Re-exporting user_notifications.json ---');
const cleanDb = new Database('src/database/memory.db');
const jsonPath = 'src/database/.github_db_store/tables/user_notifications.json';
const jsonBeforeSize = fs.existsSync(jsonPath) ? fs.statSync(jsonPath).size : 0;

const fd = fs.openSync(jsonPath, 'w');
fs.writeSync(fd, '[\n');
const stmt = cleanDb.prepare('SELECT * FROM user_notifications ORDER BY created_at ASC');
let first = true;
let count = 0;
for (const row of stmt.iterate()) {
  if (!first) fs.writeSync(fd, ',\n');
  fs.writeSync(fd, '  ' + JSON.stringify(row));
  first = false;
  count++;
}
fs.writeSync(fd, '\n]');
fs.closeSync(fd);
cleanDb.close();

const jsonAfterSize = fs.statSync(jsonPath).size;
console.log(`Exported ${count} rows to ${jsonPath}`);
console.log(`JSON size: ${(jsonBeforeSize / 1048576).toFixed(2)} MB -> ${(jsonAfterSize / 1048576).toFixed(2)} MB (Saved ${((jsonBeforeSize - jsonAfterSize) / 1048576).toFixed(2)} MB)`);
