# PRJ-36 — stop exporting `app_link_codes` rows (main branch)

_touched: 2026-12-01T01:50:00+05:30_

Card: **PRJ-36** · Assignee: Data engineer (`data-engineer-mx3nwst5`)
Base: `main` @ `3442039f` (production schema) · Branch: `agent/data-engineer-mx3nwst5-main`
No push, no remote DB write, no package mutation.

## 1. Change

`src/database/githubDbSync.js:582` — add `app_link_codes` to the export exclusion set:

```js
// sqlite_* are engine tables. app_link_codes holds 60-second one-time login
// handoff codes: exporting its rows leaks live credentials and its normal
// empty state trips the PRJ-15 export guard (PRJ-36). Its DDL stays in
// schema.sql because that export is built from sqlite_master separately.
const EXCLUDED_TABLES = new Set(['sqlite_sequence', 'sqlite_stat1', 'app_link_codes']);
```

How this works:

- `saveAllGithubTables()` builds its table list with `filter(name => !EXCLUDED_TABLES.has(name))` in both the Git path (line 1670) and the REST fallback (line 1795), so `tables/app_link_codes.json` is never streamed or staged.
- `schema.sql` is built separately from `sqlite_master` (line 1664), so `CREATE TABLE app_link_codes` remains in the schema backup.
- `shouldReconcileTable()` also consults `EXCLUDED_TABLES`; `app_link_codes` was already in `RECONCILE_SKIP_TABLES`, so restore reconciliation is unchanged.
- `tablesCount` in the export result drops by one (68 → 67 on production). The dashboard and Discord status render the value dynamically (`status.githubDb.tablesCount`), so there is no hard-coded table-count test to update; the new regression test pins the new value.

## 2. Regression test

Added to `src/database/prj15.dataSafety.test.js`:

> **PRJ-36 — app_link_codes is schema-only in the GitHub export**

The test creates a 2-table in-memory DB (`app_link_codes` empty, `profiles` with one row), writes a non-empty `tables/app_link_codes.json` to the test store, and calls `saveAllGithubTables(db)`. It asserts:

- `res.success === true` and `res.guardedTables` is undefined (the old behavior returned `success:false` with `app_link_codes:emptied`);
- `tablesCount === 1` and `rowsCount === 1` (only `profiles`);
- `tables/app_link_codes.json` is **not** staged and its remote content is byte-for-byte unchanged;
- `schema.sql` still contains `CREATE TABLE app_link_codes`.

**Proof the test pins the bug:** with `app_link_codes` removed from `EXCLUDED_TABLES`, the test fails with exactly:

```
[GithubDbSync] EXPORT SKIPPED (emptied): app_link_codes: local table is empty but the remote copy has rows
[GithubDbSync] Structured sync INCOMPLETE: 1 table(s) refused by the export guard (app_link_codes:emptied)
```

With the change restored, the targeted suite passes: **44 tests across 7 files** (`prj15.dataSafety`, `githubDbSync`, `githubDbSync.memory`, `githubDbSync.isolation`, `githubDbSync.stream`, `githubDbSync.conflict`, `githubDbSync.diff`).

## 3. Production cleanup command (do not run without human sign-off)

This is a **production write** to the backup repo and is intentionally not executed here. Current remote file: `tables/app_link_codes.json`, 318 bytes, 1 row (created 2026-11-25), blob SHA `810713996c9cf15449884368df6d47882ffedab5`.

```bash
# Run only after human sign-off. Never echo the token.
: "${GITHUB_DB_TOKEN:?set GITHUB_DB_TOKEN first}"
SHA=$(curl -fsS -H "Authorization: Bearer ${GITHUB_DB_TOKEN}" \
  "https://api.github.com/repos/sujoykar0308-sys/MoonStomper-Database/contents/tables/app_link_codes.json?ref=main" \
  | jq -r .sha)

curl -fsS -X DELETE \
  -H "Authorization: Bearer ${GITHUB_DB_TOKEN}" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sujoykar0308-sys/MoonStomper-Database/contents/tables/app_link_codes.json" \
  -d "{\"message\":\"chore(db): drop transient app_link_codes rows (PRJ-36)\",\"sha\":\"${SHA}\",\"branch\":\"main\"}"
```

After deploying this change and deleting the file, the next full export will not recreate it (the table is excluded) and `schema.sql` will still carry its DDL. Verify:

```bash
curl -fsS https://moonstomper.onrender.com/health \
  | jq '.githubDb | {lastSyncStatus,lastSyncError,tablesCount,staleSecs}'
# expect: success / null / 67 / small staleSecs
```

## 4. Separate findings (reported, not fixed here)

### 4.1 Priority/full-export race

At 2026-11-30T17:20:31Z the full export produced commit `872dbb0` ("structured sync 68 tables (12694 total rows, 3 modified)") and a priority flush produced `250c40f` ("sync 1 table(s) (11401 rows)"). Both have the same parent `fc1e2a7`; `250c40f` is on `main`, while `872dbb0` is not reachable from the branch. The priority force-push superseded the full export's commit. In this instance the three files (`discord_users`, `user_notifications`, `user_presence`) are also in `250c40f`, so no data was lost; the SHA/status is still misleading. Recommend serializing the full export and priority flush (or verifying the remote head after push) as a separate card.

### 4.2 `beta_discord_messages` priority error

`/health` at 2026-11-30T20:19:50Z still reports:

```json
"priorityDirtyTables": ["beta_discord_messages"],
"lastPrioritySyncStatus": "error",
"lastPrioritySyncTime": 1796070053480
```

This is independent of `app_link_codes` (the beta chat lives in its own sidecar DB). Needs a separate diagnosis of the priority flusher / sidecar path.

## 5. Operational note

Per the stop message, `npm ci` was **not** run. The worktree `node_modules` is a junction to `C:\discordbot\node_modules`; no package mutation was performed. Tests ran through the existing local Vitest binary.

## 6. Rollback

Revert the one-line `EXCLUDED_TABLES` change; `app_link_codes` resumes exporting and the PRJ-15 guard will skip it again whenever it is empty. No schema or data migration is involved. The remote file was not deleted, so no remote rollback is required.
