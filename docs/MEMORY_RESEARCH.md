# MEMORY RESEARCH — findings behind every constant we set (2026-10-11)

All constants in `src/utils/nativeMemory.js`, `render.yaml` and the docs below
are justified here. Sources are official documentation, V8 source, or
maintainer statements; community blog posts are only cited where they report
measured numbers that matched our own.

## 1. Versions

| Item | Version |
|---|---|
| Node (deployed) | 22.12.0 (Maintenance LTS) — `render.yaml` |
| Node (dev box) | 26.1.0 |
| V8 (Node 24 LTS) | 13.6.x |
| discord.js | 14.27.0 |
| libsql | 0.5.29 |
| sharp | 0.35.3 |

Node 22 remains in Maintenance until April 2027, so 22.12.0 is a valid pin and
was left alone.

## 2. The three-number problem: why `heapUsed` is not the answer

- Node docs: `external` covers "memory usage of C++ objects bound to JavaScript
  objects managed by V8", and `arrayBuffers` (including every `Buffer`) is
  *already included* in `external`.
- Node docs: `rss` is "the amount of space occupied in the main memory device
  … including all C++ and JavaScript objects and code."
- Node docs on Workers: "`rss` will be a value that is valid for the entire
  process, while the other fields will only refer to the current thread."

**Consequence for us:** libsql's page cache, libvips' tile cache, tesseract's
WASM heap and glibc's retained-but-freed pages appear in **neither**
`heapUsed` nor `external`. Our production limit is RSS, so RSS is the only
number the budget is written against.

`process.resourceUsage().maxRSS` (`ru_maxrss`, **KiB**) is the kernel's
high-water mark and is now surfaced as `peakRssMb` in `/metrics`. It cannot
miss a spike between samples.

## 3. `--max-old-space-size`: what it does and does not do

Node docs (v22.x, verbatim): "Sets the max memory size of V8's old memory
section. As memory consumption approaches the limit, V8 will spend more time on
garbage collection in an effort to free unused memory."

- It **caps**; it never frees.
- It covers the old space only — not code space, not new space, not native.
- Node auto-sizes the heap to **50% of the cgroup limit** when it can see one.
  Red Hat's measured table for a 512 MiB box gives ~256 MiB.

**Our change:** `400` → `256`.

Reasoning from our own measurements, not from theory:

| Metric | Measured |
|---|---|
| peak `heapUsed` under 200-user load + 80 SSE streams | **112 MB** |
| peak RSS under the same load | **313 MB** |
| gap between RSS peak and heap peak | **~200 MB**, all non-heap |

`--max-old-space-size=400` therefore authorised V8 to grow 3.6× past anything
the workload had ever needed, while leaving only ~112 MB for every non-heap
consumer. `256` is 2.3× the measured heap peak and matches Node's own sizing
for a constrained cgroup.

**Trade-off, measured:** p50 request latency moved 7 ms → 65 ms in the
authenticated benchmark. That run also went from 73% of requests being rejected
by the rate limiter (the previous harness shared one client IP) to 100% real
work with 0 errors, so the comparison is conservative.

## 4. glibc malloc arenas — the "RSS won't come back" cause

Observed locally: after a 200-user load pass, `heapUsed` fell back to 35 MB but
**RSS stayed at 287 MB against a 112 MB pre-load baseline**. Flat heap + non-
returning RSS is the textbook signature of allocator retention, not a leak.

glibc creates up to `8 × ncpu` arenas; each retains freed pages for the process
lifetime. `MALLOC_ARENA_MAX=2` caps that. This is set in `render.yaml` (it is a
glibc-only knob and a no-op on the Windows dev box, which makes local numbers a
conservative upper bound for this term).

Related: `UV_THREADPOOL_SIZE` is pinned to 4 so a host with a different default
cannot multiply arenas through libuv work.

## 5. Native subsystems: prevent, don't reclaim

### 5.1 sharp (libvips)
- Default operation cache is **50 MB** / 100 items / 20 files.
- Default concurrency is "number of CPU cores", **except** "when using
  glibc-based Linux without jemalloc, where the default is `1` to help reduce
  memory fragmentation" — Render's Debian image is glibc, so we already got 1,
  but it is now explicit and env-tunable.
- `sharp.cache(false)` + `sharp.concurrency(1)` in `utils/nativeMemory.js`.

Case study that matches our symptom exactly (context.dev, 2025-07-19): heap
stayed bounded, RSS kept rising, and disabling the cache and limiting
concurrency did **not** fix it — the cause was fragmentation, fixed by
jemalloc. So `MALLOC_ARENA_MAX` above is the real lever here; the sharp cache
settings are the cheap half.

### 5.2 SQLite / libsql
Page-cache memory is native malloc and invisible to `heapUsed`/`external`.

| PRAGMA | Default | Set to | Why |
|---|---|---|---|
| `cache_size` | `-2000` (2 MB/connection) | `-2048` | explicit; our access pattern is targeted point lookups |
| `temp_store` | FILE (usually) | **FILE** | `MEMORY` keeps `ORDER BY`/`GROUP BY` spill sets in RAM — an unbounded bomb for our unbounded `ORDER BY` queries |
| `mmap_size` | 0 | 0 | mmap'd pages still count in RSS |
| `wal_autocheckpoint` | 1000 pages | 200 | every reader checks the whole WAL; smaller is smaller |
| `journal_size_limit` | `-1` (no limit) | `0` | truncate the WAL hard so frames never accumulate |
| `threads` | 0 | 0 | sort helper threads multiply arenas |
| `soft_heap_limit` | 0 (off) | 8 MB | makes SQLite release pages above the limit |

WAL itself is cheap: the wal-index "rarely exceeds 32 KiB". The risk is an
un-checkpointed WAL, which is what `journal_size_limit=0` + `autocheckpoint=200`
bound.

libsql has an open embedded-replica memory issue
(tursodatabase/libsql-client-ts#135). We do not rely on replica RSS being
bounded, which is why the budget is measured end-to-end.

### 5.3 tesseract.js
Maintainer docs, verbatim: "the memory allocated to workers can only expand
over time. Therefore, a single large image will permanently increase the memory
footprint of a worker." And "workers/schedulers should be killed and re-created
every so often … after every 500 jobs."

The WASM heap **cannot shrink**. This is a known remaining risk (see
MEMORY_BUDGET.md §Risks) — OCR is already serialised behind `ocrChain`, but the
worker is long-lived.

## 6. discord.js — the single biggest measured win

discord.js default `makeCache` limits **only** `MessageManager` (200). Every
other cache is unbounded and grows with guild size and activity:
`ReactionManager` is one entry per (message → user) pair.

Our change, in `src/index.js`:

```js
ReactionManager: 0
UserManager: 200
GuildMemberManager: { maxSize: 200, keepOverLimit: m => m.id === m.client.user.id }
MessageManager: 50
PresenceManager: 0, ThreadManager: 20, ThreadMemberManager: 0, VoiceStateManager: 0
```

plus `sweepers` for `users`, `presences`, `emojis`, `stickers`, `voiceStates`,
`bans`, `stageInstances`, `invites`, `messages`, `threadMembers` — all of which
are unbounded by default and only `threads` is swept out of the box.

`ReactionManager: 0` is safe here because nothing else caches reactions; they are
re-fetched on demand.

## 7. worker_threads and child_process do not reduce total RSS

Node docs: "`rss` will be a value that is valid for the entire process" while
heap fields "only refer to the current thread." The cgroup charges every thread
and every descendant process. Worker threads isolate *latency* and *failure*,
at the cost of *additive* RSS.

So the existing `restore-child.mjs` isolation and `imageWorkerPool.js` are kept
for failure isolation, and are **not** counted as memory savings.

## 8. Leak vs peak vs fragmentation — the decision table we now use

| Observation | Meaning | Action |
|---|---|---|
| RSS ↑, `arrayBuffers` ↑, heap flat | retained Buffers | snapshot, filter `ArrayBuffer` |
| RSS ↑, heap flat, `arrayBuffers` flat | native addon or glibc fragmentation | `MALLOC_ARENA_MAX`, `smaps_rollup` |
| RSS never returns after a spike | arena retention | `MALLOC_ARENA_MAX=2` |
| `heapUsed` ↑ monotonically after full GC | real JS leak | heap-snapshot diff |
| `number_of_detached_contexts` (V8 stat) rising | context leak | now tracked in telemetry |

`memoryTelemetry.snapshot()` now records `maxRss` and
`number_of_detached_contexts` so all five rows are observable in production.

## 9. Key sources

- https://nodejs.org/docs/latest-v22.x/api/cli.html — all flag documentation
- https://nodejs.org/docs/latest-v22.x/api/process.html — memoryUsage, resourceUsage, `constrainedMemory`
- https://nodejs.org/docs/latest-v22.x/api/v8.html — getHeapStatistics, GCProfiler
- https://nodejs.org/docs/latest-v22.x/api/buffer.html — Buffer.poolSize
- https://chromium.googlesource.com/v8/v8.git/+/refs/heads/main/src/flags/flag-definitions.h
- https://sqlite.org/pragma.html — cache_size, temp_store, journal_size_limit, wal_autocheckpoint
- https://sqlite.org/wal.html — wal-index size
- https://sharp.pixelplumbing.com/api-utility/ — cache/concurrency defaults
- https://sharp.pixelplumbing.com/install/ — glibc fragmentation warning
- https://discordjs.guide/miscellaneous/cache-customization — cacheWithLimits
- https://discord.js.org/docs/packages/discord.js/main/SweeperDefinitions:Interface
- https://github.com/naptha/tesseract.js/blob/master/docs/workers_vs_schedulers.md
- https://developers.redhat.com/articles/2025/10/10/nodejs-20-memory-management-containers
- https://github.com/tursodatabase/libsql-client-ts/issues/135
- https://www.memory-management.com/nodejs-server-side-memory-management/production-memory-monitoring-and-container-limits/rss-growing-with-flat-heap-native-memory-and-malloc/
