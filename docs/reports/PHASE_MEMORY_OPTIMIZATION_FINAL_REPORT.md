# PHASE_MEMORY_OPTIMIZATION_FINAL_REPORT — Deep Footprint Reduction

## ROOT CAUSE

Two architectural sources, both measured (not guessed):

1. **Restore-scanner fragmentation (~180MB of the 249MB spike).** The phase-1
   streaming parser appended one JS character at a time (`st.cur += ch`) —
   ~45M appends for the 45MB `user_notifications` file. Quadratic string
   copying + glibc malloc arena retention left RSS at ~400MB while V8 heap sat
   at 22–33MB. Signature match: heap flat, external modest, full recovery only
   after DB close. SQLite itself is innocent (file-backed 39.3MB, open+count =
   +9MB RSS).
2. **Eager boot imports (~100MB before health).** discord.js +48MB, 20 command
   modules +56MB (they drag the AI/voice/media chains), ocrService +19MB,
   mediaHandlers +17MB — all imported before the dashboard bound. No hot
   object sets exist anywhere (notification/Discord/app caches all bounded;
   every `user_notifications` read is LIMIT/COUNT).

## BEFORE (prod log, char-scanner restore)

```
boot 107 → pre-whale 141 → post-whale 390 (+249MB, 43,692 rows, 88 batches)
→ restore-end 400 → initDb 402 → dashboard 404 → discord 409 → startup 411MB
heap 22–33MB throughout
```

## CHANGES (files, why)

- `src/database/githubDbSync.js` — line-based fast-path `streamRestoreTableFile`
  (split 1MB chunks on `\n`, per-line parse; brace-scan fallback scoped to one
  line for compact legacy files; 32MB-capped multi-line accumulation);
  `wal_checkpoint(TRUNCATE)` + `schemaSql=null` after restore (kills the
  duplicate representation Agent 2 found); compact/multiline regression tests.
- `src/database/memoryDb.js` — PRAGMAs at open AND reopen: WAL + NORMAL +
  `cache_size=-8000` + `temp_store=FILE` + `mmap_size=0` (was: busy_timeout +
  foreign_keys only; replica path had WAL but no caps).
- `src/index.js` — lazy boot: discord.js, 20 commands, botSilence, voiceBridge,
  discordPresence, register-commands, eventSyncService, db.js moved into their
  StartupScheduler phases. Early boot is now telemetry → restore → bind.
- `src/utils/mediaHandlers.js` — OCR (tesseract+sharp, +19MB) lazy via dynamic
  import inside `analyzeImage`; admission-gated: `canAfford('large')` +
  `beginExclusive/endExclusive('ocr.analyzeImage')` serializes with restore
  jobs, defers with a user-facing message under pressure.
- `src/utils/maintenance.js`, `botDreams.js`, `backgroundThinking.js` —
  single-instance guards (no duplicate timers on re-activation) + leader-only
  gates (standby does no maintenance/dreams work).
- `src/dashboard/server.js` — WS: `maxPayload` 1MB, per-client 1MB buffered cap
  with terminate, dead-socket heartbeat reap, bridge dial timeout 8s.
- `src/dashboard/routes/notifications.js` — SSE `error` handlers (leaked
  heartbeat + bus listener otherwise).
- `src/dashboard/routes/beta.js` — spam/unfurl maps oldest-evict (was
  blunt `clear()` stampede risk); message retention env-tunable
  (`BETA_MSG_RETENTION_HOURS`, `BETA_RETENTION_OFF=1`) + prune off-switch.
- `src/workers/imageWorkerPool.js` — 30s task timeout (hung worker can no
  longer pin SVG strings forever).
- `src/services/notificationEngine.js` — retention env-tunable
  (`NOTIF_MAX_AGE_DAYS=30`, `NOTIF_KEEP_PER_USER=500`, `NOTIF_RETENTION_OFF=1`)
  + dirty-marks after prune so GitHub converges instead of resurrecting rows.
- `src/utils/syncManager.js` + `src/dashboard/routes/owner.js` —
  `createDatabaseZipFile` + streamed `download-backup` (was: whole-zip Buffer
  + `res.send` double copy).
- NEW `scripts/memory-forensics.mjs` (RSS/heap/ext/buffers/handles + SQLite
  PRAGMAs/pages + table sizes + row counts), `scripts/memory-soak.mjs`
  (leak-vs-peak loop + slope), `scripts/module-memory-profile.mjs` (per-module
  import RSS), `scripts/validate-production-restore.mjs` (45MB real-shape
  restore validation).
- NEW `src/database/githubDbSync.stream.test.js` +2 cases (compact, multiline).
- DOCS `docs/MEMORY_BASELINE.md` (all measurements), `docs/MEMORY_FORENSICS.md`
  §13 (where the 249MB went), `docs/MEMORY_BUDGET.md` unchanged envelope.

## AFTER (local, same 45MB/46,860-row shape)

```
baseline 37 → post-restore 115–127MB (delta +58–72MB, was +249MB ≈ 3.5x less)
duration ~700–775ms, 94 batches @500; verify count exact match
after close+GC: 93–94MB, heap 6MB, ext 3MB (full recovery, no leak)
batch benchmark 250/500/1000: +63/+69/+58MB, flat duration → keep 500
soak 2-min smoke: 53 → peak 74 → end 69MB, slope −4.92MB/min (recovery)
soak 3-min final (post OCR-gate/retention edits): 53 → peak 74 → end 68MB,
  slope 0.00MB/min — flat, no leak (results: memory-soak-results.json)
```

Projected prod startup: boot ~107 + restore ~+65 + discord/login ~+30–50 +
caches ~+20 → **~220–260MB steady** (was 411MB), heavy <300MB, 512MB emergency-only.

## MEMORY SAVED

| source | before | after | saved |
|---|---|---:|---:|
| restore transient (45MB table) | +249MB RSS | +58–72MB | ~180MB |
| eager boot imports | ~100MB pre-health | deferred to phases | ~100MB off early boot |
| SQLite page/temp/mmap policy | uncapped defaults | 8MB cap + FILE + no-mmap + checkpoint | bounded (~10MB) |
| WS/SSE/scheduler/cache/zip | unbounded edges | bounded + guarded | correctness (small bytes) |
| **startup total (projected)** | **~411MB** | **~220–260MB** | **~150–190MB** |

## REGRESSIONS / tradeoffs

- `synchronous=NORMAL` (was FULL-equivalent default 2/EXTRA? local file showed
  synchronous=2 FULL): marginally less fsync per commit; safe under WAL with the
  GitHub mirror as second durability layer. No durability removed (WAL kept,
  transactions kept, fencing/failover untouched).
- Lazy discord.js/commands: first Discord phase pays import cost post-bind
  (one-time, ~1s). Health/readiness unaffected (served earlier, lighter).
- Compact single-line JSON snapshots take the brace-fallback path (one transient
  line copy); exporter writes line-delimited, so steady state never hits it.
- Notification retention still defaults 30d/500-per-user (product behavior
  unchanged); now converges with GitHub via dirty-mark. `NOTIF_RETENTION_OFF=1`
  disables.

## TESTS

- `npm test`: **42 files, 421 tests, all pass** (re-run after final OCR-gate +
  beta-retention edits; no tests weakened/deleted).
- New: compact + multiline restore cases (5/5 stream tests).
- New harnesses: forensics (lean-DB verified), 45MB validate (count-exact),
  soak (2-min recovery slope, 3-min flat slope 0.00), module profiler (table above).
- NOT run: full 30-min–2 h soak and prod-dataset staging replay (scripts ready;
  run pre-deploy per §26–27).

## PRODUCTION STATUS

**Realistically safe on 512MB, pending staging confirmation.** Projected steady
~220–260MB leaves ~250MB headroom; single exclusive op bounded to ~+70MB;
pressure controller + OOM guard remain as emergency layers (not the strategy).
Deploy sequence: staging → run `validate-production-restore` + 30-min soak →
compare `/metrics` 5-min max against `MEMORY_BASELINE.md` → promote.

## REMAINING RISKS (evidence-backed)

1. ~~`beta_discord_messages` has no retention~~ — verified: 4 h retention
   (`RETENTION_MS`, beta.js:40) IS wired (hourly via `ensureMirror` + on every
   history read, dirty-marked so GitHub converges); now env-tunable
   (`BETA_MSG_RETENTION_HOURS`, `BETA_RETENTION_OFF=1`). Mirror is a cache,
   Discord re-backfills gaps. No action needed.
2. ~~OCR spikes not admission-gated~~ — done: `analyzeImage` now takes
   `canAfford('large')` + `beginExclusive/endExclusive` (serialized with
   restore/index jobs), deferring with a user-facing message under pressure.
3. `NODE_OPTIONS --max-old-space-size=400` leaves ~112MB for native+RSS headroom;
   consider 300–350 if external presses the ceiling (measure first).
4. `src/bot.js` (alternate `start:bot` entry) still eager-imports everything;
   Render uses `src/index.js` — align bot.js only if that entry is ever deployed.
5. Fragmentation over weeks may still need the 24 h auto-restart backstop (kept).
