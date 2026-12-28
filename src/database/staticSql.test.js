// Compiles every fixed SQL statement in src/ against a fresh database. A wrong
// column name or number of values is otherwise only seen when that code runs:
// approving a server failed for days with "4 values for 6 columns".
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'libsql';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-sql-'));
process.env.MEM_DB_PATH = path.join(dir, 'memory.db');

// Created by the code next to the statement, not by a migration.
const TEMPORARY_TABLES = /guide_contributors_new|wwm_catalogue_reporters/;

function sourceFiles(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'public' ? [] : sourceFiles(full);
    return /\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name) ? [full] : [];
  });
}

function fixedStatements(file) {
  const source = fs.readFileSync(file, 'utf8');
  const found = [];
  for (const match of source.matchAll(/`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g)) {
    const sql = match[0].slice(1, -1).trim();
    if (!/^(?:SELECT\s[\s\S]*\bFROM\b|INSERT\s[\s\S]*\bINTO\b|UPDATE\s[\s\S]*\bSET\b|DELETE\s+FROM\b|REPLACE\s+INTO\b|WITH\s[\s\S]*\bAS\s*\()/.test(sql)) continue;
    if (sql.includes('${') || TEMPORARY_TABLES.test(sql)) continue;
    found.push({ sql: sql.replace(/\\(['"])/g, '$1'), at: `${path.relative(SRC, file)}:${source.slice(0, match.index).split('\n').length}` });
  }
  return found;
}

describe('fixed SQL statements', () => {
  let handles;
  beforeAll(async () => {
    const memory = await import('./memoryDb.js');
    memory.initializeMemorySchemas();
    const { ensureOwnerAuditTable } = await import('../dashboard/routes/owner.js');
    await ensureOwnerAuditTable((sql) => memory.db.prepare(sql).run());
    const { APP_SCHEMA_SQL } = await import('./appChatDb.js');
    const { ensureBetaSchema } = await import('./betaChatDb.js');
    const app = new Database(':memory:');
    app.exec(APP_SCHEMA_SQL);
    const beta = new Database(':memory:');
    ensureBetaSchema(beta);
    handles = [memory.db, app, beta];
  }, 60000);

  it('all match the tables they use', () => {
    const statements = sourceFiles(SRC).flatMap(fixedStatements);
    expect(statements.length).toBeGreaterThan(500);
    const broken = [];
    for (const { sql, at } of statements) {
      const errors = [];
      for (const handle of handles) {
        try { handle.prepare(sql); errors.length = 0; break; } catch (err) { errors.push(err.message); }
      }
      if (errors.length) broken.push(`${at} ${errors.find((e) => !/no such table/.test(e)) || errors[0]}`);
    }
    expect(broken).toEqual([]);
  });
});
