-- PRJ-32 Phase 1: retire dead tables + expire one-time login codes.
-- Requires human sign-off. Run on a backup-tested copy first.
-- Do NOT run the optional index drop until memoryDb.js no longer declares it.
-- Stop the app (or put it in maintenance mode) before running this on production.

-- Preflight: which target tables exist? (do not query a missing table by name)
SELECT name FROM sqlite_master
WHERE type = 'table'
  AND name IN ('sync_tombstones', 'wiki_translation_cache', 'beta_chat_messages');

-- Preflight: event-series duplicates (must return 0; if not, do not rebuild UNIQUE)
SELECT COUNT(*) AS duplicate_series_slots
FROM (
  SELECT series_id, start_time
  FROM events
  WHERE series_id IS NOT NULL
  GROUP BY series_id, start_time
  HAVING COUNT(*) > 1
);

-- Preflight: current index definitions
SELECT name, sql FROM sqlite_master
WHERE type = 'index' AND tbl_name IN ('events', 'tournament_matches');

BEGIN IMMEDIATE;

-- Dead tables with no current CREATE in the codebase. Drop them; do not merely
-- empty them (an empty local table vs a non-empty remote JSON is PRJ-19's guard).
DROP TABLE IF EXISTS wiki_translation_cache;
DROP TABLE IF EXISTS beta_chat_messages;
DROP TABLE IF EXISTS sync_tombstones;

-- Expired one-time app login codes (60 s TTL). Codes are also deleted on mint.
DELETE FROM app_link_codes
WHERE created_at < (CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 60000);

COMMIT;

-- Optional, only after memoryDb.js no longer declares the duplicate index:
-- DROP INDEX IF EXISTS idx_tournament_matches_event;
-- (Keep idx_tournament_matches_event_num.)

-- Optional, only on a DB where idx_events_series_start is non-unique and the
-- duplicate preflight returned 0:
-- BEGIN IMMEDIATE;
-- DROP INDEX IF EXISTS idx_events_series_start;
-- CREATE UNIQUE INDEX idx_events_series_start ON events(series_id, start_time);
-- COMMIT;

-- Do NOT touch: tournament_round_claims (PRJ-31), the 14 `version` columns,
-- or events.bracket_seed in this phase.
