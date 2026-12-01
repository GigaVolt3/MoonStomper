const path = require('path');
const Database = require('libsql').default || require('libsql');
for (const dbFile of process.argv.slice(2)) {
  console.log('==== ' + dbFile + ' ====');
  const db = new Database(path.join(process.cwd(), dbFile), { timeout: 5000 });


  for (const p of ['journal_mode = WAL', 'synchronous = NORMAL', 'cache_size = -2048',
    'temp_store = FILE', 'mmap_size = 0', 'wal_autocheckpoint = 200',
    'journal_size_limit = 0']) { try { db.pragma(p); } catch {} }
  try {
    const cols = db.prepare("SELECT name FROM pragma_table_info('discord_users')").all().map(c => c.name);
    console.log('discord_users cols:', cols.join(','));
    const r = db.prepare("SELECT user_id, username, ign, game_uid FROM discord_users WHERE game_uid != ''").all();
    console.log('rows with uid:', r.length);
    r.forEach(x => console.log(' ', x.username, '|', JSON.stringify(x.game_uid)));
  } catch (e) {
    console.log('ERR:', e.message);
  }
  db.close();
}
