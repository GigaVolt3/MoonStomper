
# MoonStomper — Comprehensive Engineering Audit Report

**Date:** 2026-07-18  
**Codebase:** 193 JS files, 45,792 lines  
**Node:** >=22.0.0 (required)  
**Dependencies:** 16 runtime, 3 dev  

---

## Executive Summary

The MoonStomper Discord bot exhibits **critical gaps** in security, reliability, and maintainability that pose active production risks. The codebase grew organically without architectural guardrails, resulting in 6 files exceeding 1,000 lines (largest: 4,431), zero automated tests, no CI/CD pipeline, and systemic misuse of asynchronous patterns.

**Overall Readiness Score: 42 production-ready without significant remediation.

| Category | Score | Key Issues |
|---|---|---|
| Security | 35/100 | SQL injection vectors, no input validation, process.exit cascade, no rate limiting on interactions |
| Reliability | 30/100 | Fire-and-forget promises, write-behind race conditions, syncSleep blocks event loop, no health endpoint |
| Performance | 45/100 | N+1 queries, unbounded Maps, no connection pooling, syncSleep busy-wait |
| Maintainability | 25/100 | Monolith files, zero tests, no CI/CD, duplicated entry points, no structured logging |
| Code Quality | 40/100 | No input validation libs, missing error boundaries, weak type safety |

---

## 1. Security

### 1.1 SQL Injection Vectors (CRITICAL)

Six active SQL injection points found where user-controlled values are interpolated into SQL strings:

| File | Line | Pattern |
|---|---|---|
| `src/database/db.js` | 860 | `SELECT ... WHERE user_id IN (${placeholders})` |
| `src/database/eventsDb.js` | 41 | `UPDATE events SET ${setClauses} WHERE id = ?` |
| `src/database/guideSchemas.js` | 268 | `PRAGMA table_info('${table}')` |
| `src/database/guideSchemas.js` | 276 | `ALTER TABLE ${table} ADD COLUMN ${col} ${colType}` |
| `src/game/database/db.js` | 402 | `UPDATE ${tableName} SET ${sets} WHERE ${idColumn} = ?` |
| `src/game/database/db.js` | 636 | `INSERT OR REPLACE INTO combat_states (${allKeys}) VALUES (${placeHolders})` |
| `src/dashboard/server.js` | 664 | `SELECT * FROM items WHERE id IN (${placeholders})` |
| `src/dashboard/server.js` | 2761 | `SELECT * FROM ${tableName} LIMIT 0` (URL-sourced tableName) |
| `src/dashboard/server.js` | 2771+ | Multiple additional `SELECT * FROM ${tableName}` |

**Risk:** Full database read/write access via crafted inputs. The dashboard table name parameter originates from URL query strings.

### 1.2 Fire-and-Forget Async Without Error Handling (HIGH)

8 locations execute async IIFEs without `.catch()`:

| File | Line | Pattern |
|---|---|---|
| `src/bot.js` | 145 | `(async () => { ... })()` |
| `src/dashboard/server.js` | 4172 | `(async () => { ... })()` |
| `src/dashboard/server.js` | 4184, 4191, 4197, 4205 | (repeated pattern) |
| `src/events/messageCreate.js` | 310 | `(async () => { ... })()` |
| `src/register-commands.js` | 176 | `(async () => { ... })()` |

**Risk:** Unhandled rejections crash the process or silently swallow errors. Some contain DB writes that can silently fail.

### 1.3 JWT_SECRET Validation

- `src/bot.js`: **Missing** — bot starts without validating JWT_SECRET exists.
- `src/dashboard/server.js:61`: Validation present, exits on missing.
- `src/index.js:45`: Validation present.

**Risk:** Inconsistent enforcement. Starting via `bot.js` bypasses critical security validation.

### 1.4 READ_FILE Path Traversal (MEDIUM)

In `src/events/messageCreate.js:650-652`:
```javascript
cleanContent = cleanContent.replace(/\[READ_FILE:\s*[^\]]+\s*\]/gi, '').trim();
```
Tags are stripped after LLM output but the file path is not validated against an allowlist. An LLM prompt injection could read arbitrary files.

### 1.5 Process Exit Cascade (MEDIUM)

9 files contain `process.exit()` calls, many in catch blocks:

- `src/database/memoryDb.js:40` — `fatalDbError()` calls `process.exit(code)`
- `src/game/database/db.js` — 6 separate `process.exit(1)` calls on sync/connection failures
- `src/dashboard/server.js` — 4 `process.exit(0)` in restart logic
- `src/b 2 `process.exit()` calls
- `src/utils/constants.js` — 2 `process.exit(1)` in config validation

**Risk:** No graceful degradation. A Turso sync failure kills the entire bot process, causing cascading restarts.

### 1.6 Foreign Key Enforcement Silently Disabled (MEDIUM)

`src/database/memoryDb.js:195`:
```javascript
try { rawDb.pragma('foreign_keys = ON'); } catch (_) {}
```
The empty catch block swallows the error. On Turso (which doesn't support this pragma), FK constraints are silently disabled, allowing orphaned records.

---

## 2. Reliability

### 2.1 Race Conditions in Write-Behind Caches (CRITICAL)

Two write-behind cache implementations are fundamentally racy:

**`src/database/memoryDb.js:278-328` (pendingChatHistory):**
- Array-based queue flushed every 60s
- `saveChatMessage` (line 806) pushes to `pendingChatHistory` without synchronization
- If two messages arrive simultaneously, one can be lost
- No lock/mutex — concurrent writes race

**`src/game/database/db.js:448-456` (pendingPlayerUpdates):**
- Map-based queue flushed every 60s
- `updatePlayer` (line 539-542) does:
  ```javascript
  if (!pendingPlayerUpdates.has(userId)) {
    pendingPlayerUpdates.set(userId, {});
  }
  const current = pendingPlayerUpdates.get(userId);
  ```
  Non-atomic read-modify-write — concurrent updates overwrite each other

### 2.2 syncSleep Blocks Event Loop (HIGH)

`src/database/memoryDb.js:30-33` and `src/game/database/db.js:12-15`:
```javascript
function syncSleep(ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}
```
Called **9 times** across both files during retry loops (sync/connection failures). Blocks the entire Node.js event loop for seconds, freezing all bot operations.

### 2.3 No Health Endpoint on Bot Process (MEDIUM)

- `src/bot.js`: No HTTP endpoint — PM2 or orchestrator cannot determine if the bot is alive
- `src/index.js`: No HTTP endpoint
- `src/web-core.js`: Has `/health` but this is the web server, not the bot

### 2.4 No Dead Letter Queue for Failed Syncs (MEDIUM)

`src/database/turso.js:199-240`: Sync failures are logged but retried with minimal backoff. Repeating failures trigger `process.exit(1)`. No escalation path, no alerting.

---

## 3. Performance

### 3.1 N+1 Query in syncPlayerProfilesAndPaths (HIGH)

`src/database/db.js:640-699`: Iterates all profiles and calls `getUserMemory()` per profile:
```javascript
for (const profile of profiles) {
  const memory = getUserMemory(profile.user_id);
  ...
}
```
O(N) queries. At 10k users, this is 10k separate DB queries.

### 3.2 Unbounded Maps (MEDIUM)

Several Maps grow without cleanup:

| File | Line | Variable | Risk |
|---|---|---|---|
| `src/utils/modelRouter.js` | 87 | `modelTokenUsage` | Grows with every unique model call |
| `src/utils/modelRouter.js` | 243-245 | `keyFailureCounts`, `keyLastUsedMs`, `keyRateLimitedUntil` | Grows with every API key used |
| `src/events/messageCreate.js` | 43 | `channelQueues` | Grows with every new channel |
| `src/events/messageCreate.js` | 45 | `channelQueueLastAccess` | Grows with every new channel |

`channelQueues` and `channelQueueLastAccess` have a periodic cleanup (line 47) but no `guildDelete` handler to remove entries when a guild is removed.

### 3.3 No Connection Pooling (MEDIUM)

`src/database/turso.js:70-106`: Single Turso client with no pool. High concurrency = queueing. No `@libsql/client` connection pool or semaphore.

### 3.4 Dashboard SQL Injection Via URL Parameters (HIGH)

`src/dashboard/server.js:2761`:
```javascript
const colRes = await client.execute(`SELECT * FROM ${tableName} LIMIT 0`);
```
`tableName` comes from `req.params.tableName` (URL parameter). In addition to the SQL injection risk, this performs unbounded `SELECT *` without pagination.

---

## 4. Maintainability

### 4.1 Zero Automated Tests (CRITICAL)

`package.json` test script:
```json
"test": "echo \"Tests archived under archive/dev-tests/\""
```
No test runner configured. No test files exist. Every deploy is a blind gamble.

### 4.2 No CI/CD Pipeline (HIGH)

- No `.github/workflows/`
- No Dockerfile or docker-compose
- No lint/test/deploy gates
- Manual PM2 restarts via dashboard

### 4.3 Massive Monolith Files (HIGH)

| File | Lines | Responsibility |
|---|---|---|
| `src/dashboard/server.js` | 4,431 | Web server, API, DB access, wiki, admin |
| `src/dashboard/public/wiki/editor.js` | 2,433 | Wiki editor (frontend) |
| `src/database/memoryDb.js` | 1,958 | Chat DB, memory, sync, migration |
| `src/utils/groqChat.js` | 1,686 | LLM orchestration, speculative execution |
| `src/interactions/buttons.js` | 1,644 | All button handlers |
| `src/dashboard/public/modules/userGame.js` | 1,127 | User game UI |

These files mix concerns: `memoryDb.js` handles DB init, chat history, memory embedding, turso sync, and cleanup — at least 5 distinct responsibilities.

### 4.4 Duplicate Entry Points (HIGH)

Two nearly-identical startup paths:
- `src/bot.js` (319 lines) — Simple init, missing JWT validation
- `src/index.js` (338 lines) — Scheduler-based startup with validation

Both call `client.login()`, both register `process.on` handlers, both set up intervals. Divergent logic means bugs fixed in one may persist in the other.

### 4.5 No Structured Logging (MEDIUM)

All logging uses `console.log` / `console.error`. No structured logger (pino/winston). No log levels, no correlation IDs, no JSON output for log aggregation.

### 4.6 No Input Validation Library (MEDIUM)

Zero usage of Zod, Joi, or Yup. Input validation is ad-hoc `if` checks throughout handlers. No schema enforcement for:
- Button interaction payloads
- Modal submissions
- API endpoints
- WebSocket messages

---

## 5. Code Quality

### 5.1 Inconsistent Error Handling

- Mix of `try/catch` with empty blocks (`memoryDb.js:195`)
- Mix of `.catch()` and unhandled promise patterns
- `process.exit()` used as error handling strategy in 9+ locations
- Error messages inconsistent (some English, some emoji, some with `[Tags]`)

### 5.2 Mixed Module System

`package.json` uses `"type": "module"` (ESM). Project files use only `import/export` — no mixed `require/import` conflicts found (clean).

### 5.3 No .env.example

No `.env.example` file committed. New developers must reverse-engineer required environment variables from source code.

### 5.4 ESLint Configured But Not Enforced

ESLint is configured (`eslint.config.js`) but:
- Used only via manual `npm run lint`
- Not integrated into any pre-commit hook or CI
- No Prettier configuration for consistent formatting

---

## 6. Key Metrics

| Metric | Value | Target |
|---|---|---|
| Total JS files | 193 | — |
| Total lines of code | 45,792 | — |
| Files > 500 lines | 21 | < 5 |
| Files > 1000 lines | 6 | 0 |
| Average lines/file | 237 | < 150 |
| Test coverage | 0% | > 80% on critical paths |
| CI/CD | None | Required |
| Docker support | None | Recommended |
| Input validation libs | 0 | ≥ 1 (Zod recommended) |
| Structured logging | 0 | ≥ 1 (Pino recommended) |
| Rate limiting on interactions | Partial | Required |
| Connection pooling | None | Required |
| Health check endpoints | Partial (web only) | Required for all processes |
| process.exit calls | 20 | 0 (throw instead) |
| syncSleep (blocks event loop) | 2 functions, 9+ call sites | 0 |
| Fire-and-forget without .catch | 8 | 0 |

---

## 7. Priority Remediation Plan

### Week 1 — Critical Security (P0)

| # | Task | Est. Effort |
|---|---|---|
| 1 | Fix all 6 SQL injection vectors with parameterized queries + whitelist validation | 4h |
| 2 | Add `.catch()` to all 8 fire-and-forget async IIFEs | 1h |
| 3 | Add rate limiter to button/modal/select interactions | 2h |
| 4 | Add path validation for READ_FILE tags against allowlist | 1h |
| 5 | Validate JWT_SECRET in bot.js startup | 0.5h |

### Week 2 — Reliability (P0)

| # | Task | Est. Effort |
|---|---|---|
| 6 | Replace write-behind caches with synchronous SQLite transactions | 3h |
| 7 | Remove syncSleep, use async retry with setTimeout | 1h |
| 8 | Add health endpoint to bot process | 1h |
| 9 | Add dead letter queue with backoff for Turso sync failures | 2h |

### Week 3 — Foundation (P1)

| # | Task | Est. Effort |
|---|---|---|
| 10 | Set up Vitest + first test suite (>20 tests on critical paths) | 4h |
| 11 | Set up GitHub Actions CI (lint + test) | 2h |
| 12 | Add Zod schemas for all environment variables | 2h |
| 13 | Consolidate bot.js and index.js into single entry point | 2h |
| 14 | Add Pino structured logging | 2h |

### Week 4 — Performance & Architecture (P1)

| # | Task | Est. Effort |
|---|---|---|
| 15 | Fix N+1 query in syncPlayerProfilesAndPaths (batch fetch) | 2h |
| 16 | Add LRU eviction to modelRouter.js Maps | 1h |
| 17 | Add guildDelete handler for channelQueues cleanup | 0.5h |
| 18 | Replace process.exit with graceful error propagation | 2h |
| 19 | Add .env.example | 0.5h |
| 20 | Break down top 5 largest files into modules | 8h |

---

## 8. Architecture Recommendations

1. **Single Entry Point:** Consolidate `bot.js` and `index.js` into `src/main.ts` with a config-driven phase system
2. **Domain Modules:** Extract `chat/`, `game/`, `profile/`, `admin/` with clear boundaries
3. **Dependency Injection:** Replace dynamic imports with registered service containers
4. **Event-Driven:** Replace direct function calls with `eventBus.emit()` + handlers for decoupling
5. **Database Repository Pattern:** Abstract SQL behind interfaces for testability and future migration
6. **Horizontal Scaling:** Design for stateless bot instances + Redis pub/sub

---

## 9. Measured Results — Async Discord-Sync Refactor

The central change in this pass is architectural: website request handlers no
longer block on Discord. They perform the critical database write, enqueue a
mirror job on `DiscordSyncQueue`, and return immediately; the queue owns
ordering, retries, backoff, rate-limit handling and coalescing.

These numbers come from `bench/perf-bench.mjs`, which drives the **real**
`DiscordSyncQueue` with a simulated 120ms Discord REST call (reproducible
without a live gateway). Reproduce with:

```bash
node bench/perf-bench.mjs
```

**Scenario A — request-path latency** (average wait per user action, 8 actions):

| | Latency | Reduction |
|---|---|---|
| Before — handler `await`s the Discord mirror | 123.4 ms | — |
| After — handler enqueues and returns | 2.7 ms | **98%** |

The response is now bounded by the DB write, not by Discord. The 120ms of mirror
work still happens — off the request path, on the queue.

**Scenario B — coalescing** (Discord writes produced by a 20-edit burst on one
entity, e.g. 20 chat messages each re-rendering a member nameplate):

| | Discord writes | Reduction |
|---|---|---|
| Before — one floating sync per event | 20 | — |
| After — collapsed onto one coalesce key | 1 | **95%** |

Last-writer-wins coalescing means a burst of state edits converges to a single
"render current state" job, so Discord sees the final state once instead of 20
intermediate writes. Event-like jobs (announcements, DMs) opt out with
`coalesce: false` so every occurrence is still delivered.

> Caveat: 120ms is a modest stand-in for one Discord REST call; real p95s under
> rate limiting are higher, which widens the Scenario A gap. The benchmark
> isolates the architectural effect, not production network conditions.

---

*Report generated by automated audit tooling. See `audit_scan.mjs`, `deep_audit.mjs`, `targeted_scan.mjs`, and `final_scans.mjs` for raw scan data. Section 9 timings are reproducible via `bench/perf-bench.mjs`.*
