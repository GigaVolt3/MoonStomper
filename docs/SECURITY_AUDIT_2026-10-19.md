# Security & Reliability Audit — 2026-10-19

Findings below were reproduced against the running code before any fix, and each
fix ships with a regression test that was verified to FAIL against the old
behaviour (mutation-checked).

## Fixed

### 1. CRITICAL — All rate limiters were bypassable via `X-Forwarded-For`

`app.set('trust proxy', 1)` (`src/dashboard/server.js`) makes Express derive
`req.ip` from the client-supplied `X-Forwarded-For`. `express-rate-limit` keys
on `req.ip` by default, and **none** of the four limiters set a `keyGenerator`.

Reproduced against the real middleware: limit 5, 40 requests each with a distinct
spoofed `X-Forwarded-For` → **40 allowed, 0 × 429**.

This voided the `chatLimiter` (the only cap on unauthenticated Groq spend via
`POST /api/user/chat`) and the `authLimiter`.

**Fix:** key on `req.socket.remoteAddress` (unforgeable) through
`ipKeyGenerator`, which also normalizes IPv6 to its /64 so one IPv6 host cannot
rotate for a fresh bucket per address. Using the raw address instead trips
express-rate-limit's own `ERR_ERL_KEY_GEN_IPV6` validation, which is asserted.
Test: `src/dashboard/rateLimit.key.test.js`.

### 2. CRITICAL — `/auth/test-login` minted real JWTs with no DEV_MODE gate

The endpoint signed a 10-minute session with `JWT_SECRET` and was reachable by
anyone. Its sibling `/api/dev/login` was correctly gated; this one was not. The
demo write-block only covers POST/PUT/DELETE/PATCH, so every `requireAuth`-only
GET stayed reachable to an unauthenticated caller.

**Fix:** gated on `DEV_MODE !== 'true'` exactly like `/api/dev/login`, returning
404. The write-block itself is still tested (by minting a demo token directly)
so it does not become untested code. Test: `src/dashboard/server.adversarial.test.js`.

### 3. HIGH — Stored/reflected XSS in both chat clients (wiki recommendation cards)

`wikiRecommender` appends server-rendered cards to model output behind an in-band
marker. Both chat clients split on the **first** occurrence of that marker and
passed the remainder to `innerHTML` unescaped. Model output is attacker-steerable
(any contributor-editable wiki page, any chat message), so a forged marker
earlier in the reply opened a script-execution sink on the **unauthenticated**
public chat widget.

**Fix (both `chat-widget.js` and `modules/userChat.js`):**
- split on the **last** marker (the server always appends its cards last);
- allow-list sanitize the tail through the browser's own parser (not regexes),
  rebuilding from a tag/attribute allow-list. Unknown elements keep their text
  and lose their tag; `on*` handlers, `style`, and non-`http(s)` hrefs
  (incl. `javascript:`/`data:`) are dropped.

Test: `src/dashboard/public/xss.rcmd.test.js` (24 cases). Mutation-verified:
reverting to `indexOf` + raw injection fails the forged-marker test.

### 4. CRITICAL — `npm test` deleted the live production GitHub-DB store

`githubDbSync.test.js` `beforeEach` ran `fs.rmSync('.github_db_store', {recursive})`
against the **real** store, and `githubDbSync.memory.test.js` wrote fixture
tables into that live worktree. Observed on this machine before the fix:
`tables/profiles.json` had been overwritten with a 1-row test fixture
(`[{"user_id":"123","name":"Player1"}]`, 40 bytes) instead of the real 142 KB,
plus stray `t.json`/`t2.json`.

Consequences: the live clone and `.last_synced_sha` were destroyed, so the next
boot saw no previous SHA and took the **full 63-table restore** path instead of
an incremental pull — which can hit the memory admission gate.

**Fix:** `LOCAL_STORE_DIR` now honours `GITHUB_DB_LOCAL_DIR`; `src/test/setup.js`
points every worker at its own temp dir before any module loads, and cleans up on
exit. Live data restored from git (`profiles.json` back to 142 KB, store clean).
Tests: `src/database/githubDbSync.isolation.test.js`.

> Note for contributors: never run `npm test` against a box that is also the live
> sync node without the setup file active.

### 5. HIGH — Peer-id impersonation and unauthorized guild voice control

The beta voice roster broadcasts every `peerId` to the whole room, but **no**
peer-scoped route checked that the peer belonged to the caller. Any authenticated
user could therefore read another peer's signalling inbox/SSE stream (including
SDP and ICE candidates), send signals as them, rehang their relay subtree, post
fake metrics, or remove them from the call. `join`'s `prevPeerId` resume hint had
the same problem: it purged *any* peer id, not just the caller's previous one.
Separately, `/api/beta/voice/discord/disconnect` (and `/status`) never checked
guild membership, so any logged-in user could disconnect the bot from any guild.

**Fix:** every peer-scoped route (`signal`, `inbox`, `events`, `parent`,
`metrics`, `leave`) now requires `peer.userId === req.user.userId`; `prevPeerId`
is only honoured for the caller's own peer. Guild controls resolve the guild and
the caller's membership first (owner bypass matches the rest of the dashboard)
and return 503/404/403 instead of acting on a guild id alone.
Test: `src/dashboard/routes/betaVoice.test.js` (impersonation matrix + non-member
disconnect/status).

### 6. HIGH — `JWT_SECRET` strength was never enforced

Both `validateEnv()` implementations (one with the 32-character rule) were dead
code — nothing imported them. `server.js` only checked presence, and the
standalone web entrypoint did not check at all. A short/guessable HS256 secret is
forgeable offline.

**Fix:** `server.js` (the single module both entrypoints import) and the Phase 1
check in `index.js` now reject secrets shorter than 32 characters before the
listener binds. Test: `src/dashboard/server.jwtSecret.test.js` (child process
asserts exit 1 and the error text).

### 8. HIGH — Export left remote tables stale after `reset --mixed`

Structured export compares each freshly streamed table against the **worktree**
file before deciding to stage it. But immediately before that it runs
`git reset --mixed origin/<branch>`, which moves the index to origin and leaves
the worktree untouched. When the worktree already held the live DB bytes (the
normal steady state), every table compared "unchanged", so only `schema.sql`
was staged and the remote kept its older/empty table blobs.

Reproduced against the live store: boot export committed `1 modified` table
(`schema.sql` only) while `tables/app_link_codes.json` in the index was empty and
the worktree held a row. After the fix the same boot exported `22 modified`
tables and the remote file is populated.

**Fix:** stage every table that was successfully streamed from the DB, not only
the ones whose bytes changed versus the worktree. Only paths that exist are
staged, so a table the export never touched (fresh-clone anomaly, REST backoff)
cannot stage a deletion. The force-push retry path stages every re-streamed
table for the same reason.

### 9. HIGH — Overlapping scheduler ticks double-sent event notifications

`startEventScheduler` fired `runEventSchedulerTick` every 60 s with no overlap
guard. A tick blocked on Discord API calls (no per-call timeout) could still be
running when the next fired, so reminders were sent twice and lifecycle updates
raced. Temp-channel cleanup also cleared `temp_*_channel_id` even when the fetch
failed, permanently orphaning channels after one transient outage.

**Fix:** a `createSingleFlight` wrapper skips a tick while the previous one is
running; `deleteTempChannel` only clears the stored id after a confirmed delete
(or Discord `10003` unknown-channel), and keeps it for retry on any other error.
Tests: `src/services/eventSyncService.test.js` (overlap + outage cases).



## Performance / memory

### 10. `/api/player-search` full-table scan per keystroke

`profiles` had **no index on `username`**, and the query ordered by
`p.username COLLATE NOCASE`, which guarantees a BINARY index cannot satisfy it.
SQLite therefore scanned every row, materialized the wide `profile_data` blob
into its sorter, then discarded down to 2000 — and the handler
`JSON.parse`d all 2000 blobs, on every keystroke.

**Fix:**
- `CREATE INDEX idx_profiles_username_nocase ON profiles (username COLLATE NOCASE)`;
- the ORDER BY now carries the **same** collation as the index (a mismatch
  silently falls back to a temp b-tree sort — the test asserts the plan);
- the query selects only the five scalar fields it reads via `json_extract`
  (already expression-indexed) instead of the whole JSON blob;
- a non-empty query pre-filters in SQL, with LIKE wildcards escaped so `%`/`_`
  are matched literally.

Measured at 50k profiles: plan goes `SCAN p + TEMP B-TREE` → `SCAN p USING INDEX
…`, ~13.3 ms → ~4.7 ms per keystroke, and the per-request JS heap drops from
~2000 parsed blobs to a handful of scalars.
Test: `src/dashboard/playerSearch.query.test.js` (asserts the query plan).

### 11. Unbounded map in the beta voice mesh

- `parentOverrides` had **no** delete for the room key anywhere in the repo,
  while `sweep()` removed the room from `rooms` — leaving one permanent outer
  entry plus an empty inner `Map` per client-supplied room name ever joined, on
  a 450 MB box that has OOMed before. `sweep()` now releases the sibling maps
  with the room.
- `peerMetrics` entries were never removed on a clean `/leave`, so they could
  only be reaped by a size-capped sweep that iterates the now-empty peer set.
  Now deleted alongside `room.peers.delete(peerId)`.

## UX

### 12. Pages hung on a shimmer skeleton forever when the API failed

`api()` resolves to `null` on every failure path instead of throwing, so a
renderer doing `if (!data) return;` **resolves normally** and the skeleton stayed
mounted indefinitely. Browser-verified before the fix: `/user-profile`,
`/notifications` and `/bot-analytics` still shimmering after 15 s, with no toast
and no unhandled rejection — so neither the user nor the console could tell that
anything had failed.

**Fix:** a watchdog in `renderRoute` swaps the skeleton for a real error state
with a **Try again** button. Two subtleties matter:
- the watch is disarmed only when the page actually rendered (checking for the
  skeleton still being mounted) — disarming on normal resolution is exactly what
  let the skeleton hang;
- the budget (15 s) exceeds a single `api()` timeout (10 s), so a merely slow page
  is not mistaken for a stuck one.

Browser-verified after the fix: all three pages show the error state, and after
healing the API a single retry click restores the full page. Healthy pages
(`/`, `/player-search`, `/wiki/`) never trip the watchdog.

### 13. Wiki page title (H1) was invisible in light theme

`.wiki-hero-title` clipped a gradient to the text, starting at `#f8fafc` — the
light-theme page background. Measured contrast of the first stop against the
light background: **1.00:1**. Five sibling variants (weapon/boss/build/patch)
shared the same invisible start stop.

**Fix:** opaque, readable gradient stops, with theme-aware light-theme overrides
(start `#0f172a`, **17.06:1**) and `print` / `forced-colors` fallbacks that
restore plain text, since neither can render a clipped gradient.

## Test-suite reliability

- `clusterStatusTelemetry.test.js` failed intermittently: the default 5000 ms
  budget had to cover a cold `import('discord.js')` plus two 8-node telemetry
  sweeps. `testTimeout` raised to 20000.
- `discordPresence.test.js` had a real timing race: it sampled `Date.now()`
  *before* `recordMessageActivity` stamped its own timestamp, so the 15-minute
  expiry assertion passed or failed depending on whether the two calls landed in
  the same millisecond (~1 in 6 runs). Sampling after makes it deterministic
  (10/10 stable).

## Still open (reported, not fixed — see final report)

- Dashboard auth trusts JWT `role`/`managedGuilds` claims when the Discord client
  is null or `isDummy` (standalone web), so a demotion may not take effect until
  the 7-day token expires. Fixing needs a REST-based revalidation path or a
  shorter-lived token/refresh design.
- GitHub sync: `syncTableDiffSmart` mass-delete path, pull-vs-write lost-update
  race, missing `markTableDirty` calls, and `foreign_keys=OFF` on the shared live
  handle.
- `memoryDb.js`: corruption-classifier false positives, WAL-conflict deletion in
  local-only mode, and memory-prune clock-jump risk.
- `buttons.js` mutual partner/disciple writes are two independent transactions.
- Dependency advisories: `proxy-addr` 2.0.7, `simple-git` 3.36.0, `multer` 2.2.0,
  `compression` 1.8.1, `sharp` 0.35.3, `undici` 6.28.0.
- GitHub PAT is stored in plaintext in `.github_db_store/.git/config`; rotate it
  and move credentials to a credential helper.