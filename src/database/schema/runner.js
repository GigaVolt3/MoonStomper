// Versioned schema runner. Every CREATE/ALTER statement goes through here so
// a failure is surfaced (and its migration rolled back) instead of swallowed.

export const SCHEMA_MIGRATIONS_TABLE = 'schema_migrations';

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

export function splitSqlStatements(sql) {
  return String(sql)
    .split(';')
    .map(s => s.trim())
    .filter(s => {
      if (!s) return false;
      const lines = s.split('\n').map(l => l.trim()).filter(Boolean);
      return lines.some(l => !l.startsWith('--'));
    });
}

export function execSchemaSql(handle, sql, label = 'schema') {
  const statements = splitSqlStatements(sql);
  for (let i = 0; i < statements.length; i++) {
    try {
      handle.exec(statements[i]);
    } catch (e) {
      const err = new Error(`${label} statement ${i + 1}/${statements.length} failed: ${e.message}`);
      err.cause = e;
      throw err;
    }
  }
  return statements.length;
}

function firstCodeLine(statement) {
  return statement.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('--')) || '';
}

// Tables must exist and be upgraded before indexes that reference new columns.
export function splitSchemaParts(sql) {
  const statements = splitSqlStatements(sql);
  const indexes = [];
  const tables = [];
  for (const statement of statements) {
    if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(firstCodeLine(statement))) indexes.push(statement);
    else tables.push(statement);
  }
  return { tables, indexes };
}

export function getTableColumns(handle, table) {
  return handle.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() || [];
}

export function ensureSchemaColumn(handle, migration, label = 'schema') {
  const cols = getTableColumns(handle, migration.table);
  if (cols.length === 0) {
    throw new Error(`${label}: cannot add ${migration.table}.${migration.col}; table does not exist`);
  }
  if (cols.some(c => c.name === migration.col)) return 'present';
  try {
    handle.exec(migration.sql);
    return 'added';
  } catch (e) {
    if (/duplicate column name/i.test(String(e?.message || e))) return 'present';
    const err = new Error(`${label}: ${migration.table}.${migration.col} failed: ${e.message}`);
    err.cause = e;
    throw err;
  }
}

export function ensureSchemaVersionTable(handle) {
  handle.exec(`CREATE TABLE IF NOT EXISTS ${SCHEMA_MIGRATIONS_TABLE} (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`);
}

export function getAppliedSchemaVersions(handle) {
  ensureSchemaVersionTable(handle);
  return handle.prepare(`SELECT version, name, applied_at FROM ${SCHEMA_MIGRATIONS_TABLE} ORDER BY version`).all() || [];
}

export function getSchemaVersion(handle) {
  const rows = getAppliedSchemaVersions(handle);
  return rows.length ? rows[rows.length - 1].version : 0;
}

export function runSchemaMigrations(handle, { migrations, log = console } = {}) {
  if (!Array.isArray(migrations) || migrations.length === 0) {
    throw new Error('runSchemaMigrations requires a non-empty migrations array');
  }
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].version <= sorted[i - 1].version) {
      throw new Error(`Schema migration versions must be unique and increasing (${sorted[i - 1].version}, ${sorted[i].version})`);
    }
  }

  const appliedRows = getAppliedSchemaVersions(handle);
  const applied = new Set(appliedRows.map(r => r.version));
  const pending = sorted.filter(m => !applied.has(m.version));
  const record = handle.prepare(`INSERT INTO ${SCHEMA_MIGRATIONS_TABLE} (version, name, applied_at) VALUES (?, ?, ?)`);

  for (const migration of pending) {
    const inTransaction = migration.transactional !== false;
    if (inTransaction) handle.exec('BEGIN IMMEDIATE');
    try {
      migration.up(handle);
      record.run(migration.version, migration.name, Date.now());
      if (inTransaction) handle.exec('COMMIT');
    } catch (e) {
      if (inTransaction) {
        try { handle.exec('ROLLBACK'); } catch {}
      }
      const err = new Error(`[SchemaMigration] ${migration.version}_${migration.name} failed: ${e.message}`);
      err.cause = e;
      err.migration = { version: migration.version, name: migration.name };
      try { log.error?.(err.message); } catch {}
      throw err;
    }
  }

  return {
    applied: pending.map(m => ({ version: m.version, name: m.name })),
    version: getSchemaVersion(handle),
    total: sorted.length
  };
}
