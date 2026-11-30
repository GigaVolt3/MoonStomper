-- PRJ-32 post-cleanup verification. Run on the same DB after cleanup.sql.

-- 1. Retired tables are gone (expect 0 rows).
SELECT name FROM sqlite_master
WHERE type = 'table'
  AND name IN ('sync_tombstones', 'wiki_translation_cache', 'beta_chat_messages');

-- 2. No expired one-time login codes left (expect 0).
SELECT COUNT(*) AS expired_codes
FROM app_link_codes
WHERE created_at < (CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 60000);

-- 3. tournament_round_claims is still present for PRJ-31 (expect 1).
SELECT COUNT(*) AS tournament_round_claims_exists
FROM sqlite_master
WHERE type = 'table' AND name = 'tournament_round_claims';

-- 4. The event-series index is unique (the `sql` must start with CREATE UNIQUE INDEX).
SELECT name, sql FROM sqlite_master
WHERE type = 'index' AND name = 'idx_events_series_start';

-- 5. The duplicate tournament index is gone only if the code declaration was removed.
SELECT name FROM sqlite_master
WHERE type = 'index' AND tbl_name = 'tournament_matches';

-- 6. Integrity.
PRAGMA integrity_check;   -- expect: ok
PRAGMA foreign_key_check; -- expect: no rows
