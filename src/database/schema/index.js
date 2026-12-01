// The single versioned schema path for the memory database.
//
// Existing databases adopt it safely: every migration is idempotent
// (CREATE IF NOT EXISTS plus per-column PRAGMA checks), so a pre-version DB is
// brought forward without dropping or rewriting data. Failures roll back and
// throw; they are never swallowed.

import { CORE_SCHEMA_SQL, CORE_AUDIT_SCHEMA_SQL, CORE_COLUMN_MIGRATIONS } from './core.js';
import {
  MEDIA_CHUNKS_SCHEMA_SQL,
  PERSONALITY_SCHEMA_SQL,
  NOTIFICATION_SCHEMA_STATEMENTS,
  NOTIFICATION_COLUMN_MIGRATIONS,
  GROQ_CATALOG_SCHEMA_SQL,
  PRESENCE_SCHEMA_SQL,
  APP_LINK_CODES_SCHEMA_SQL,
  APP_LINK_CODE_COLUMN_MIGRATIONS,
  MEDIA_ASSETS_SCHEMA_STATEMENTS,
  GUIDE_WIKI_SCHEMA_SQL,
  GUIDE_WIKI_COLUMN_MIGRATIONS
} from './features.js';
import { ensureGuideContributorsPk } from './guideContributors.js';
import { execSchemaSql, ensureSchemaColumn, runSchemaMigrations, splitSchemaParts } from './runner.js';

function ensureColumns(handle, migrations, label) {
  for (const migration of migrations) {
    ensureSchemaColumn(handle, migration, label);
  }
}

export const SCHEMA_MIGRATIONS = [
  {
    version: 1,
    name: 'core',
    up(handle) {
      const parts = splitSchemaParts(CORE_SCHEMA_SQL);
      for (const statement of parts.tables) execSchemaSql(handle, statement, 'core');
      ensureColumns(handle, CORE_COLUMN_MIGRATIONS, 'core');
      for (const statement of parts.indexes) execSchemaSql(handle, statement, 'core-index');
      execSchemaSql(handle, CORE_AUDIT_SCHEMA_SQL, 'core-audit');
    }
  },
  {
    version: 2,
    name: 'guide_wiki',
    up(handle) {
      execSchemaSql(handle, GUIDE_WIKI_SCHEMA_SQL, 'guide-wiki');
      ensureColumns(handle, GUIDE_WIKI_COLUMN_MIGRATIONS, 'guide-wiki');
    }
  },
  {
    version: 3,
    name: 'guide_contributors_pk',
    // The rebuild owns its transaction; nesting is not supported.
    transactional: false,
    up(handle) {
      ensureGuideContributorsPk(handle);
    }
  },
  {
    version: 4,
    name: 'notifications',
    up(handle) {
      execSchemaSql(handle, NOTIFICATION_SCHEMA_STATEMENTS.join(';\n'), 'notifications');
      ensureColumns(handle, NOTIFICATION_COLUMN_MIGRATIONS, 'notifications');
    }
  },
  {
    version: 5,
    name: 'features',
    up(handle) {
      execSchemaSql(handle, APP_LINK_CODES_SCHEMA_SQL, 'app-link-codes');
      ensureColumns(handle, APP_LINK_CODE_COLUMN_MIGRATIONS, 'app-link-codes');
      execSchemaSql(handle, MEDIA_CHUNKS_SCHEMA_SQL, 'media-chunks');
      execSchemaSql(handle, PERSONALITY_SCHEMA_SQL, 'personality');
      execSchemaSql(handle, GROQ_CATALOG_SCHEMA_SQL, 'groq-catalog');
      execSchemaSql(handle, PRESENCE_SCHEMA_SQL, 'presence');
      execSchemaSql(handle, MEDIA_ASSETS_SCHEMA_STATEMENTS.join(';\n'), 'media-assets');
    }
  }
];

export const SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1].version;

export function applySchemaMigrations(handle, opts = {}) {
  return runSchemaMigrations(handle, { migrations: SCHEMA_MIGRATIONS, ...opts });
}

export {
  execSchemaSql,
  ensureSchemaColumn,
  ensureSchemaVersionTable,
  getAppliedSchemaVersions,
  getSchemaVersion,
  runSchemaMigrations,
  splitSchemaParts,
  splitSqlStatements,
  SCHEMA_MIGRATIONS_TABLE
} from './runner.js';
export { ensureGuideContributorsPk } from './guideContributors.js';
export { CORE_SCHEMA_SQL, CORE_COLUMN_MIGRATIONS } from './core.js';
