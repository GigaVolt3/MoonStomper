import { createClient } from '@libsql/client';
import dotenv from 'dotenv';
dotenv.config();

const client = createClient({
  url: process.env.TURSO_MEMORY_DATABASE_URL,
  authToken: process.env.TURSO_MEMORY_AUTH_TOKEN,
});

async function main() {
  console.log('\n🔍 Turso Cloud — Wiki Likes & Comments Check');
  console.log(new Date().toISOString() + '\n');

  // 1. Comments
  try {
    const comments = await client.execute('SELECT * FROM wiki_comments ORDER BY created_at DESC LIMIT 10');
    console.log(`📦 wiki_comments (${comments.rows.length} rows found):`);
    for (const r of comments.rows) {
      console.log(`  - Page: ${r.page_id}, User: ${r.username} (${r.user_id}), Content: ${r.content}`);
    }
  } catch (e) {
    console.log(`❌ Error fetching wiki_comments: ${e.message}`);
  }

  // 2. Reactions/Likes
  try {
    const reactions = await client.execute('SELECT * FROM wiki_page_reactions ORDER BY created_at DESC LIMIT 10');
    console.log(`\n📦 wiki_page_reactions (${reactions.rows.length} rows found):`);
    for (const r of reactions.rows) {
      console.log(`  - Page: ${r.page_id}, User: ${r.user_id}, Reaction: ${r.reaction}`);
    }
  } catch (e) {
    console.log(`❌ Error fetching wiki_page_reactions: ${e.message}`);
  }
  
  // 3. Count total
  try {
    const commentCount = await client.execute('SELECT count(*) as c FROM wiki_comments');
    const reactionCount = await client.execute('SELECT count(*) as c FROM wiki_page_reactions');
    console.log(`\n📊 Totals: Comments: ${commentCount.rows[0].c}, Reactions: ${reactionCount.rows[0].c}`);
  } catch (e) {}

  client.close();
  console.log('\n✅ Done.\n');
}

main().catch(console.error);
