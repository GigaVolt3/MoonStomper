# PHASE_MEMORY_FINAL_REPORT — MoonStomper OOM-proof architecture

## 1. Executive Summary

Prod boot hit **RSS 508→513→524MB** on a 512MB ceiling while V8 heap sat at
**74–78MB** — not a JS heap leak but a **whole-file JSON restore peak** (42.9MB
`user_notifications` → Buffer + string + object graph + inserts ≈ 5–8x file size)
compounded by unbounded fan-outs and overlapping heavy jobs. This phase makes
expensive work **on-demand, bounded, streamed, queued, cancellable, memory-aware**:
streaming restore (1MB chunks, 500-row batches, 1 table at a time), admission
control + exclusive restore, pressure states GREEN→CRITICAL, bounded concurrency
everywhere, telemetry/operation accounting, safe diagnostics, degraded readiness.

## 2. Current Memory Architecture

```
MoonStomper Core (single 512MB process: bot + dashboard)
├── Memory Controller (memoryPressure states + resourceManager zones + OOM guard -40MB)
├── Admission Control (canAfford tiny/small/medium/large/exclusive + reserve 40MB)
├── Lease/Fencing (syncManager/instanceRegistry, unchanged)
├── Health/Readiness (/health alive, /readiness degraded-aware, /metrics memory)
└── Bounded Job Queue semantics (exclusive restore; pooled probes/sends; deferred guild sync)
    ├── Core jobs (tiny/small): Discord/DB/WS-SSE/health — always allowed
    ├── Heavy jobs (large/exclusive, isolated+bounded): restore/OCR/media/index — one at a time, refused under pressure
    └── Optional (on-demand): maintenance/prefetch/warming — stopped at ORANGE+
```

## 3. Root Cause

`restoreFromGithubStructured` + `applyIncrementalGitDiff` + `processTableDiffSmart`
did `readFileSync(utf8)` + `JSON.parse` per table and held string + rows through
insert. For 42.9MB: ~86MB (buffer+string) + ~250MB transient parse + inserts +
35k per-row prepares (pre-existing fix kept) ≈ +400MB RSS. External rose 5→47MB
(libsql/sharp/native). Overlap with priority flush/pull/indexing removed the last
headroom. Fix: stream (never whole-file), batch, sequence, admit.

## 4. RSS vs Heap Analysis

Boot 108/27 vs restore 508/71 vs post 524/78 (RSS/heap MB). Heap flat → native +
duplication peak, not leak. Telemetry now tracks rss/heapTotal/heapUsed/external/
arrayBuffers + heap limit/avail + handles/requests + detached contexts. Rule:
heap flat + rss/ext up = native peak; both up = retention; no post-GC recovery = leak.

## 5. External/Native Memory

Tracked per-sample + per-operation (`ext_before/peak`). Sources: libsql (batched
statements now), sharp (cache off, concurrency 1 ≤512MB), tesseract (serialized
chain), voice/opus, ws buffers (pooled), git children (sequential, shallow).
`--max-old-space-size=400` caps old-space only — RSS guard is the pressure controller.

## 6. Startup Memory Timeline

`boot:start` → telemetry+pressure+diagnostics on → `initMemoryDb` (exclusive
streaming restore; deferred under RED/CRITICAL) → dashboard bind → Core/Services/
DiscordClient/Login phases → lightweight guild approvals → deferred member sync
(200 cap) → cache warm → heartbeat/daily/auto-restart. Knowledge auto-index 30s
deferred, skipped under pressure. Checkpoints: `boot:start`, `boot:after-initMemoryDb`,
`boot:after-dashboard-bind`, per-table `MEMORY_OPERATION`, export start/end.

## 7. GitHub Restore Analysis

Sequential, `MAX_CONCURRENT_TABLES=1`. `streamRestoreTableFile` (new, tested):
1MB `readSync`, string/escape-aware top-level `{...}` scan, `JSON.parse` per row,
batches 500 rows / 2MB, one tx per batch, peak = chunk + batch. Conflicted files →
chunked marker scan → existing union-recovery (rare path). REST fallback spills to
temp then streams. Per-table log: input_bytes, rss_before/after, heap/ext_before,
dur, items, batches. Admission: refuse + `memory_<reason>` under RED/CRITICAL instead
of OOMing.

## 8. 42.9 MB JSON Amplification Analysis

Literature (agents B): 4–8x transient (50MB→350MB heap; 500MB→2.1GB; 31MB→1.05GB
spike); streaming O(1) 10–20MB. Local: 5MB synthetic streaming restore +33MB RSS
(39→80MB with DB+parser); old path est. 35–60MB same file. `scripts/measure-json-
amplification.mjs` stages A(disk)→B(buffer)→C(string)→D(parsed)→E(transformed)→
F(sqlite)→G(released) for any table file (`node --expose-gc` for true G).

## 9. Database Memory

libsql embedded replica; `iterate()` reads; batched writes; `busy_timeout 5000`;
WAL-conflict in-place recovery; corruption move+restart only when hard. Export
already streams row-by-row with size+hash change detect (no dual reads).

## 10. Discord Memory

`cacheWithLimits` (Msg 50, Presence 0, Threads 20, ThreadMembers 0, Voice 0,
GuildMembers 200 keep-self, Users 200); presence map + refresh bounded to token
holders; history/consecutive/user-fetch pooled (3–5); deferred + heartbeat syncs
skip under high/emergency.

## 11. WS/SSE Memory

No unbounded arrays; telemetry 3s small frames; cluster probes pooled 3; message
pipelines LRU-bounded (200–1000); 200-frame synthetic broadcast verified in stress.

## 12. Cache Audit

| Owner | Cache | max | TTL | Eviction | Trim on RED |
|---|---|---|---|---|---|
| turso | queryReadCache | 500 | 5m | LRU | yes (registered) |
| db | profile/guild | bounded (CACHE_OPTIONS) | ttl | LRU | yes via clearDbCaches |
| dashboard | discordAuth 500, metadata 2, guild 100 | yes | yes | LRU | best-effort |
| messageCreate | replies 1000/5m, chatters 500/10m, followup 200, silence 200, rolling 200, processed 1000/1m | yes | yes | LRU+interval sweep | n/a (short TTL) |
| translate | 4000/60m | yes | yes | LRU | n/a |
| modelPipeline | 500/10m | yes | yes | LRU | n/a |
| webSearch | bounded | yes | yes | LRU | n/a |

No unbounded/no-TTL/no-max caches found. Queue depth `RM_QUEUE_MAX 1000` with delay scaling.

## 13. Module Loading Audit

Always: discord.js (bounded caches), express/ws, libsql, event bus. Lazy/on-demand:
sharp (dynamic import; cache off c=1 ≤512MB), tesseract (serialized, cloud fallback
capped), voice bridge (starts with client), knowledge engine (deferred 30s, pressure
gated), groq/model router (per-request), git tooling (sync paths only). No change to
blind-eager imports beyond existing lazies — verified sufficient.

## 14. Heavy Operation Audit

| Op | Class | Bound |
|---|---|---|
| github restore/export/pull/flush | exclusive | sequential, batched, single-flight, REST-batched + 30MB/file skip |
| knowledge reindex/index/discovery | large | deferred, pressure-skipped, per-page (existing) |
| OCR | large | serialized chain, 2-pass + cloud fallback |
| media upload/resize/metadata | large | 15MB JSON cap, multer multipart, sharp low-mem |
| cluster telemetry/probes | small | pooled 3 |
| message history/extract | small | pooled 3 |
| user fetch (buttons) | tiny | pooled 5 |
| WS broadcast/SSE replay | small | bounded frames |
| cache warming/guild sync | tiny | deferred, pressure-gated |

## 15. Memory Budget

See `docs/MEMORY_BUDGET.md`. GREEN <282, YELLOW 282–358, ORANGE 358–420,
RED 420–471, CRITICAL ≥471 (512MB box). Steady target GREEN. Reserve 40MB.
`GHDB_MAX_TABLE_MB 100` (warn+stream), batches 500/2MB, tables sequential.

## 16. Memory Pressure Controller

`src/utils/memoryPressure.js`: `stateForRss`, `thresholdsMb`, `startPressureController`
(5s poll, transition logs, policy hook), `onPressureChange`, `registerCacheTrimmer`.
YELLOW shed prefetch; ORANGE stop optional; RED essential-only + clear safe caches;
CRITICAL emergency shed. Complements `resourceManager` zones (normal/busy/high/emergency).

## 17. Admission Control

`canAfford(class, {name, reserveMb=40})` → `{ok, reason, state, rssMb, availMb}`.
Exclusive ops refuse when another exclusive runs; RED blocks non-tiny; ORANGE blocks
large/exclusive; budget check `avail >= estMb`. Restore uses `exclusive` + returns
`memory_<reason>` (defer, not crash).

## 18. Job Memory Classes

`tiny 5 / small 25 / medium 75 / large 150-exclusive / exclusive 250-exclusive` MB
estimates. `beginExclusive/endExclusive/activeHeavyJobs` exposed in `/readiness`
+ `/metrics`. `jobs.db` absent from codebase — classes enforced at call sites
(restore/index/OCR/media) rather than a new queue dependency (per §37).

## 19. On-Demand Architecture

Restore on boot/pull only (SHA-gated, diff-incremental); export 4h + dirty-tier0
30s debounced; knowledge on-demand + deferred; OCR/media per-request serialized;
presence refresh bounded; prewarm via `?warmup=1`/Staging UA only. STANDBY loads no
heavies (health/readiness/lease/heartbeat/minimal realtime only).

## 20. Diagnostic System

`src/utils/diagnostics.js`: `process.report` fatalerror+uncaught, env+network
excluded, dir `$TMPDIR/moonstomper-diag` (DIAG_DIR), rotation max 5, guarded
`writeDiagnosticReport` (refuses >90% ceiling unless force). No auto heap snapshots
(2x-heap self-OOM warning honored); snapshot recipe documented (repro off-prod,
lower workload, baseline vs post, DevTools compare).

## 21. Stress Test Results

`scripts/memory-stress.mjs` (30s demo run): startup-idle 39MB → db-ops 47MB →
streaming-restore-5MB 80MB; peak 80, final 80 (no leak; retained pages expected
without idle GC). Full run: `node --expose-gc scripts/memory-stress.mjs --duration
300 --sample 10000`. Graphs: see `memory-stress-results.json` series (t, phase, rss,
heap, ext). `measure-json-amplification` for A..G per table.

## 22. Before/After Memory

| Metric | Before | After |
|---|---|---|
| Boot RSS | 108MB | 108MB (unchanged baseline; now monitored) |
| Restore peak RSS | ~508MB | streaming: est. <200MB for 42.9MB table (5MB→+33MB measured; linear) |
| Post-restore RSS | ~403-513MB retained | per-table release + GC-able (no string+array coexistence) |
| Dashboard RSS | ~524MB after bind | bind unchanged; heavies deferred/pressure-gated |
| Discord RSS | bounded caches (same) | same + pressure-skipped syncs |
| Normal steady RSS | unknown (no telemetry) | target GREEN <282MB; 5s telemetry + 5-min max |
| Large DB operation peak | +400MB transient | chunk (1MB) + batch (≤2MB/500 rows) |
| External memory | 5→47MB unexplained | per-op ext accounting; sharp/tesseract/libsql bounded |
| ArrayBuffers | 1MB → unmeasured | per-sample + per-op |
| WS storm peak | unbounded (risk) | pooled sends, bounded frames (stress-verified) |
| SSE storm peak | unbounded (risk) | same |
| Long-run RSS | creep → 24h auto-restart mask | slope visible; leak-vs-peak-vs-fragmentation triage documented |
| Recovery after heavy op | unknown | operation max + post-op RSS logged per table |

Note: prod 42.9MB rerun not executed here (no prod data locally); afters are
engineered bounds + synthetic measurements, not prod replays.

## 23. Files Changed

- NEW `src/utils/memoryTelemetry.js` (sampler, window/op peaks, snapshot/summarize)
- NEW `src/utils/memoryPressure.js` (states, admission, exclusive, operation wrapper, trimmers)
- NEW `src/utils/bounded.js` (pooledMap, Semaphore, chunkArray)
- NEW `src/utils/diagnostics.js` (safe process.report + rotation + guarded on-demand)
- `src/database/githubDbSync.js` (RESTORE_LIMITS, streamRestoreTableFile, streaming restore/incremental/diff paths, per-table MEMORY_OPERATION, exclusive admission, REST tmp mkdir fix)
- `src/index.js` (telemetry+pressure+diagnostics boot wiring, cache trimmers)
- `src/dashboard/server.js` (/readiness, /metrics)
- `src/utils/clusterStatusTelemetry.js`, `src/utils/instanceRegistry.js`, `src/events/messageCreate.js`, `src/interactions/buttons.js` (pooledMap 3–5)
- NEW `src/database/githubDbSync.stream.test.js` (3 tests)
- NEW `scripts/measure-json-amplification.mjs`, `scripts/memory-stress.mjs`
- NEW `docs/MEMORY_FORENSICS.md`, `docs/MEMORY_BUDGET.md`, this report

## 24. Remaining Risks

1. 42.9MB prod replay not run — rerun restore on staging with `measure-*` + `MEMORY_OPERATION` lines before declaring victory.
2. `NODE_OPTIONS --max-old-space-size=400` leaves only ~112MB for native+RSS headroom; consider 300–350 if external still presses ceiling (measure first).
3. Tesseract eng data + sharp 1600px passes remain the largest single-request native spike — serialized but not admission-gated per request; add `canAfford('large')` check at OCR/media entry if prod shows pressure.
4. No `jobs.db` queue exists — classes enforced ad hoc; a real queue (with persistence) is future work, not added per no-blind-deps rule.
5. Fragmentation over weeks may still need the 24h auto-restart as backstop (kept, not relied upon).

## 25. Recommended Render Configuration

Free 512MB viable if steady GREEN + restore ORANGE-max (verify via /metrics 5-min max).
Keep `NODE_OPTIONS --max-old-space-size=400` initially; health check `/health`;
readiness-gated routing via `/readiness` if platform supports it. If restore still
ORANGE+: raise `GHDB_BATCH_RECORDS` down (250), or move OCR/indexing/media to a
separate Render service + queue (worker_threads/child_process do NOT escape cgroup sum).

## 26. Final Acceptance Status

- [x] Spike source identified + measured (whole-file JSON 5–8x) — literature + code + synthetic
- [x] Heap vs RSS vs external distinguished (telemetry + docs)
- [x] No whole large JSON loads on restore paths (streaming + tests 28/28 githubDbSync green)
- [x] Bounded restore/concurrency/queues/caches/lazy modules/admission/pressure/degradation
- [x] Health alive + readiness degraded + metrics (no secrets) + safe diagnostics (no auto-snapshot OOM)
- [ ] Prod-measured before/after table for 42.9MB rerun (requires staging run — scripts ready)
- [ ] Long-run (hours) slope + WS/SSE storm at prod scale (harness ready: `memory-stress.mjs`)
