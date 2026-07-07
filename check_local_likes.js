import Database from 'libsql';
import path from 'path';

const DB_PATH = path.join(process.cwd(), 'src/database/memory.db');
const db = new Database(DB_PATH);

console.log('\n🔍 Local DB — Wiki Likes & Comments Check');
console.log(new Date().toISOString() + '\n');

try {
  const comments = db.prepare('SELECT * FROM wiki_comments ORDER BY created_at DESC LIMIT 10').all();
  console.log(`📦 wiki_comments (${comments.length} rows found):`);
  for (const r of comments) {
    console.log(`  - Page: ${r.page_id}, User: ${r.username} (${r.user_id}), Content: ${r.content}`);
  }
} catch (e) {
  console.log(`❌ Error fetching wiki_comments: ${e.message}`);
}

try {
  const reactions = db.prepare('SELECT * FROM wiki_page_reactions ORDER BY created_at DESC LIMIT 10').all();
  console.log(`\n📦 wiki_page_reactions (${reactions.length} rows found):`);
  for (const r of reactions) {
    console.log(`  - Page: ${r.page_id}, User: ${r.user_id}, Reaction: ${r.reaction}`);
  }
} catch (e) {
  console.log(`❌ Error fetching wiki_page_reactions: ${e.message}`);
}

try {
  const commentCount = db.prepare('SELECT count(*) as c FROM wiki_comments').get();
  const reactionCount = db.prepare('SELECT count(*) as c FROM wiki_page_reactions').get();
  console.log(`\n📊 Totals: Comments: ${commentCount.c}, Reactions: ${reactionCount.c}`);
} catch (e) {}

db.close();
console.log('\n✅ Done.\n');
