import Database from 'libsql';
import path from 'path';

const dbPath = path.resolve('./src/database/memory.db');
const db = new Database(dbPath);

console.log("Checking all guide_pages ordered by updated_at...");
try {
  const pages = db.prepare("SELECT slug, title, status, category, updated_at FROM guide_pages ORDER BY updated_at DESC LIMIT 5").all();
  console.log(`Found ${pages.length} pages (recently updated):`, pages);
} catch (e) {
  console.error("Error querying guide_pages:", e.message);
}

db.close();
