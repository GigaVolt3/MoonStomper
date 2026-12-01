# PRJ-83 — one versioned schema/migration path

Status: implemented on `agent/data-engineer-mx3nwst5-main`. No production DB writes, installs, or pushes.

## Why

Schema DDL was duplicated across `memoryDb.js`, `guideSchemas.js`, `notificationEngine.js`, `personalityEngine.js`, `groqModelCatalog.js`, `dashboard/server.js`, `discordPresence.js`, and `githubMediaStore.js`. Every statement ran inside `try/catch {}`, so a broken statement (for example a `//` SQL comment) silently skipped an index or column. There was no way to tell which schema version a database was on.

## Layout

| File | Responsibility |
|---|---|
| `src/database/schema/core.js` | Core `CORE_SCHEMA_SQL`, `CORE_COLUMN_MIGRATIONS`, audit-table DDL. Single source for the base tables. |
| `src/database/schema/features.js` | Feature DDL/column lists: media chunks, personality, notifications, Groq catalog, presence, app-link codes, media assets, guide/wiki extras, wiki/sticker columns. |
| `src/database/schema/runner.js` | `schema_migrations` table, statement splitting, column checks, ordered migration runner, rollback + loud errors. |
| `src/database/schema/guideContributors.js` | The atomic `guide_contributors` composite-PK rebuild. |
| `src/database/schema/index.js` | Migration registry, `SCHEMA_VERSION`, `applySchemaMigrations()`. |

## Versions

`schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)` records each applied migration.

| Version | Name | Contents |
|---|---|---|
| 1 | `core` | 53-table core schema, core ALTERs, event-role audit table. Tables first, then columns, then indexes. |
| 2 | `guide_wiki` | Seven guide/wiki-only tables plus legacy wiki/guide column backfills. |
| 3 | `guide_contributors_pk` | Existing atomic rebuild to `PRIMARY KEY (user_id, page_id)`; owns its transaction. |
| 4 | `notifications` | Notification tables/indexes and `guild_id`/`channel_id`/`message_id` backfills. |
| 5 | `features` | `app_link_codes`, `media_chunks`, `user_personality`, Groq catalog, `user_presence`, `media_assets` + indexes. |

## Existing databases

- Every migration is idempotent: `CREATE TABLE/INDEX IF NOT EXISTS`, plus `PRAGMA table_info` before each `ALTER`.
- A pre-version database runs all versions once; no table is dropped and no row is rewritten. The local 55-table snapshot adopted to version 5 with `integrity_check=ok`, 0 FK violations, and unchanged row counts.
- Each migration runs in `BEGIN IMMEDIATE`/`COMMIT`; a failing statement rolls the migration back and throws `[SchemaMigration] <version>_<name> failed: ...`, and the version is not recorded. Version 3 uses its own transaction because the rebuild needs one.
- Core indexes run after column backfills, so an old table missing a newer column is upgraded before an index references it.

## Adding a migration

1. Add the new DDL/column list to `core.js` or `features.js` (never to a feature module).
2. Append a new entry to `SCHEMA_MIGRATIONS` in `schema/index.js` with the next version, a name, and `up(handle)`.
3. Use `execSchemaSql` / `ensureSchemaColumn` / `splitSchemaParts`; do not add `try/catch {}` around statements.
4. Add a case to `src/database/schemaMigrations.test.js` if the migration changes data or ordering.

## Duplicate sources removed

- Deleted `src/database/guideSchemas.js` (349 LOC); its unique tables and column backfills moved to `features.js`.
- `notificationEngine.js`, `personalityEngine.js`, `groqModelCatalog.js`, `discordPresence.js`, `githubMediaStore.js`, and `dashboard/server.js` now import the shared constants instead of declaring `CREATE`/`ALTER` text.
- `dashboard/server.js` still self-heals `wiki_media`/`custom_stickers` columns from imported maps; non-duplicate ALTER errors now throw instead of being swallowed.
- Fixed the `// idx_profiles_username_nocase` comment to `--`, so the index is actually created.

## Verification

- `src/database/schemaMigrations.test.js` 6/6: registry sanity, fresh DB, idempotent second run, legacy-DB adoption with data preserved, rollback on injected failure, SQL splitting.
- Focused schema tests: `memoryDb.schema` 1/1, `prj40.migrations` 17/17, `memoryDb.recovery` 6/6.
- Feature tests: `notificationEngine` + suppression, notifications routes, `discordPresence`, `groqModelCatalog`, `playerSearch.query`, `mediaServing`, `server.emoji`, `server.cross-tenant`, `server.jwtSecret`, `rateLimit.key` — all pass.
- `githubDbSync` (6 files) + `eventRolesDb` + `messageCreate.memory` pass.
- Known pre-existing failures on the clean base, unrelated to this change: `server.adversarial` “still serves a legitimate file from the download directory” (`beta/pc/app.manifest` 500) and `database_sync_integration` (local snapshot has 0 events and no `tournament_round_claims`; PRJ-31 owns that table). Both reproduce with these changes stashed.
- ESLint on all new/changed files: 0 errors.
