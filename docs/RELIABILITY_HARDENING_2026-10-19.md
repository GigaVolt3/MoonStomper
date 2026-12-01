# RELIABILITY, MEMORY & VOICE HARDENING — 2026-10-19

Scope: full-project investigation → prioritized fixes → measurement. Every claim
below is backed by a test, a live probe, or a cited line. Anything that could not
be exercised locally is listed under **NOT VERIFIED**.

Baseline before this work: **493 tests, 1 pre-existing failure**
(`clusterStatusTelemetry` timeout, network-dependent).
After: **521 tests, 49 files, 0 failures.**

---

## 1. Current architecture (as found, not as assumed)

```
Render startCommand: node src/index.js
  → dotenv + memoryDb + resourceManager            (static imports)
  → resourceManager.start()                         OOM guard live before anything else
  → startMemoryTelemetry / startPressureController / enableDiagnostics
  → initMemoryDb()                                  restore + schema        [PROFILE rank 1]
  → startDashboardServer()                          binds PORT, serves /health  [rank 2]
  → StartupScheduler phases:
      Core            (JWT check, cache managers)              dep: —
      Services        (event handlers, background DB sync)     dep: Core
      DiscordClient   (discord.js import ≈48MB RSS, command manifest)
      DiscordLogin    (handlers, login, ready → dashboard client attach)
      GuildSync       (lightweight approvals, deferred member sync)
      CacheWarm, Background (heartbeat, daily sync, auto-restart)
```

Two independent voice systems exist:
- **P2P mesh** — `beta/shared/voice.js` + coordinator `src/dashboard/routes/betaVoice.js`
  (SSE signaling + REST inbox), ≤8 peers flat mesh, tree above.
- **Bot ↔ Discord bridge** — `src/services/voiceBridge.js` (@discordjs/voice),
  opus frames relayed over an internal WS proxied at `/beta/voice/bridge`.

Memory work was already substantially complete (lazy imports, child-process
restore, `MALLOC_ARENA_MAX=2`, pressure zones). This pass did **not** rewrite it.

---

## 2. Problems found → root cause → fix

### P0 — data loss / crash on every restart

| # | Problem | Root cause | Evidence | Fix |
|---|---|---|---|---|
| 1 | **GitHub durability snapshot truncated on every deploy/restart** | Two SIGTERM handlers in one process. `server.js` registers first (during the boot import) and armed an unconditional `setTimeout(process.exit(0), 5000)` that killed the process mid-snapshot | `server.js:6424` vs `index.js:490`; the old `server.close(cb)` can never fire while SSE streams are open | Shared `globalThis.__shutdownInProgress` ownership flag; the dashboard now defers and its timer is clearable (`src/dashboard/server.js:6418-6450`) |
| 2 | **Shutdown snapshot had no time budget** | Two sequential GitHub round trips with 20–30s abort budgets cannot fit Render's ~10s SIGTERM grace, so it was always killed halfway | `index.js:468` | `SHUTDOWN_BACKUP_BUDGET_MS` (6s default) + `Promise.race` + a hard-exit backstop; every dynamic import in the handler is individually guarded so a rejection can't skip `process.exit` |
| 3 | **Truncated `memory.db` on any mid-write kill** | `fs.writeFileSync(dbPath, decompressed)` truncates the live file first | `githubDbSync.js:1975` | tmp + `renameSync` (+ copy fallback for Windows), matching the existing `p2pSync.js` pattern |
| 4 | **Any authenticated user could OOM the instance with one request** | 4 unbounded full-table materializations reachable from routes: `/api/wiki/media` (unclamped `limit`, base64 blobs), `/api/player-search` (full scan + `JSON.parse` per row), `/api/stickers` (no LIMIT, base64), `/api/user-events` (`Promise.all` over an unbounded event list, 4 DB queries each) | `server.js:4170/1904/5106/4605` | Clamped/LIMITed all four; `/api/user-events` fan-out moved to `pooledMap(..., 4)` — output order unchanged |
| 5 | **Notification IDOR** | `/api/notifications/send` took `targetUserId` verbatim from the body with no check | `notifications.js:322` | Self-only unless `owner`/`server_admin`. Any logged-in user could previously push arbitrary title/message/actions to **any Discord user ID**, rendered by the victim with the attacker's username as sender |
| 6 | **Wiki media delete had no authorization** | `requireAuth` only; `uploaded_by` written but never read | `server.js:4215` | Uploader-or-privileged, matching the sibling at `server.js:5437`. Previously any logged-in user could wipe the media library (rows + disk files) |

### P2 — voice

| # | Problem | Root cause | Evidence | Fix |
|---|---|---|---|---|
| 7 | **~1s permanently-delayed Discord audio after any single burst** | The playout ring dropped exactly one sample per overflowed sample, so occupancy reached the 1s ceiling and stayed there — producer and consumer nominally match at 48kHz, so nothing ever drained it | `bridge-worklet.js` `push()` + inline copy in `voice.js:2228` | Pull-down drift correction: whenever backlog > target (200ms), drop the **oldest** samples back to target. 12 new tests pin bounded occupancy and post-burst recovery |
| 8 | **Hard stereo dropout on every downlink hiccup** | `if (av[0] > 0 && av[1] > 0)` — one empty channel silenced **both** for a whole 128-sample render quantum | same | Per-channel availability + last-sample repeat (crude PLC) on the starved channel only |
| 9 | **Deafen did not mute the microphone** | The VAD tick checked `muted` but not `deafened`, so `toggleDeafen`'s `track.enabled = false` was undone on the next above-threshold sample (≤100ms) | `voice.js:418` | VAD returns early when deafened. This was a live privacy defect: the mic kept transmitting to every peer while deafened |
| 10 | **Bridge uplink grew without bound on a stalled socket** | `bws.send()` unconditional; `bufferedAmount` never read (0 hits in the file) | `voice.js:2397` | Shed frames above 256KB `bufferedAmount`. Previously: memory grew **and** Discord received the anchor progressively further in the past, with no path back |
| 11 | **A rejoined peer's voice was permanently missing from the Discord uplink** | `bPeerUplinkSources` early-returned on key presence and never re-read the track, so it held a dead source over the OLD track | `voice.js:2341` | Track identity stored; a changed `track.id` rewires |
| 12 | **Mesh links could never re-establish one-sidedly** | Three teardown paths re-dial only `if (peerId < remoteId)`, while the poll dials only when `!pcs.has(id)`. A high-id peer whose pc died, with a healthy low-id counterpart, **never re-dials** | `voice.js:1059/1071/1091/1523` | `ORPHAN_DIAL_MS` (6s) fallback: if a wanted neighbour still has no pc, dial anyway. Glare is already handled by the polite/impolite rollback |
| 13 | **Permanent false "down" → phantom reroutes mid-call** | `r.packetsLost` is a **cumulative** counter, fed into windows compared against **rate** thresholds (`>5` = down). 6 packets lost over an hour = permanently "down", which drove the coordinator's scoring and the migration engine — tearing down live audio paths | `voice.js:1638/1672/1737` | Converted to interval loss rate; cumulative total still shown in the table |
| 14 | **Metrics belonged to whichever stream `getStats()` returned last** | `stats.forEach` assigned plain scalars per `inbound-rtp` with no `break`; a tree-mode pc carries several | `voice.js:1626` | Proper aggregation: counts sum, jitter takes worst, concealment takes worst, speaking is a union |
| 15 | **Self-report degraded monotonically, never recovered** | `win`/`statPrev` keyed by peerId, never cleared; `rejoinPeer` mints a new id each time, and the self-report took `Math.max` over all of them with no roster filter | `voice.js:1687`, no `win.delete` anywhere | Filtered to live links; `win`/`statPrev`/`orphanSince` cleared in `closePC()`, `leave()` and `rejoinPeer()` |
| 16 | **Coordinator was fed constant zeros and a dead rejoin counter** | `upKbps: 0, downKbps: 0` hardcoded; `rejoins: rejoinTries` reset to 0 by every successful poll (1–3s) while the POST runs every ~6s | `voice.js:1702/1703/1538` | Real aggregated bandwidth; session-lifetime `joinRejoinCount` |

### P5/P6 — database, restore, websockets

| # | Problem | Fix |
|---|---|---|
| 17 | **Concurrent restores fought over `PRAGMA foreign_keys`** — 4 unguarded call sites; the first finisher re-enabled FKs inside the second's write loop | Single-flight guard returning `restore_in_progress`, released in `finally` on every exit path |
| 18 | **Partial restore reported as full success** — 22/62 tables could fail and both operator surfaces printed a green tick | `admin.js` now renders an orange PARTIAL embed listing failures; `owner.js` returns `partial: true` with the failed list |
| 19 | **Orphaned upstream socket when the browser disconnected mid-dial** — the 8s dial timer only guarded the pre-open window, so `pipeBridge` could bind a client socket that never emits `close`, leaving a 25s heartbeat resident with no reaper | `close`/`error` listeners on the request socket abort the dial, plus a destroyed-socket re-check in `open` |
| 20 | **8 of 13 voice routes had no rate limit at all** (the tree is exempt from the global `/api` limiter) | Dedicated `voiceLimiter` (180/min) with the long-lived SSE stream excluded — it is one connection per peer and has its own presence heartbeat |
| 21 | **Non-atomic spawn-ledger write** — a kill mid-write left invalid JSON, and `readSpawnLedger` swallows that into an empty Set, re-spawning every recurring event | tmp + rename |

---

## 3. Memory

Startup memory was **already** solved; this pass verified it and added no
regression.

| Phase | Before | After |
|---|---:|---:|
| bare Node runtime (T+30s) | 47 MB | 47 MB |
| + SQLite / DB restore | 61 MB | 51 MB |
| + Express dashboard | 99 MB | 101 MB |

(`scripts/memory-waterfall.mjs --wait-s 30`, two runs — the ±2 MB is run noise.)

The real memory win this pass is **attack/accident surface**, not baseline:
the four unbounded routes in P0#4 were each a single authenticated request
away from materializing an entire table — including base64 blobs — into a
512 MB container. Those are now bounded by construction.

Live steady state (`/metrics`, 42s uptime, full boot with Discord + a
62-table/40,214-row GitHub push):

```
rss 106MB · heapUsed 31MB · heapTotal 35MB · external 4MB · arrayBuffers 0MB
kernel maxRSS 246MB · handles 4 · detachedContexts 0
memoryState GREEN · overCeiling false
```

---

## 4. Voice: what actually caused the stutter

The dominant, provable cause was **#7 + #8 in the bridge downlink** — not the
network. The playout ring had no drift correction and a coupled-channel
starvation gate, so:

- one network burst pinned Discord playback ~1s late **for the rest of the
  call**, and
- any delivery gap smaller than the buffer occupancy zeroed **both** channels in
  128-sample quanta.

Both are now bounded and tested. On the mesh side, #12 (one-sided links that
never recover) and #13 (cumulative-loss-driven reroutes) explain the "it keeps
reconnecting for no reason" class of complaint.

**Deliberately not changed:** the WebRTC mesh playout path is `srcObject`-driven
(`<audio>` + `MediaStreamAudioSourceNode`), which is the correct mechanism — no
manual scheduling, no drift accumulator. It was left alone.

---

## 5. Observability

`/metrics` now returns two new blocks (verified live):

```json
"eventLoop": { "lagMs": 28, "zone": "high", "queueLength": 0, "cpuPercent": 0, "rssMb": 105 },
"voice": { "available": true, "bindings": [] }
```

- **eventLoop.lagMs** answers "was that freeze us?" — realtime frames stall when
  the loop is blocked, and that is invisible in memory numbers. `cpuPercent` is
  included because a GC pause and a saturated 0.1-CPU host look identical from
  the client.
- **voice.bindings** reports per-guild `status`, `closeCode`, `reason`,
  `recoveryAttempts`, `rebuilding`, `mediaReady`, `recvStreams` and
  `speakingUsers`, so "voice is broken" becomes "voice is stuck in `signalling`
  with 3 recovery attempts" or "media not ready". `available:false`
  distinguishes "bridge never loaded" from "bridge wedged". The import stays
  lazy — a test asserts `@discordjs/voice` is never imported at module scope.

---

## 6. Verification evidence

| Claim | How verified |
|---|---|
| Worklet ring no longer pins at the ceiling | `src/services/bridgeWorklet.test.js` — 12 tests incl. steady-state flatness over 500 cycles, per-channel starvation, and **inline-blob parity** with the static file |
| `fetchWithTimeout` deadline now fires | `src/utils/modelRouter.timeout.test.js` — 6 tests incl. the exact regression (caller-supplied signal) and listener accumulation |
| Shutdown contract, atomic DB write, restore single-flight, metrics additions | `src/shutdown.contract.test.js` — 10 tests asserting against the real source bodies |
| Whole suite | **521 passed / 49 files / 0 failures** (was 492 + 1 failure) |
| End-to-end boot | Full `node src/index.js` run: Discord login, 62-table push, `/health` → `"status":"ok","discord":true`, `/metrics` → new fields present |
| Startup memory | `memory-waterfall.mjs`, before/after table above |

A `node --check` pass over every edited file caught one real defect mid-work: a
backtick inside a comment in `voice.js` **broke the inline worklet template
literal**, which would have thrown at bridge setup. Fixed and re-verified.

**Stability of the suite:** 9 consecutive clean full runs (49 files / 521 tests)
after the live-boot test completed. One earlier run showed 520/521 — that run
executed concurrently with the live `node src/index.js` boot, contending for
port 9303 and the same SQLite files. The failing test class is the
network/timeout-dependent `clusterStatusTelemetry`, which was **already failing
before any change was made** (that is the 1 pre-existing failure in the
baseline). Not reproduced in isolation; treat as environment contention, not a
regression, but flag it: `clusterStatusTelemetry.test.js` has a 5s timeout that
is tight for a test that fans out `fetch` across nodes.

---

## 7. NOT VERIFIED — needs Render / production

1. **Real voice quality.** The worklet is browser code; the ring logic is proven
   by simulation, not by listening. Needs a real bridge session: burst the
   uplink, confirm audio returns to ~200ms rather than staying at 1s, and that a
   downlink gap no longer produces stereo silence.
2. **Shutdown under real SIGTERM.** The 5s-truncation fix is verified by source
   contract + live boot, not by an actual Render SIGTERM. Deploy and confirm the
   log shows `👋 Graceful shutdown complete.` (not a forced exit) and that
   `memory.db` is intact afterwards.
3. **`/metrics` voice block with a live bridge.** Verified as `available:true,
   bindings:[]` — no voice channel was bound during the test. Needs a guild with
   the bot in VC.
4. **O(1)-hop SSE vs the new voice limiter.** 180 req/min is far above a healthy
   client (~40/min), but confirm under a real 32-peer room that nobody gets
   429s.
5. **Event-loop lag under genuine load.** `lagMs: 28` at idle says nothing about
   behaviour during a 200-user benchmark. Run `npm run memory:bench:stress` and
   read `eventLoop.lagMs` from the same window.
6. **Deliberately NOT fixed (flagged, needs a design decision):**
   - **Deletes never propagate between instances.** `sync_tombstones` exists
     only as a dead sort key (`githubDbSync.js:1789`); restore is pure
     `INSERT OR REPLACE`, so a row deleted on one instance **resurrects** on
     every peer. A correct fix needs a tombstone table written by every delete
     path — a schema + write-path change across many modules, not a safe drop-in.
   - **libsql sync on a 24h default cadence** (`memoryDb.js:791`); loss window
     depends entirely on whether `TURSO_SYNC_INTERVAL_MS` /
     `TURSO_PER_WRITE_SYNC` are set in the Render environment.
   - **`render.yaml` is not applied in production** (service was created from
     the dashboard). The file is kept in sync so a blueprint migration does not
     regress `MALLOC_ARENA_MAX` etc.
   - **`@img/sharp-linux-x64` ^0.33.4 vs `sharp` ^0.35.3** version skew in
     `optionalDependencies`; check a Render build log for the sharp ABI warning.