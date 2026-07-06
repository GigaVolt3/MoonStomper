import { createClient } from '@libsql/client';
import dotenv from 'dotenv';
dotenv.config();

const url = process.env.TURSO_MEMORY_DATABASE_URL;
const authToken = process.env.TURSO_MEMORY_AUTH_TOKEN;

const client = createClient({ url, authToken });

async function main() {
  const result = await client.execute("SELECT id, slug, title, category, status FROM guide_pages ORDER BY updated_at DESC LIMIT 50");
  console.log(`Found ${result.rows.length} rows directly from Turso!`);
  for (const row of result.rows) {
    console.log(`- [${row.category}] ${row.title}`);
  }
}

main().catch(console.error);
