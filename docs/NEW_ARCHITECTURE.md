# NEW ARCHITECTURE — Resource-Constrained Multi-Instance System Design

**Project:** MoonStomper (Where Winds Meet Discord Bot & Web Dashboard)  
**Target Environment:** 512 MB RAM Containers on Render  
**Topology:** 6 Render Web Services (Render 1 Primary -> Render 2..6 Failover) + Local Dev  
**Authoritative Date:** 2026-11-22  

---

## 1. Architectural Blueprint

The redesigned architecture achieves high performance and reliability under severe 512 MB resource constraints by enforcing strict role segregation, single-writer state consistency, and zero-workload standby lifecycles.

```
                              [ Incoming Web / Discord Traffic ]
                                               |
                   +---------------------------+---------------------------+
                   |                                                       |
        [ Discord Gateway Events ]                               [ Web Visitors & APIs ]
                   |                                                       |
         (Primary Node Only)                                               |
                   |                                                       |
                   v                                                       v
     +---------------------------+                           +---------------------------+
     |     ACTIVE PRIMARY        |                           |     STANDBY NODES (2..6)  |
     |   (moonstomper, Pri 1)    |                           |  (moonstomper2..6, Pri 2) |
     |                           |                           |                           |
     | • Full Discord.js Client  |                           | • Ultra-Lean Web Server   |
     | • 20 Slash Commands       |                           | • 302 Redirect to Primary |
     | • Voice Bridge & Presence |                           | • Render /health Endpoint |
     | • AI Pipelines & Critics  |                           | • Zero Gateway Connection |
     | • Priority Git DB Sync    |                           | • Zero Member Caching     |
     | • Event Schedulers        |                           | • Zero Scheduled Jobs     |
     | • SQLite DB (Source)      |                           | • Standby Watchdog Only   |
     |                           |                           |                           |
     | Steady RSS: 150 – 210 MB  |                           | Steady RSS: 65 – 85 MB    |
     +---------------------------+                           +---------------------------+
                   |                                                       ^
                   |               [ Failover Promotion Trigger ]          |
                   +-------------------------------------------------------+
                                (Primary Down / Bandwidth Exhausted)
```

---

## 2. Component Responsibilities & Boundaries

### 2.1 Active Primary Node
- **Role:** Sole cluster writer, sole Discord gateway session, and primary dashboard host.
- **Responsibilities:**
  1. **Discord Gateway:** Maintains the sole active WebSocket connection to Discord Gateway. Handles `messageCreate` (AI chatter), `interactionCreate` (slash commands, buttons, modals), `voiceStateUpdate`, and `presenceUpdate`.
  2. **Database Authority:** Serves read/write operations against `src/database/memory.db`.
  3. **Background Schedulers:** Runs event sync, member thread sync, daily maintenance, and auto-restart timer.
  4. **GitHub Smart-HTTP Sync:** Executes 30-second priority sync and 4-hour full backup commits to GitHub.
  5. **Render Lifecycle Management:** When monthly egress reaches 95% (~4,864 MB), invokes Render REST API to unsuspend the next staging node (Priority $N+1$).

### 2.2 Standby Nodes (Render 2..6)
- **Role:** Dormant failover mirrors and HTTP health/status endpoints.
- **Enforced Guarantees:**
  1. **Zero Gateway Connections:** Standby nodes do not connect to the Discord Gateway. This avoids double-handling, avoids 40060 interaction ack conflicts, and saves ~40-60 MB of RAM per standby node.
  2. **Zero Member Caching:** Phase 5 guild member fetches (`guild.members.fetch({ limit: 200 })`) are bypassed on standby nodes.
  3. **Zero Scheduled Writes:** Schedulers (background thinking, bot dreams, AFK maintenance, daily sync) are dormant.
  4. **Traffic Forwarding:** Web visits to standby nodes issue automatic 302 redirects (or interstitials) to the active Primary's URL.
  5. **Failover Watchdog:** Standby nodes monitor Primary health via Render REST API and peer `/health` probes. If Primary is dead, the highest-priority standby promotes itself to ACTIVE.

---

## 3. Database Design & Bounded Data Lifecycle

### 3.1 SQLite WAL Architecture
All persistent state resides in SQLite (`src/database/memory.db`) operating under Write-Ahead Logging (WAL) mode:
- Single writer, multiple concurrent readers without lock contention.
- Page cache size pinned at 2 MB (`PRAGMA cache_size = -2048`).
- WAL checkpoints enforced every 200 pages (`PRAGMA wal_autocheckpoint = 200`) and truncated on exit.
- `temp_store = FILE` prevents memory explosion during unbounded `ORDER BY` and `GROUP BY` queries.

### 3.2 The Sanitized Notification Architecture
The root cause of database bloat (39,740 rows / 40.8 MB JSON) is permanently solved:
1. **Sanitized Baseline:** Generic chat messages are pruned. Genuine notifications (mentions, replies, announcements, DMs) are preserved.
2. **Strict History Bounding:**
   - Default retention window: 14 days (`NOTIF_MAX_AGE_DAYS=14`).
   - Per-user notification limit: 100 rows (`NOTIF_KEEP_PER_USER=100`).
   - Generic message category notifications older than 7 days are automatically pruned during startup and hourly maintenance.
3. **Storage Impact:**
   - Total database file size reduced from **40.77 MB to 2.23 MB (94.5% reduction)**.
   - GitHub sync JSON file reduced from **38.96 MB to 0.15 MB (99.6% reduction)**.
   - Startup restore duration reduced from **1,054 ms to 10 ms (105x faster)**.

---

## 4. Multi-Instance Coordination & Failover Mechanics

### 4.1 Topology & Role Assignment
The failover chain is baked into the code (`DEFAULT_INSTANCES`):
```
Render 1 (moonstomper, Pri 1) -> Render 2 (moonstomper2, Pri 2) -> ... -> Render 6 (Pri 6) -> Local (Pri 100)
```
Each node determines its role from `INSTANCE_PRIORITY`:
- `INSTANCE_PRIORITY = 1` -> Defaults to PRIMARY.
- `INSTANCE_PRIORITY = 2..6` -> Defaults to STANDBY.

### 4.2 Two-Tier Failover Detection
To prevent Discord REST rate-limiting, failover detection uses a two-tier strategy:
1. **Tier 1 (Render API Cloud Gate):** Standby nodes check the Render API (`getRenderServiceHealth()`). If Render confirms the Primary service is healthy and active, standby nodes **completely bypass Discord message fetching**, saving 12 Discord API calls every 30 seconds.
2. **Tier 2 (Discord Channel Fallback):** If Render API is unconfigured or reports the Primary suspended, standby nodes inspect the `#bot-sync-status` channel for heartbeats. If Primary's heartbeat is older than 90 seconds, takeover proceeds.

### 4.3 Promotion & Demotion Lifecycle
- **On Promotion to ACTIVE:**
  1. Standby node logs: `[SyncManager] Higher-priority heartbeats lost. Activating.`
  2. Executes `startDbSyncSchedulers()`.
  3. Pulls latest state from GitHub via `restoreFromGithubStructured()`.
  4. Initializes Discord client and connects to Discord Gateway.
  5. Commits pinned cluster status in `#bot-sync-status`.
- **On Demotion to STANDBY:**
  1. Destroys gateway WebSocket session.
  2. Stops DB sync schedulers and worker prewarm loops.
  3. Evicts guild member and voice caches.
  4. Returns to lean ~75 MB standby footprint.

---

## 5. Memory Management & OOM Defense Strategy

### 5.1 Defense-in-Depth Allocator Settings

```
+--------------------------------------------------------------------------+
|                       CONTAINER BOUNDARY: 512 MB                         |
|                                                                          |
|  +--------------------------------------------------+  +--------------+  |
|  |                 ENGINEERING BUDGET               |  | OS & KERNEL  |  |
|  |                   (450 MB RSS)                   |  |    MARGIN    |  |
|  |                                                  |  |   (62 MB)    |  |
|  |  +---------------------+  +-------------------+  |  | - Page Cache |  |
|  |  |   V8 OLD SPACE      |  |  NATIVE CONSUMERS |  |  | - Sockets    |  |
|  |  |    (MAX 256 MB)     |  |   (MAX 194 MB)    |  |  | - TCP stack  |  |
|  |  |                     |  | - SQLite Cache    |  |  +--------------+  |
|  |  | - JS Heap           |  | - Sharp / libvips |  |                    |
|  |  | - Object Graphs     |  | - Tesseract WASM  |  |                    |
|  |  | - Express State     |  | - glibc Arenas (2)|  |                    |
|  |  +---------------------+  +-------------------+  |                    |
|  +--------------------------------------------------+                    |
+--------------------------------------------------------------------------+
```

### 5.2 Dynamic Memory Pressure States
The memory pressure controller (`src/utils/memoryPressure.js`) samples RSS every 5 seconds against the 450 MB engineering ceiling:

| Zone | RSS Range | Policy Enforced |
|---|---|---|
| **GREEN** | < 270 MB (<60%) | Full operation, pre-warming allowed. |
| **YELLOW** | 270 – 324 MB (60–72%) | Slow cache growth, throttle background concurrency. |
| **ORANGE** | 324 – 382 MB (72–85%) | Halt OCR, image processing, and non-essential warming. |
| **RED** | 382 – 423 MB (85–94%) | Flush in-memory Turso and DB LRU caches, drop ephemeral buffers. |
| **CRITICAL** | $\ge$ 423 MB ($\ge$94%) | Refuse non-essential operations. |
| **OOM GUARD** | $\ge$ 450 MB | Trigger graceful traced exit (`code 70`) so orchestrator restarts. |

---

## 6. Groq AI & Request Queue Management

1. **Key Pool Distribution:** API keys contributed by guild members are stored encrypted in `contributed_keys`.
2. **Rate Limit Sharding:** Groq enforces independent TPM/RPM pools per model. Requests cascade through `TEXT_MODEL_CHAIN` (`openai/gpt-oss-20b` -> `qwen/qwen3.6-27b` -> `openai/gpt-oss-120b` -> `groq/compound-mini`).
3. **Concurrency Semaphore:** Request semaphores prevent concurrent request stampedes from saturating provider limits.
4. **Context Truncation:** Conversation histories are capped at 15 turns and token estimates are budgeted to 60% of model TPM.

---

## 7. Media & OCR Isolation

1. **Sharp:** Operations tuned via `sharp.cache(false)` and `sharp.concurrency(1)`. Native memory buffers are freed immediately after image generation or resizing.
2. **Tesseract OCR:** Workers are created on-demand for OCR passes and **guaranteed terminated in a `finally` block** via `worker.terminate()`. This ensures the WASM linear heap is released back to the operating system rather than permanently bloating process RSS.
