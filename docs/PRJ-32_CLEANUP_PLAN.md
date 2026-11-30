# PRJ-32 — Safe legacy-schema cleanup & retention plan

_touched: 2026-12-01T01:44:01+05:30_

Card: **PRJ-32** · Priority 3 · Assignee: Data engineer (`data-engineer-mx3nwst5`)
Base: `main` @ `3442039f` (v1.0.24) — the production schema, per the 2026-12-01 base change.
Read-only planning + a cleanup test on a throwaway copy. **Proposal only: no production writes, no migration run.**

## 1. Summary and two corrections

The safe cleanup is smaller than the card assumed. Two premises changed after checking production:

1. **`user_notifications` already has working retention.** `notificationEngine.js` prunes hourly to **14 days / 100 rows per user** (`NOTIF_MAX_AGE_DAYS` default 14, `NOTIF_KEEP_PER_USER` default 100, lines 1180-1207). The production GitHub snapshot (11,401 rows) has **max 100 rows/user and 0 rows older than 14 days**. The local `memory.db` snapshot's 19,069 rows / 186 per user is a **pre-prune** state (all rows are 7-14 days old and the local app was offline), not evidence of a missing policy. Do not add a new retention policy.
2. **The 3,249 “orphaned” notifications in the local snapshot are not a cleanup target.** In production, 2,001 rows belong to users absent from `discord_users`, but **0 of them are older than 14 days**; they age out under the existing policy. Deleting them early would remove notifications for users who may simply not have logged in recently.

The durable cleanup is therefore: **retire three dead tables**, **remove one duplicate index after its code declaration is removed**, **fix two code drift items**, and **leave the rest documented**. This is low risk and does not touch user data except expired one-time login codes.

## 2. Production evidence (read-only)

Aggregates from the last GitHub DB export (`user_notifications.json`, `discord_users.json`, `sync_tombstones.json`, taken 2026-11-30T17:20Z; no row content printed):

| Table / item | Production value | Verdict |
|---|---|---|
| `user_notifications` rows | 11,401 | retention active |
| max rows per user | 100 | `NOTIF_KEEP_PER_USER=100` enforced |
| older than 14 days | 0 | `NOTIF_MAX_AGE_DAYS=14` enforced |
| read / unread | 67 / 11,334 | normal |
| users with >100 rows | 0 | no cleanup needed |
| orphan rows (no `discord_users`) | 2,001 | all <14 days; will age out |
| `sync_tombstones` rows | 234 | oldest 2026-06-16, newest 2026-09-09; **all >30 days** |
| `wiki_translation_cache` rows | 107 (30,539-byte JSON) | no current code reference |
| `beta_chat_messages` rows | 0 (4-byte `[]` JSON) | superseded by the beta-chat sidecar |
| `tournament_round_claims` rows | 0 | **keep** — PRJ-31 is adding its CREATE |
| `app_link_codes` rows | 1, created 2026-11-25 | PRJ-19 transient-table fix |
| `version` columns | 14 tables, populated | harmless fossils; leave |
| `events.bracket_seed` | 1 of 13 rows non-null | harmless; leave |

## 3. Test on a throwaway copy

Copied the local `memory.db` (69 tables, 20,378 rows, v1.0.24 snapshot) with `VACUUM INTO`, then applied the proposed DB-only cleanup in one transaction:

- drop `wiki_translation_cache`, `beta_chat_messages`, `sync_tombstones`
- delete expired `app_link_codes` (`created_at < now - 60s`)
- drop the duplicate `idx_tournament_matches_event` and rebuild `idx_events_series_start` UNIQUE (preflight duplicate series slots: **0**)

Result:

| Metric | Before | After |
|---|---:|---:|
| Tables | 69 | **66** |
| Rows | 20,378 | **20,023** (−355) |
| App-declared indexes | 41 | **40** (47 including 6 SQLite unique autoindexes) |
| `PRAGMA integrity_check` | ok | **ok** |
| `PRAGMA foreign_key_check` | 0 | **0** |
| `idx_events_series_start` | unique | **unique** |
| `tournament_round_claims` | present | **present (kept)** |
| `app_link_codes` | 2 expired | **0** |
| File size | 23,842,816 B | 23,842,816 B |
| `VACUUM` result | — | 23,756,800 B (−86 KB only) |

The 355 rows removed are: 246 `sync_tombstones`, 107 `wiki_translation_cache`, 2 expired `app_link_codes`; `beta_chat_messages` was already empty. `VACUUM` is not worth a production rewrite for 86 KB — skip it.

**Important:** dropping `idx_tournament_matches_event` alone is **not durable** — `memoryDb.js` declares it again at startup. The DB drop must ship with the code declaration removal, or the index returns on the next restart.

## 4. What to do, in phases

### Phase 0 — preflight and backup (read-only)

1. Confirm the dead tables and their row counts on the production DB:
   ```sql
   SELECT 'sync_tombstones' AS t, COUNT(*) FROM sync_tombstones
   UNION ALL SELECT 'wiki_translation_cache', COUNT(*) FROM wiki_translation_cache
   UNION ALL SELECT 'beta_chat_messages', COUNT(*) FROM beta_chat_messages;
   ```
2. Confirm no duplicate event-series slots (must be 0):
   ```sql
   SELECT COUNT(*) FROM (
     SELECT series_id, start_time FROM events
     WHERE series_id IS NOT NULL
     GROUP BY series_id, start_time HAVING COUNT(*) > 1
   );
   ```
3. Confirm the current index state:
   ```sql
   SELECT name, sql FROM sqlite_master
   WHERE type='index' AND tbl_name IN ('events','tournament_matches');
   ```
4. Take a backup: run a full GitHub-DB export (after the PRJ-19 fix) and keep a raw `memory.db` snapshot from a maintenance window. A raw copy while the app is writing can be inconsistent; stop the app or use `VACUUM INTO` from a read-only connection.
5. Confirm PRJ-19 is fixed (or apply its stopgap), otherwise the post-cleanup full export can still fail on `app_link_codes`.

### Phase 1 — DB cleanup (requires human sign-off)

Run `scripts/prj32-cleanup.sql` on the production `memory.db` (and `memory.web.db` if it exists and has the same tables) inside a maintenance window. It is one `BEGIN IMMEDIATE … COMMIT` transaction:

- `DROP TABLE IF EXISTS wiki_translation_cache;`
- `DROP TABLE IF EXISTS beta_chat_messages;`
- `DROP TABLE IF EXISTS sync_tombstones;`
- `DELETE FROM app_link_codes WHERE created_at < (strftime('%s','now') * 1000 - 60000);`

Do **not** empty `sync_tombstones`/`wiki_translation_cache` without dropping them: a local 0-row table against a non-empty remote JSON is exactly the PRJ-19 export-guard `emptied` condition. Drop the table and delete the remote file together.

### Phase 2 — remote backup cleanup (same sign-off)

After the local drop, run a full export so `schema.sql` is rewritten without the retired tables, then delete their remote JSON files so a restore cannot resurrect them. The commands are in §6 (requires `GITHUB_DB_TOKEN`; human sign-off).

| Remote file | Size | Blob SHA |
|---|---:|---|
| `tables/wiki_translation_cache.json` | 30,539 B | `6416aaffbbea4736f0f5e2e4e79958047972b223` |
| `tables/sync_tombstones.json` | 25,296 B | `0a977bb6615f1d96a109d40949ba9db3b0a4d284` |
| `tables/beta_chat_messages.json` | 4 B | `c44dc44f37c7b9b807ef282b291b36cda0f0bbeb` |

Do **not** delete `tables/tournament_round_claims.json` (empty, but PRJ-31 needs the table).

### Phase 3 — code follow-ups (next release)

These are code changes; none are live-data migrations:

1. **Remove the duplicate index declaration** in `memoryDb.js` (v1.0.24 line 1911): delete `CREATE INDEX IF NOT EXISTS idx_tournament_matches_event …`. Keep `idx_tournament_matches_event_num` (line 1864). Then the Phase 1 `DROP INDEX` is durable.
2. **Remove the non-unique `idx_events_series_start` declaration** (v1.0.24 line 1895); keep the UNIQUE declaration at line 1859. On any DB where the index is currently non-unique, preflight duplicates and rebuild:
   ```sql
   BEGIN IMMEDIATE;
   DROP INDEX IF EXISTS idx_events_series_start;
   CREATE UNIQUE INDEX idx_events_series_start ON events(series_id, start_time);
   COMMIT;
   ```
3. **Fix the pending-edit counter** at `dashboard/server.js:5315`: change `['pending']` to `['PENDING']`; the writers store `'PENDING'`/`'APPROVED'`/`'REJECTED'`.
4. **Align `guideSchemas.js`**: its `guide_pages` copy lacks `is_pinned` (core `memoryDb.js:1569` has it) and its `wiki_media` copy lacks `storage, data, width, height, duration_ms` (core `memoryDb.js:1679` has them). Minimal: add the missing columns to the guideSchemas copies. Better: delete the duplicate CREATEs for tables core owns and let the core schema be the only owner. Core runs first (`initializeMemorySchemas()` calls `initializeGuideSchemas()` at the end), so this is latent, not currently broken.
5. **PRJ-19/PRJ-36**: `app_link_codes` is now in `EXCLUDED_TABLES` on the PRJ-36 branch; delete its remote JSON after sign-off. A periodic expired-code cleanup in maintenance is optional.

### Phase 4 — do not do (or defer)

- **Do not drop the 14 `version` columns or `events.bracket_seed` now.** SQLite requires a table rebuild for each drop, and they are harmless populated fossils. Revisit only with a full backup, per-table row counts and a dedicated migration window.
- **Do not add a new notification retention policy.** The existing 14-day/100-per-user policy is working in production. Optionally add `idx_user_notifications_created` if the age prune ever shows up in slow-query telemetry; 11,401 rows do not justify it today.
- **Do not delete the 2,001 orphan notifications early.** They are under 14 days old and will age out; early deletion removes notifications for users who may return.
- **Do not VACUUM** after this cleanup: 21 free pages / 86 KB is not worth a full production rewrite.

## 5. Exact DB scripts

`scripts/prj32-cleanup.sql` (phase 1):

```sql
-- PRJ-32 Phase 1: retire dead tables + expire one-time login codes.
-- Run on a backup-tested copy first. Requires human sign-off.
-- Do NOT run the optional index drop until memoryDb.js no longer declares it.

SELECT COUNT(*) AS duplicate_series_slots
FROM (SELECT series_id, start_time FROM events
      WHERE series_id IS NOT NULL
      GROUP BY series_id, start_time HAVING COUNT(*) > 1);

BEGIN IMMEDIATE;
DROP TABLE IF EXISTS wiki_translation_cache;
DROP TABLE IF EXISTS beta_chat_messages;
DROP TABLE IF EXISTS sync_tombstones;
DELETE FROM app_link_codes
 WHERE created_at < (CAST(strftime('%s','now') AS INTEGER) * 1000 - 60000);
COMMIT;

-- Optional, after the code declaration is removed:
-- DROP INDEX IF EXISTS idx_tournament_matches_event;
```

`scripts/prj32-verify.sql`: 

```sql
SELECT name FROM sqlite_master
WHERE type='table' AND name IN ('sync_tombstones','wiki_translation_cache','beta_chat_messages');
-- expect 0 rows

SELECT COUNT(*) AS expired_codes FROM app_link_codes
WHERE created_at < (CAST(strftime('%s','now') AS INTEGER) * 1000 - 60000);
-- expect 0

SELECT COUNT(*) AS tournament_round_claims_exists FROM sqlite_master
WHERE type='table' AND name='tournament_round_claims';
-- expect 1 (kept for PRJ-31)

SELECT name, sql FROM sqlite_master
WHERE type='index' AND name='idx_events_series_start';
-- expect a UNIQUE index

PRAGMA integrity_check;   -- expect ok
PRAGMA foreign_key_check; -- expect 0 rows
```

## 6. Remote cleanup commands

Delete the three retired table JSONs with the GitHub Contents API. This needs `GITHUB_DB_TOKEN` in the environment and must be run only after human sign-off. Do not delete `tables/tournament_round_claims.json`.

```bash
: "${GITHUB_DB_TOKEN:?set GITHUB_DB_TOKEN first}"
REPO=sujoykar0308-sys/MoonStomper-Database
BRANCH=main
for FILE in \
  tables/wiki_translation_cache.json \
  tables/beta_chat_messages.json \
  tables/sync_tombstones.json
do
  SHA=$(curl -fsS -H "Authorization: Bearer ${GITHUB_DB_TOKEN}" \
    "https://api.github.com/repos/${REPO}/contents/${FILE}?ref=${BRANCH}" | jq -r .sha)
  curl -fsS -X DELETE \
    -H "Authorization: Bearer ${GITHUB_DB_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/${REPO}/contents/${FILE}" \
    -d "{\"message\":\"chore(db): retire dead table ${FILE} (PRJ-32)\",\"sha\":\"${SHA}\",\"branch\":\"${BRANCH}\"}"
  echo "deleted ${FILE}"
done
```

After deleting the JSONs, run one full export (owner `!db-sync` or the 4-hour scheduler). The next `schema.sql` is generated from the local `sqlite_master`, so it will no longer contain the retired tables. Verify:

```bash
curl -fsS https://moonstomper.onrender.com/health \
  | jq '.githubDb | {lastSyncStatus,lastSyncError,tablesCount,staleSecs}'
# expect: success / null / tablesCount reduced by 3 / small staleSecs
```

## 7. Rollback

- DB: restore the pre-cleanup `memory.db` backup. The dropped objects are dead cache/tombstones; no user-facing data is lost.
- Remote: re-add the deleted JSONs from the backup or a previous commit if a restore needs them.
- Index: re-run the old code or the `CREATE INDEX` statement to recreate the duplicate; no data impact.
- Notification retention: unchanged, so nothing to roll back.

## 8. Sign-off checklist

- [ ] PRJ-19 fix (or stopgap) is live so the post-cleanup export can complete.
- [ ] Backup taken and restore tested on a copy.
- [ ] Duplicate series-slot preflight returns 0.
- [ ] `cleanup.sql` run on a copy with `integrity_check=ok`, `foreign_key_check=0`.
- [ ] Maintenance window agreed; app stopped or read-only.
- [ ] Remote JSON deletion approved; `tournament_round_claims.json` preserved.
- [ ] Phase 3 code follow-ups carded (duplicate index declaration, series index declaration, pending case, guideSchemas alignment, PRJ-19 exclusion).
