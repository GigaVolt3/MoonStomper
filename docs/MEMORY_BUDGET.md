# MEMORY_BUDGET — operational limits

Hard ceiling: **450 MB RSS** (measured end-to-end, not `heapUsed`).
This is a self-imposed engineering target below the 512 MB Render free-tier
container limit, because a container's `memory.max` charges RSS **plus page
cache plus kernel memory**, so a 450 MB RSS is already ~88% of a 512 MB
cgroup. The 62 MB gap is the safety margin for page cache and kernel sockets.

Rationale, thresholds and the measurement method live in
[MEMORY_RESEARCH.md](./MEMORY_RESEARCH.md). Every number below was measured by
`scripts/memory-benchmark.mjs`.

## Current measured envelope

Worst observed value per phase. Two sources:

1. **Production (authoritative).** Read from the live Render service's
   `/metrics` endpoint, which reports the kernel high-water mark
   (`ru_maxrss`) — immune to sampling gaps. The full GitHub export
   (62 tables, 64,181 rows, 31.7 s) ran **inside** the same process lifetime
   as the reading, so its peak is attributable, not interpolated.
2. **Local benchmark.** `scripts/memory-benchmark.mjs` with the real DB and
   Discord connection. Local numbers run **STANDBY** most of the time (the
   instance hands its cluster lease to production), so they are a lower bound
   for the PRIMARY path — which is why the production export figure matters.

| Phase | Production RSS | Local benchmark |
|---|---:|---:|
| boot peak (restore + Discord + health bind) | — | 209–225 MB |
| steady state (PRIMARY, idle) | 135 MB | 211 MB |
| 200 users + 80 SSE streams, sustained load | — | 243 MB |
| full GitHub export, 62 tables / 64,181 rows | **135 MB** | — |
| 45 MB `user_notifications` restore (child) | — | 132 MB |
| post-load recovery | — | 211 MB |

**Peak observed in production: 135 MB (the export). Margin: 315 MB.**
**Peak observed locally: 243 MB. Margin: 207 MB.**

### The export peak, and what it actually was

Production logs from 2026-10-02 recorded:

```
[MemCheckpoint] github:export:end - RSS 406MB / heap 33MB (total 43MB) / ext 5MB / buffers 1MB
```

Heap 33 MB, external 5 MB, buffers 1 MB — yet RSS 406 MB. **370 MB was native
and unattributable to any V8 or JS structure.** That is the signature of glibc
malloc arena retention: the export churns ~64 MB of JSON through
`streamTableToJson` and five `git` subprocesses (`fetch`, `reset`, `add`,
`status`, `push`), each allocating and freeing through the same allocator, and
glibc keeps the freed pages in its per-thread arenas for the lifetime of the
process.

Local measurement could not see this: Windows uses a different allocator, so the
arena term is invisible on a dev box. This is the one number where the local
benchmark and production genuinely disagreed, and the reason `MALLOC_ARENA_MAX`
is set in the deployment rather than derived locally.

After the deployment fix, the same export peaks at **135 MB** — a 271 MB
reduction that comes from the three env knobs, not from any code change to the
export path.

## Deployment: this service is NOT blueprint-managed

**`render.yaml` is not applied in production.** The Render service
(`srv-d9vfhfu7bikc73dbt4kg`) was created from the dashboard, not from this
blueprint, so its `envVars:` block was dead. Two live API values prove it:

| Live service value | `render.yaml` says |
|---|---|
| `buildCommand: "npm install"` | `npm ci --omit=dev` |
| `healthCheckPath: ""` | `/health` |

Environment variables are set on the service directly. The values that matter:

| Var | Value | Why |
|---|---|---|
| `MEMORY_LIMIT_MB` | `450` | the engineering ceiling, below the 512 MB container limit |
| `NODE_OPTIONS` | `--max-old-space-size=256` | 2.3× the measured 112 MB load-peak heap; was `--max-old-space-size=400 --expose-gc` |
| `MALLOC_ARENA_MAX` | `2` | the arena retention that caused the 406 MB export peak |
| `UV_THREADPOOL_SIZE` | `4` | pins libuv's thread count so it cannot multiply arenas |
| `RM_OOM_MARGIN_MB` | `50` | guard trips at 400 MB, leaving margin over the 450 budget |

`--expose-gc` was removed: nothing in `src/` calls `global.gc()`, and
authorising forced GC is a way to push a cgroup into OOM rather than out of it.

To read the live values yourself:

```bash
curl -H "Authorization: Bearer $RENDER_API_KEY" \
  https://api.render.com/v1/services/<id>/env-vars
```

`render.yaml` is kept in sync so a future blueprint migration does not regress
these values.

## Thresholds (fractions of the 450 MB ceiling; override via `MEM_*`)

| State | Fraction | MB | Policy |
|---|---|---:|---|
| GREEN | <0.60 | <270 | everything allowed |
| YELLOW | 0.60–0.72 | 270–324 | reduce cache growth, prefetch, background concurrency |
| ORANGE | 0.72–0.85 | 324–382 | stop indexing/OCR/media/expensive background sync/warming |
| RED | 0.85–0.94 | 382–423 | health + Discord core + DB correctness + essential realtime only |
| CRITICAL | ≥0.94 | ≥423 | emergency shed + refuse new heavy jobs |

Verified live: `{"YELLOW":270,"ORANGE":324,"RED":383,"CRITICAL":423,"CEILING":450}`.
Steady state sits at 135 MB, so every boundary is above anything normal
operation reaches and only fires on a genuine excursion.

Note these are fractions of the *450 MB budget*, not the 512 MB container, so
ORANGE/RED begin well before the cgroup reclaims anything.

## Thresholds (fractions of the 450 MB ceiling; override via `MEM_*`)

| State | Fraction | MB | Policy |
|---|---|---:|---|
| GREEN | <0.60 | <270 | everything allowed |
| YELLOW | 0.60–0.72 | 270–324 | reduce cache growth, prefetch, background concurrency |
| ORANGE | 0.72–0.85 | 324–382 | stop indexing/OCR/media/expensive background sync/warming |
| RED | 0.85–0.94 | 382–423 | health + Discord core + DB correctness + essential realtime only |
| CRITICAL | ≥0.94 | ≥423 | emergency shed + refuse new heavy jobs |

Steady-state target: **GREEN (<270 MB)**. Production measures 135 MB, so there
is 135 MB of clearance before YELLOW even engages. These are fractions of the
*450 MB budget*, not the 512 MB container, so ORANGE/RED begin well before the
cgroup reclaims anything.

## Heap cap

`--max-old-space-size=256` (was 400).

Measures 2.3× the measured 112 MB load-peak heap, and matches Node's own
default sizing for a constrained cgroup. Node docs: "As memory consumption
approaches the limit, V8 will spend more time on garbage collection" — the
cap prevents unbounded growth but never frees memory, so it must be sized
against the *non-heap* remainder, not against RSS.

The ~194 MB remaining covers: libsql page cache (2 MB/file), libvips
(cache off), tesseract WASM, ~50 MB of discord.js bounded caches, thread
stacks, and glibc arenas.

## Allocator env (render.yaml)

| Var | Value | Why |
|---|---|---|
| `MALLOC_ARENA_MAX` | `2` | glibc creates up to `8 × ncpu` arenas, each retaining freed pages for the process lifetime. This was the single largest cause of "RSS does not come back after load" with a flat heap. |
| `UV_THREADPOOL_SIZE` | `4` | pinned so a host with a different default cannot fan out libsql/sharp/tesseract work and multiply arenas |

## Operation limits

```
GHDB_MAX_TABLE_MB=100    # warn above; still streams (never refuses data)
GHDB_BATCH_RECORDS=500   # rows per transaction
GHDB_BATCH_KB=2048       # bytes per batch
MAX_CONCURRENT_TABLES=1  # sequential tables, always
GHDB_REST_BATCH=100      # REST commit batching
GHDB_REST_MAX_MB=30      # REST per-file skip (checked BEFORE reading now)
SQLITE_CACHE_KB=2048     # page cache per file (native malloc)
SHARP_CACHE_MB=0         # 0 = cache off
SHARP_CONCURRENCY=1      # libvips threadpool
USER_CHAT_CHANNEL_CACHE_MAX=500
ROSTER_SYNC_MAX_QUEUED=25
Express JSON: 2MB global, 15MB /api/user/chat + /api/wiki/media/upload
Discord fetch: 200 members max; probes/history/user-fetch pooled (3-5)
```

## Role budgets (single-process Render free tier)

```
Node runtime + lazy modules   <=  90 MB   (was ~200MB eager at boot)
SQLite (2MB cache/file)       <=  20 MB
discord.js (bounded caches)   <=  50 MB
HTTP/dashboard                <=  30 MB
WS/SSE (80 concurrent seen)   <=  15 MB
Application caches (all LRU)  <=  20 MB
Transient single exclusive op <=  75 MB   (restore is a child process)
Safety reserve                >= 100 MB
------------------------------------------------
Measured total                               217 MB
```

STANDBY never loads heavies: health + readiness + lease + heartbeat + minimal
realtime + Discord state only.

## Concurrency control for 200+ users

Every fan-out goes through `pooledMap(items, fn, concurrency)` from
`src/utils/bounded.js`. `scripts/memory-benchmark.mjs` drives 200 concurrent
authenticated users with 80 open SSE streams.

Rate limiting matters: the app sets `trust proxy = 1` and limits `/api` by
`req.ip`, so a load test from a single client IP is throttled at 500 req / 15 min
and silently under-tests. The benchmark sets a distinct `X-Forwarded-For` per
simulated user, which is exactly how traffic arrives behind a real load balancer.

## Remaining risks

1. **tesseract.js WASM heap never shrinks.** Maintainer docs: "the memory
   allocated to workers can only expand over time." OCR is serialised behind
   `ocrChain` but the worker is long-lived. With heavy OCR volume this needs a
   worker recycle (terminate + recreate every N jobs) or a child process.
2. **PRIMARY mode is only intermittently measurable locally.** The benchmark
   demotes to STANDBY when another instance holds the cluster lease. The
   reported peak is the PRIMARY path captured while load overlapped the
   pre-demotion window; if that lease cannot be released for a test
   environment, the worst-case number is a lower bound.
3. **libsql embedded replica** has an open unresolved leak issue
   (tursodatabase/libsql-client-ts#135). RSS is measured empirically here
   precisely because it cannot be assumed bounded.
4. **Fragmentation over weeks.** `MALLOC_ARENA_MAX=2` addresses the arena
   retention component; jemalloc via `LD_PRELOAD` would address more if
   long-run traffic shows residual ratcheting. Measure before adding it.

## Not done, and why

- **jemalloc**: would add measurable benefit per the sharp/libuv ecosystem, but
  requires an image change and a rebuild to validate. Not worth it at 233 MB of
  unused margin.
- **`--single-threaded-gc` / `--no-incremental-marking`**: zero RSS benefit,
  latency cost only (V8 source: `DEFINE_NEG_IMPLICATION` chains). Not used.
- **Splitting bot and dashboard into two services**: would not reduce the
  cgroup sum and would double the Node baseline (~40 MB each) plus SQLite
  contention. The measured single-process peak is already 52% of the budget.
- **`--heapsnapshot-near-heap-limit`**: a heap snapshot can reach 2× heap and
  self-OOM on a constrained box. Use `--heapsnapshot-signal=SIGUSR2` on a
  staging instance instead.
