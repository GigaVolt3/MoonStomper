import { createClient } from '@libsql/client';
import dotenv from 'dotenv';
dotenv.config();

const MEMORY_URL   = process.env.TURSO_MEMORY_DATABASE_URL;
const MEMORY_TOKEN = process.env.TURSO_MEMORY_AUTH_TOKEN;
const GAME_URL     = process.env.TURSO_GAME_DATABASE_URL;
const GAME_TOKEN   = process.env.TURSO_GAME_AUTH_TOKEN;

// Expected tables for the memory DB
const EXPECTED_MEMORY_TABLES = [
  'user_personality', 'chat_history', 'user_memories', 'server_memories',
  'profiles', 'guild_config', 'welcome_dm_sent', 'key_prompt_sent',
  'guild_key_prompt_sent', 'guild_approval', 'contributed_keys', 'system_stats',
  'model_performance', 'channel_summaries', 'image_descriptions',
  'pending_conversations', 'command_history',
  'guide_pages', 'guide_changes', 'guide_versions', 'guide_contributors',
  'wiki_categories', 'wiki_comments', 'wiki_page_locks', 'wiki_user_roles',
  'wiki_media', 'wiki_page_reactions',
  'events', 'event_participants', 'event_templates', 'event_settings',
];

async function checkDb(label, url, token, expectedTables) {
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`  ${label}`);
  console.log(`  ${url}`);
  console.log('═'.repeat(60));

  if (!url || !token) {
    console.log('  ⚠️  No credentials configured — skipping.');
    return;
  }

  const client = createClient({ url, authToken: token });

  try {
    const result = await client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    );
    const cloudTables = new Set(result.rows.map(r => r.name));

    console.log(`\n  📋 Tables on Turso cloud (${cloudTables.size} total):`);
    for (const t of [...cloudTables].sort()) {
      console.log(`     ✅ ${t}`);
    }

    if (expectedTables) {
      const missing = expectedTables.filter(t => !cloudTables.has(t));
      const extra   = [...cloudTables].filter(t => !expectedTables.includes(t) && !t.startsWith('sqlite_'));

      if (missing.length > 0) {
        console.log(`\n  ❌ MISSING from Turso (${missing.length}):`);
        for (const t of missing) console.log(`     ✗  ${t}`);
      } else {
        console.log('\n  ✅ All expected tables are present in Turso cloud!');
      }

      if (extra.length > 0) {
        console.log(`\n  ℹ️  Extra tables not in expected list (${extra.length}):`);
        for (const t of extra) console.log(`     +  ${t}`);
      }
    }

    // Check row counts for key data tables
    const dataTables = expectedTables
      ? expectedTables.filter(t => cloudTables.has(t) && ['profiles','guide_pages','guild_config','guild_approval','contributed_keys','wiki_categories'].includes(t))
      : [];

    if (dataTables.length > 0) {
      console.log('\n  📊 Row counts for key tables:');
      for (const t of dataTables) {
        try {
          const r = await client.execute(`SELECT COUNT(*) as n FROM \`${t}\``);
          console.log(`     ${t}: ${r.rows[0].n} rows`);
        } catch (e) {
          console.log(`     ${t}: ERROR - ${e.message}`);
        }
      }
    }

  } catch (err) {
    console.error(`\n  ❌ CONNECTION FAILED: ${err.message}`);
  } finally {
    client.close();
  }
}

async function main() {
  console.log('\n🔍 MoonStomper Turso Cloud Database Audit');
  console.log(new Date().toISOString());

  await checkDb('MEMORY DATABASE', MEMORY_URL, MEMORY_TOKEN, EXPECTED_MEMORY_TABLES);
  await checkDb('GAME DATABASE',   GAME_URL,   GAME_TOKEN,   null);

  console.log('\n' + '═'.repeat(60) + '\n');
}

main().catch(console.error);
