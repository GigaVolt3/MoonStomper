# MEMORY_FORENSICS — MoonStomper 512MB OOM investigation

> Phase 2 (footprint reduction) findings are appended at the end
> (§13). Phase-1 analysis above it remains valid background.
> Measured baseline: `docs/MEMORY_BASELINE.md`.

## 1. Memory budget (512MB hard ceiling)

```
512 MB container
├── Node/V8 baseline ............ ~70-110 MB RSS at boot (measured 68MB test, 108MB prod)
├── Discord.js client ........... ~40-80 MB (caches bounded: Msgs 50, Users 200, GuildMembers 200)
├── Dashboard (express/ws) ....... ~15-30 MB + per-request bodies (2MB global, 15MB chat/upload)
├── SQLite/libsql (native) ...... ~10-30 MB + WAL pages; statements prepared once per table
├── Realtime (WS/SSE/broadcast) .. ~5-15 MB when bounded (200-frame queue, pooled sends)
├── Caches (LRU, all bounded) .... ~10-25 MB total (see § Cache audit)
├── Native/external (sharp/tesseract/voice/libsql) ~20-60 MB transient each
├── Temporary operation memory ... MUST be <150 MB for any single op (admission control)
├── Filesystem/git buffers ....... 1MB chunks only (hash/compare/stream paths)
└── Safety reserve .............. 40 MB (OOM guard exits 40MB short of ceiling)
```

Steady-state target: **<300MB RSS**. See `docs/MEMORY_BUDGET.md` for GREEN→CRITICAL envelope.

## 2. Root cause: the ~400MB startup spike

Production timeline (from prompt logs):

```
boot: RSS 108 / heap 27 / ext 5 / buffers 1
github restore user_notifications 42.9MB JSON → RSS 508, heap 71, ext 47
after-initMemoryDb → RSS 513
after-dashboard-bind → RSS 524
```

Heap only 74–78MB while RSS 513–524MB → **NOT a V8 heap leak**. It is a
temporary-peak + external/native + duplication event:

| Stage (42.9MB file) | Representation | Est. cost | Source |
|---|---|---|---|
| A file on disk | 42.9MB | 1x | — |
| B Buffer (readFileSync, no encoding) | +42.9MB native (outside heap) | 1x RSS | Node Buffer docs |
| C UTF-8 string | +43–86MB heap (1B ASCII / 2B non-Latin1) | 1–2x | V8 string docs |
| B+C coexist | 86–129MB | 2–3x | measured |
| D JSON.parse object graph | +172–257MB final, 215–300MB transient | 4–8x | 3–8x rule: 50MB→350MB heap measured; 31MB→1.05GB transient |
| E transformed copy + F SQLite insert | +100MB transient | 7–12x total | Meilisearch/jsonic guidance |
| G cached representation | retained if cached unbounded | — | — |

Old restore path did exactly the worst case: `readFileSync(utf8)` (B+C fused,
~86MB) → `JSON.parse` (D, +~250MB) → whole-array `transaction(insert)` (E/F)
→ next table while GC had not run. One whale table ≈ 300–400MB transient RSS.
`heapUsed` stayed ~78MB because much lived in external/native (libsql
statements — previously one `prepare()` per row × 35k rows — plus string
storage) and retained `heapTotal` pages.

Contributors found in code:
- `restoreFromGithubStructured`: whole-file `readFileSync` + `JSON.parse` per table (FIXED → streaming).
- `applyIncrementalGitDiff`: same whole-file pattern (FIXED → streaming).
- `processTableDiffSmart`: same (FIXED → streaming).
- Per-row `prepare()` churn (already fixed before this phase; kept).
- Dual full-file compare `readFileSync(a)!==readFileSync(b)` (already fixed → `filesEqualStreaming`).
- REST fallback holding all tables' JSON + tree body (already batched; kept, + `GHDB_REST_MAX_MB` whale skip).
- Unbounded `Promise.all(map)` fan-outs: cluster telemetry, instance probe, message history, buttons user-fetch (FIXED → `pooledMap` 3–5).
- Express JSON limits already capped (2MB global, 15MB chat/upload) — kept.

## 3. RSS vs heap vs external (how to read the numbers)

- `rss` = everything resident (heap + native + code + stack). The ONLY number the OOM killer cares about.
- `heapUsed/heapTotal` = V8 only. `heapTotal` retains freed pages → RSS stays high while `heapUsed` looks healthy.
- `external` = C++ backing stores (Buffers, libsql, sharp). `arrayBuffers` ⊂ external.
- Fragmentation (glibc malloc) can hold RSS high after heap drops — normal, not a leak.
- Verdict rule: heap flat + rss/ext up = native/buffer peak; both up = JS retention; slope over time + no recovery after GC = leak.

## 4. Startup memory timeline (after fix)

```
boot:start (~108MB prod) → restore (streaming, +~30-60MB transient, not +400MB)
→ schema → dashboard bind → Discord login (caches bounded) → deferred guild sync
→ knowledge auto-index deferred 30s and skipped under pressure
→ background schedulers only after activation
```

DB restore is now `exclusive`: `canAfford('exclusive')` refuses under RED/CRITICAL,
`beginExclusive/endExclusive` blocks knowledge/OCR/media/priority-flush overlap
(`already_syncing` guards kept on all three sync paths).

## 5. GitHub restore analysis

- Format stays `tables/<name>.json` (top-level array of row objects) — no migration, no new dep.
- Restore: sequential tables (`MAX_CONCURRENT_TABLES=1`), per-table `streamRestoreTableFile`
  (1MB `readSync` chunks, string/escape-aware `{...}` scanner, batched transactions
  `GHDB_BATCH_RECORDS=500` / `GHDB_BATCH_KB=2048`), per-table `MEMORY_OPERATION` log line.
- Conflicted files (git markers) detected by chunked `fileHasConflictMarkers` → existing
  union-recovery path (rare, bounded).
- REST-fallback restore spills to temp file then streams (never holds response + string + rows).
- Export path already streams (`streamTableToJson` via `iterate()`); unchanged.

## 6. 42.9MB amplification (measured + literature)

- Literature: 4–8x transient (50MB→350MB heap; 500MB→2.1GB). Streaming alternative O(1) (~10–20MB).
- Local: 5MB synthetic table via `streamRestoreTableFile` → +33MB RSS transient (stress run
  39→80MB incl. DB + parser), vs old-path estimate ~35–60MB for the same file. Scales
  linearly, never file×cores.
- `scripts/measure-json-amplification.mjs` stages A..G for any table file; run with
  `node --expose-gc` for post-GC (G) numbers.

## 7–11. Subsystem notes

- **Database**: libsql embedded replica; `prepare().iterate()` for reads; batched writes; `busy_timeout 5000`; WAL conflict recovery (no blind restart).
- **Discord**: `cacheWithLimits` (Msg 50, Presence 0, Threads 20, GuildMembers 200, Users 200); deferred member sync (200 limit, not full fetch); heartbeat skips under pressure.
- **WS/SSE**: telemetry broadcast 3s; no unbounded arrays (pooled sends); backpressure via bounded queues (`resourceManager` queue delay scaling).
- **Caches**: all `lru-cache` with max+ttl (turso 500/5m, discordAuth 500, metadata 2, guild 100, msg pipelines 200–1000, translate 4000/60m, modelPipeline 500/10m, webSearch bounded). Trimmers registered → cleared on RED/CRITICAL.
- **Modules**: heavy natives lazy: sharp (dynamic import in mediaMetadata, cache off + concurrency 1 on ≤512MB), tesseract (serialized `ocrChain`, never concurrent), voice bridge, knowledge engine (on-demand + 30s deferred, skipped under pressure).

## 12. Research grounding (5 agents, URLs in report)

A: Node RSS/heap/external/ArrayBuffer/native, cgroup-aware heap, `process.memoryUsage/v8.getHeapStatistics/process.report`, snapshot-needs-2x-heap warning, safe flags for 512MB.
B: JSON 4–8x amplification, Buffer+string duplication, stream-json/NDJSON O(1), batched bulkWrite.
C: NodeSource heap-vs-native split; check rss/heapUsed/external/handles/requests/GC; listener/timer/socket/cache patterns; 3-snapshot diff method.
D: cursor reads, `pipeline()` backpressure, async generators, p-limit/p-queue, chunked+tempfiles, incremental git (`--depth`, partial clone, sparse).
E: `worker_threads` share RSS (not an OOM fix); `child_process` separate heap but same cgroup sum; true isolation = separate Render service + queue.

---

## 13. Phase 2 — where the 249MB actually went (answering §3)

**Verdict: allocator fragmentation from the restore scanner, not retained
objects.** Evidence gathered by 7 read-only investigator agents + local
measurement (`docs/MEMORY_BASELINE.md`):

1. **SQLite: file-backed, lean.** `memory.db` 39.3MB / 10,065 pages / freelist
   5, WAL, 62 tables. Open + count-all-tables moves RSS 35→44MB. Page cache
   was default 2MB; now explicitly capped at 8MB (`cache_size=-8000`) with
   `temp_store=FILE`, `mmap_size=0`, `wal_checkpoint(TRUNCATE)` post-restore.
   SQLite was never the 250MB.
2. **No giant hot object sets.** `user_notifications` reads are latest
   20–100 + `COUNT(*)` by user everywhere (routes/notifications.js:143–172,
   notificationEngine getUnread). No `Map<userId, Notification[]>` exists.
   All LRU caches bounded (turso 500/5m … translate 4000/60m); Discord caches
   bounded (Msgs 50, Users/GuildMembers 200); WS/SSE bounded (1MB/client,
   heartbeat reap, SSE error cleanup).
3. **The scanner was the retainer.** The phase-1 char scanner did
   `st.cur += ch` per character — ~45M single-char appends for the whale file
   (quadratic copy + malloc arena retention). V8 GC recovered the heap
   (22–33MB) but glibc arenas kept the RSS (~400MB). Classic fragmentation
   signature: heap flat, RSS elevated, full recovery only after close.
4. **Fix: line-based fast path.** Exporter writes one row per line, so restore
   splits 1MB chunks on `\n` and parses per line (V8-optimized split, O(rows)
   allocations). Compact single-line arrays (legacy snapshots/tests) fall back
   to a line-scoped brace scan; multi-line rows to 32MB-capped accumulation.
   Measured: 45MB/46,860 rows → +58–72MB (was +249MB), 700ms, full recovery
   after close+GC (94MB, heap 6MB, ext 3MB).
5. **Boot imports were the second 100MB.** discord.js +48MB, 20 commands +56MB,
   ocrService +19MB, mediaHandlers +17MB — all paid before the dashboard even
   bound. index.js now lazy-loads them into their phases; early boot is
   telemetry → restore → dashboard bind → health.
6. **Retention that never converged.** `pruneNotifications` (30d/500-per-user,
   hourly) deleted locally but never marked the table dirty, so GitHub pulls
   resurrected pruned rows. Now dirty-marked + env-tunable
   (`NOTIF_MAX_AGE_DAYS`, `NOTIF_KEEP_PER_USER`, `NOTIF_RETENTION_OFF=1`).

Retained-memory ranking (measured): restore fragmentation (~180MB saved) >
eager boot imports (~100MB deferred) > SQLite caps (~10MB bounded) >
scheduler/WS/cache hardening (correctness, small bytes).
