import { createClient } from '@libsql/client';
import dotenv from 'dotenv';
dotenv.config();

const client = createClient({
  url: process.env.TURSO_MEMORY_DATABASE_URL,
  authToken: process.env.TURSO_MEMORY_AUTH_TOKEN,
});

async function main() {
  console.log('\n🔍 Turso Cloud — Data Spot Check');
  console.log(new Date().toISOString() + '\n');

  // 1. Sample profiles
  const profiles = await client.execute('SELECT user_id, username, updated_at FROM profiles ORDER BY updated_at DESC LIMIT 5');
  console.log(`📦 profiles (${profiles.rows.length} most recent):`);
  for (const r of profiles.rows) console.log(`  - ${r.username} (${r.user_id}) updated ${new Date(Number(r.updated_at)).toISOString()}`);

  // 2. Guild config
  const guilds = await client.execute('SELECT guild_id, updated_at FROM guild_config ORDER BY updated_at DESC');
  console.log(`\n📦 guild_config (${guilds.rows.length} rows):`);
  for (const r of guilds.rows) console.log(`  - guild ${r.guild_id} updated ${new Date(Number(r.updated_at)).toISOString()}`);

  // 3. Guild approval
  const approvals = await client.execute('SELECT guild_id, guild_name, status, updated_at FROM guild_approval');
  console.log(`\n📦 guild_approval (${approvals.rows.length} rows):`);
  for (const r of approvals.rows) console.log(`  - ${r.guild_name} (${r.guild_id}): ${r.status}`);

  // 4. System stats (db mode)
  const stats = await client.execute("SELECT stat_key, stat_value FROM system_stats WHERE stat_key IN ('turso_db_mode','standalone_turso_mode')");
  console.log(`\n📦 system_stats (db mode flags):`);
  if (stats.rows.length === 0) console.log('  (no db mode flags set — defaults to turso mode)');
  for (const r of stats.rows) console.log(`  - ${r.stat_key} = ${r.stat_value}`);

  // 5. Wiki guide pages
  const pages = await client.execute('SELECT id, title, status, updated_at FROM guide_pages ORDER BY updated_at DESC LIMIT 5');
  console.log(`\n📦 guide_pages (${pages.rows.length} most recent):`);
  for (const r of pages.rows) console.log(`  - [${r.status}] ${r.title} updated ${new Date(Number(r.updated_at)).toISOString()}`);

  client.close();
  console.log('\n✅ Done.\n');
}

main().catch(console.error);
