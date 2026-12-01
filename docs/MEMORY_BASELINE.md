# MEMORY_BASELINE — measured memory facts (2026-10-02, phase 2)

All numbers measured locally unless marked `prod-log`. Tooling:
`scripts/memory-forensics.mjs`, `scripts/validate-production-restore.mjs`
(45MB user_notifications-shaped, 46,860 rows), `scripts/memory-soak.mjs`,
`scripts/module-memory-profile.mjs` (+ manual `node -e` probes).

## 1. Before (prod logs, char-scanner streaming restore)

```
boot:start            RSS 107MB
github:restore:start  RSS 107MB
user_notifications 45,005,310B / 43,692 rows / 88 batches: 141MB → 390MB (+249MB)
github:restore:end     RSS 400MB
after-initMemoryDb    RSS 402MB
after-dashboard-bind  RSS 404MB
after-discord-login   RSS 409MB
startup complete      RSS 411MB, heap 22–33MB
```

Heap 22–33MB while RSS 411MB → retained memory is native/malloc, not V8.

## 2. After (line-based streaming restore, same shape, local)

```
baseline              RSS 37MB
after-generate 45MB   RSS 51MB
after-db-open         RSS 54–55MB
after-restore         RSS 115–127MB (delta +58–72MB vs +249MB before ≈ 3.5x less)
after-checkpoint      RSS unchanged (WAL frames already bounded)
after-close+GC        RSS 93–94MB, heap 6MB, ext 3MB (full recovery, no leak)
restore duration      ~700–775ms for 46,860 rows (94 batches @500)
db file               48.7MB for 45MB JSON
```

## 3. Batch-size benchmark (45MB file, keep 500 default)

| records/batch | batches | peak RSS | delta | duration |
|---|---:|---:|---:|---:|
| 250 | 188 | 120MB | +63MB | 775ms |
| 500 | 94 | 127MB | +69MB | 712ms |
| 1000 | 47 | 115MB | +58MB | 701ms |

Flat: cost is dominated by fixed connection/index/WAL overhead, not batch.
500 kept (byte-cap 2MB does the real bounding for wide rows like wiki_media).

## 4. Soak (2-min smoke; run 30+ min in staging)

```
start 53MB → iters 70/74/69/69MB → peak 74MB, slope(2nd half) −4.92MB/min
```

Negative slope = recovery, not a leak. Full protocol in `scripts/memory-soak.mjs`.

## 5. Module import costs (fresh process each)

| module | delta |
|---|---:|
| discord.js | +48MB |
| 20 command modules (pull AI/voice/media chains) | +56MB (32→88MB) |
| ocrService (tesseract + sharp) | +19MB |
| mediaHandlers (modelRouter + memoryDb) | +17MB |
| githubDbSync (simple-git) | +11MB |

→ index.js now lazy-loads discord.js + commands + voice/silence + presence +
register-commands + eventSync + db.js into their phases. Early boot
(telemetry → restore → dashboard bind → health) no longer pays ~100MB+ of
Discord/AI/voice imports.

## 6. SQLite (local src/database/memory.db)

```
file 39.3MB, 10,065 pages × 4KB, freelist 5 pages (no bloat)
journal_mode=wal, 62 tables; user_notifications 38,388 rows (largest by far)
open + count-all-tables: RSS 35MB → 44MB (SQLite itself is lean)
PRAGMAs now enforced at open: WAL + NORMAL + cache −8000 (8MB) +
temp_store FILE + mmap 0; wal_checkpoint(TRUNCATE) after every restore
```

## 7. Table inventory (rows = local DB; usage = code audit)

HOT (request path, targeted SQL, small results — disk-backed, no hot objects):

| table | rows | reads | writes | startup? |
|---|---|---|---|---|
| profiles | 103 | per-user lookups | on sync | schema only |
| guild_config / approvals | small | per-guild | on join | schema only |
| user_push_tokens | small | token holders | register/unregister | schema only |
| user_notification_settings | small | per-user | settings change | schema only |
| sync metadata / tombstones | 234 | sync protocol | sync | schema only |
| leadership / fencing state | tiny | every cycle | election | schema only |

WARM (frequent but paged/disk-backed):

| table | rows | access pattern |
|---|---|---|
| user_notifications | 38,388 | latest 20–100 + COUNT(*) by user; never full-table (verified: routes/notifications.js:143–172, engine getUnread LIMIT) |
| discord_users | 108 | per-user lookups |
| guide_pages | 18 | single-row by id/slug; full scan only in reindex (pressure-gated) |
| wiki_media | small count, wide rows | paged 20, bytes excluded from listings, streamed file endpoint |
| beta_discord_messages | grows | single-row by ids; retention: none yet (see risks) |
| events / participants | small | full small tables only (dozens of rows) |

COLD (historical, disk-only, pruned):

| table | policy |
|---|---|
| chat_history | 14-day + 30/channel caps (existing, maintenance.js + memoryDb.js) |
| image_descriptions | 30-day prune (existing) |
| user_notifications | 30d / 500-per-user hourly prune (existing, now env-tunable + dirty-marked so GitHub converges) |
| audit / event_role_audit | retained on disk, paged admin reads |

No table is materialized as JS hot objects anywhere (audit: notificationEngine,
routes, knowledgeEngine all use LIMIT/COUNT/single-row).

## 8. Retention knobs (all env, documented, safe defaults)

```
NOTIF_MAX_AGE_DAYS=30  NOTIF_KEEP_PER_USER=500  NOTIF_RETENTION_OFF=1
BETA_MSG_RETENTION_HOURS=4  BETA_RETENTION_OFF=1
GHDB_MAX_TABLE_MB=100  GHDB_BATCH_RECORDS=500   GHDB_BATCH_KB=2048
IMAGE_TASK_TIMEOUT_MS=30000
```

## 9. Memory budget by subsystem (targets, 512MB ceiling)

```
Node runtime + lazy modules   <= 120MB   (was ~200MB eager at boot)
SQLite (file + 8MB cache)     <=  60MB
Discord.js (bounded caches)   <=  80MB
HTTP/dashboard                <=  30MB
WS/SSE (bounded, owner+beta)  <=  15MB
Application caches (all LRU)  <=  25MB
AI/background transient       <=  80MB   (serialized, one at a time)
Temporary operations          <= 100MB   (single exclusive op max)
Safety reserve                >=  40MB   (OOM guard)
Steady target                 150–250MB; heavy <300MB; emergency-only 512MB
```
