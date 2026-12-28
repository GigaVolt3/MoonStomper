# MoonStomper Discord Bot — Technical Documentation

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture](#2-architecture)
3. [Directory Structure](#3-directory-structure)
4. [Environment Variables](#4-environment-variables)
5. [Dependencies](#5-dependencies)
6. [Startup & Deployment](#6-startup--deployment)
7. [Database Architecture](#7-database-architecture)
8. [Discord Commands](#8-discord-commands)
9. [Event Handlers](#9-event-handlers)
10. [Interaction Handlers](#10-interaction-handlers)
11. [AI/LLM System](#11-aillm-system)
12. [Web Dashboard](#12-web-dashboard)
13. [Security Architecture](#13-security-architecture)
14. [Failover & Sync](#14-failover--sync)
15. [Technology Deep Dive](#15-technology-deep-dive)

---

## 1. Project Overview

**MoonStomper** is a Discord bot built for the game *Where Winds Meet* (Wuxia MMORPG). It is a single-process Node.js application combining:

- **Wanderer Nameplate/Profile system** for guild members
- **AI chatbot** powered by Groq's LLM API with 8-model cascade
- **Web dashboard** with wiki, event management, and admin tools
- **SQLite + GitHub Repository** database backend with 4-hour automated cloud synchronization

| Property | Value |
|----------|-------|
| Runtime | Node.js 22.12.x (pinned: `engines`, `.nvmrc`, CI, Render) |
| Module System | ES Modules (`"type": "module"`) |
| Primary Entry | `src/index.js` (bot + dashboard, single process) |
| Alternate Entries | `src/bot.js` bot-only (`npm run start:bot`), `src/web.js` web-only (`npm run start:web`) |
| Dashboard URL | `https://moonstomper.onrender.com` |
| Dashboard Port | `9303` |

---

## 2. Architecture

```
+-------------------------------------------------------------+
|              Single Node.js Process (src/index.js)           |
|  +------------------+       +------------------+             |
|  |  Discord.js       |       |  Express v5       |            |
|  |  Client           |       |  Server           |            |
|  |                   |       |                   |            |
|  |  +-------------+  |       |  +-------------+  |            |
|  |  | Command     |  |       |  | REST API    |  |            |
|  |  | Router      |  |       |  | + WebSocket |  |            |
|  |  +------+------+  |       |  +------+------+  |            |
|  |         |         |       |         |         |            |
|  |  +------+------+  |       |  +------+------+  |            |
|  |  | AI/LLM      |  |       |  | botBridge   |  |            |
|  |  | Pipeline    |  |       |  | eventBus    |  |            |
|  |  +------+------+  |       |  +------+------+  |            |
|  +--------+---------+       +--------+---------+             |
|           |                          |                        |
|  +--------+--------------------------+--------+              |
|  |         SQLite Database                          |              |
|  |  memory.db                                       |              |
|  |  (SQLite local engine + GitHub DB repository)|              |
|  +----------------------------------------------+              |
+-------------------------------------------------------------+
```

### Process Communication
- Bot <-> Web communicate in-process via `botBridge.js` (control) and `eventBus.js` (pub/sub)
- WebSocket for live dashboard updates
- (`src/bot.js` / `src/web.js` split entries remain for local development only.)

---

## 3. Directory Structure

```
MoonStomper/
|-- .env                          # Environment variables (secrets; template in .env.example)
|-- .gitignore
|-- package.json                  # Scripts, dependencies, Node 22.12.x pin
|-- render.yaml                   # Render deployment (node src/index.js)
|
|-- src/
|   |-- index.js                  # Primary entry: bot + dashboard, phased startup
|   |-- bot.js                    # Standalone bot entry (npm run start:bot)
|   |-- web.js                    # Web-only entry (1s delay, then web-core.js)
|   |-- web-core.js               # Web process init (dummy Discord client)
|   |-- register-commands.js      # Slash command registration from commands/manifest.json
|   |
|   |-- commands/                 # Slash commands: one module each + manifest.json
|   |-- events/                   # Gateway events: message, interaction, guild, dashboard
|   |-- interactions/             # Buttons, selects, modals, event interactions
|   |-- services/                 # Domain services: messaging, notifications, voice bridge, presence, ...
|   |-- utils/                    # Shared helpers: AI pipeline, sync, memory, crypto, metrics, ...
|   |-- database/                 # libsql engine, repositories, schema migrations, GitHub persistence
|   |-- dashboard/
|   |   |-- server.js             # Express bootstrap: middleware order, inline routes, WebSocket, static
|   |   |-- routes/               # Extracted route modules (registerXRoutes(app, deps) pattern)
|   |   |-- middleware/           # Dashboard auth and app auth
|   |   `-- public/               # SPA frontend: app shell, wiki, chat, tournaments, roster
|   `-- workers/                  # Image worker pool (sharp)
|
|-- moonstomper_app/              # Flutter client (Android / desktop)
|-- beta/                         # Beta shell clients: PC (Tauri 2 + WebView2) and mobile (Capacitor)
|-- cloudflare-worker/            # Release/update gateway worker
|-- eval/                         # AI evaluation harness
|-- scripts/                      # Build, release, memory and capacity tooling
`-- docs/                         # Architecture, research, feature docs; reports/ and archive/ hold history
```

---

## 4. Environment Variables

| Variable | Purpose | Security |
|----------|---------|----------|
| `BOT_ROLE` | Instance role: `SECONDARY` or `PRIMARY` | -- |
| `DEV_MODE` | Development mode toggle | -- |
| `THREE_MODEL_PIPELINE` | Enable 3-model pipeline | -- |
| `DISCORD_CLIENT_ID` | Discord application ID | -- |
| `DISCORD_CLIENT_SECRET` | Discord OAuth2 secret | **CRITICAL** |
| `DISCORD_TOKEN` | Bot authentication token | **CRITICAL** |
| `DISCORD_TEST_GUILD_ID` | Test guild ID | -- |
| `GROQ_API_KEY` | Primary Groq API key | **CRITICAL** |
| `ENCRYPTION_SECRET` | AES-256-GCM key for API key encryption | **CRITICAL** |
| `GROQ_MODEL` | Primary text model: `llama-3.1-8b-instant` | -- |
| `GROQ_MODEL_F1`-`F7` | 7 fallback models | -- |
| `GROQ_VISION_MODEL` | Vision: `meta-llama/llama-4-scout-17b-16e-instruct` | -- |
| `GROQ_AUDIO_MODEL` | STT: `whisper-large-v3-turbo` | -- |
| `GROQ_AUDIO_FALLBACK` | STT fallback: `whisper-large-v3` | -- |
| `SYNC_ENCRYPTION_KEY` | AES-256-GCM key for sync payloads | **CRITICAL** |
| `TURSO_MEMORY_DATABASE_URL` | Turso memory DB URL | -- |
| `TURSO_MEMORY_AUTH_TOKEN` | Turso memory auth token | **CRITICAL** |
| `DASHBOARD_PORT` | Web dashboard port: `9303` | -- |
| `DASHBOARD_URL` | Public dashboard URL | -- |
| `JWT_SECRET` | JWT signing secret | **CRITICAL** |
| `BOT_OWNER_ID` | Bot owner Discord ID | -- |
| `MOONSTOMPER_APP_DB` | Override the app-chat SQLite database path | -- |
| `GITHUB_DB_REPO` | Private backup repo (`owner/repo`) for DB snapshots and media | -- |
| `GITHUB_DB_TOKEN` | GitHub token with contents/release write access to the backup repo | **CRITICAL** |
| `APP_CHAT_BACKUP_KEY` | 64-char hex key or passphrase for AES-256-GCM app-chat snapshots | **CRITICAL** |

GitHub persistence covers every project SQLite database: `memory.db`/`memory.web.db`
(all structured tables, including events, tournaments, and wiki), the
`beta-chat.db` sidecar, and `app-chat.db` (encrypted GitHub Release assets).
Web and bot replicas pull the GitHub snapshot before pushing local changes, so a
fresh/stale web replica cannot overwrite tournament results with empty tables.

---

## 5. Dependencies

### Production

Versions live in `package.json` (single source of truth).

| Package | Purpose |
|---------|---------|
| `discord.js` | Discord API framework |
| `@discordjs/voice` | Voice channel support |
| `simple-git` | Git Smart HTTP database sync |
| `libsql` | SQLite-compatible embedded DB |
| `express` | Web server |
| `express-rate-limit` | API rate limiting |
| `cookie-parser` | Cookie parsing |
| `jsonwebtoken` | JWT auth |
| `ws` | WebSocket |
| `multer` | File uploads |
| `sharp` | SVG->PNG media processing |
| `dotenv` | Env loading |
| `lru-cache` | In-memory caching |

HTTP compression is implemented in `src/utils/compression.js`.

### Dev

| Package | Purpose |
|---------|---------|
| `eslint` | Linting |
| `@eslint/js` | ESLint config |
| `globals` | ESLint global sets |
| `vitest` | Test runner |

---

## 6. Startup & Deployment

### First start from a fresh clone

1. Install Node 22.12 (`.nvmrc`) and run `npm ci`.
2. Copy `.env.example` to `.env`. Fill in at least `DISCORD_TOKEN`,
   `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `JWT_SECRET`,
   `ENCRYPTION_SECRET`, `BOT_OWNER_ID` and `GROQ_API_KEY`.
3. Register the slash commands once: `npm run register`.
4. Start bot and website together: `npm start`. Website only: `npm run dev`
   (port 9303).

The databases are created on the first start. Run `npm run verify` before you
push; CI runs the same checks. For the Android and Windows app, install Flutter
3.41.9 and run `flutter pub get` in `moonstomper_app/`. A Windows build also needs
`nuget.exe` on the PATH.

### Production (Render 512MB — single process)

```bash
npm start
```

`render.yaml` pins this configuration: `startCommand: node src/index.js`,
`NODE_OPTIONS=--max-old-space-size=256`, health check `/health`. Restarts are
handled by the orchestrator (the app exits, Render starts a fresh instance).
No process manager is used or required.

Native modules must match the Node ABI, so the runtime is pinned to **22.12.x**
in one place per consumer: `package.json` `engines`, `.nvmrc`, the CI `verify`
job and `render.yaml` `NODE_VERSION=22.12.0`. Do not widen one without the
others.

A version tag (`v1.2.3`) starts `.github/workflows/release.yml`. It runs the
checks, builds the Android APK and the Windows installer with their update
packages, and publishes them only when everything passed.

### Phased Startup Sequence

```
Phase 1 (Core)        -> JWT validation, memory DB init, cache registration
Phase 2 (Services)    -> Event handler imports, GitHub DB sync
Phase 3 (Client)      -> Discord client creation, command registration
Phase 4 (Login)       -> Event handlers, login, sync manager start
Phase 5 (GuildSync)   -> Lightweight guild approval registration
Phase 6 (CacheWarm)   -> Send pending welcome/IGN DMs
Phase 7 (Background)  -> Heartbeat intervals, 4-hour GitHub DB sync
```

### Graceful Shutdown

Handles: `SIGINT`, `SIGTERM`, `SIGHUP`, `SIGBREAK`

1. Stops all schedulers, clears intervals
2. Executes GitHub DB backup
3. Sets status channels offline
4. Destroys Discord client, closes databases

---

## 7. Database Architecture

### Database 1: `memory.db` (Profile + Memory + Wiki)

| Table | Purpose |
|-------|---------|
| `profiles` | User profiles (JSON: loadout, inner_ways, sect, vacation, relationships) |
| `guild_approvals` | Server approval status (pending/approved/blocked) |
| `guild_configs` | Per-guild settings (leave_channel_id) |
| `system_stats` | Bot state (maintenance_mode, db_engine) |
| `user_memories` | AI memory facts per user |
| `user_personality` | Per-user communication style |
| `chat_history` | Conversation history (rolling buffer) |
| `image_descriptions` | Cached image analysis |
| `command_history` | Command execution metrics |
| `active_member_threads` | Active member thread mappings |
| `contributed_keys` | Community API keys (encrypted) |
| `key_token_usage` | Per-key token usage |
| `guide_pages` | Wiki page content |
| `guide_changes` | Wiki edit proposals |
| `guide_versions` | Wiki version history |
| `guide_contributors` | Wiki contributor stats |
| `wiki_categories` | Wiki categories |
| `wiki_comments` | Wiki comments |
| `wiki_page_locks` | Wiki editing locks |
| `wiki_user_roles` | Wiki permission roles |
| `wiki_media` | Uploaded media library |
| `events` | Guild events |
| `event_participants` | Event signups |
| `event_templates` | Saved event templates |

### Caching Strategy

- **Profile reads:** LRU cache (500 entries, 10 min TTL)
- **Database reads:** SQLite WAL mode + LRU cache (500 entries, 5 min TTL)
- **Memory pressure:** Caches cleared on high/emergency CPU/RAM zones
- **WAL contention:** Mitigated by 1s web delay + `dbLock.js` promise-based lock

---

## 8. Discord Commands

### Slash Commands

| Command | File | Description |
|---------|------|-------------|
| `/profile` | `commands/profile.js` | View/edit Wanderer Nameplate |
| `/admin` | `commands/admin.js` | Leader panel (settings, sync, toggles) |
| `/help` | `commands/help.js` | Context-aware help embed |
| `/vacation` | `commands/vacation.js` | File Leave of Absence |
| `/lookup` | `commands/lookup.js` | Search members by filters |
| `/stats` | `commands/stats.js` | Guild-wide statistics |
| `/invite vc` | `commands/invite.js` | DM active players to join VC |
| `/key` | `commands/key.js` | API key contribution panel |
| `/status` | `commands/status.js` | AI network health display |
| `/register` | `commands/register.js` | Server registration request |
| `/server` | `commands/server.js` | Bot owner server management |
| `/playercard` | `commands/playercard.js` | IGN-based player lookup |
| `/wiki` | `commands/wiki.js` | Wiki link embed |
| `/mystats` | `commands/mystats.js` | Personal usage stats |
| `/memories` | `commands/memories.js` | View AI memory about you |
| `/event` | `commands/event.js` | Event creation wizard |
| `/giveaway` | `commands/giveaway.js` | Giveaway creation and entry buttons |
| `/tournament` | `commands/tournament.js` | Tournament setup and bracket management |
| `/cluster` | `commands/cluster.js` | Cluster telemetry and Render API status (owner) |
| `/set` | `commands/set.js` | Integration settings (voice bridge channel, ...) |

---

## 9. Event Handlers

### Discord Events

| Event | File | Description |
|-------|------|-------------|
| `messageCreate` | `events/messageCreate.js` | AI chat handler -- processes messages through LLM pipeline |
| `interactionCreate` | `events/interactionCreate.js` | Central router for all interactions |
| `guildCreate` | `events/guildEvents.js` | Auto-registers new guilds |
| `guildMemberAdd` | `events/guildEvents.js` | Welcome nameplate DM |
| `guildMemberRemove` | `events/guildEvents.js` | Cleanup relationships/threads |
| `guildMemberUpdate` | `events/guildEvents.js` | Sync name/role changes |
| `dashboardEvents` | `events/dashboardEvents.js` | Dashboard settings updates |

### Message Processing Pipeline

```
User Message
    |
    v
Dedup Check (recent messages)
    |
    v
Guild Approval Check
    |
    v
Message Classification (simple/complex/extreme)
    |
    v
LLM Chain (model cascade routing)
    |
    v
Memory Extraction (background)
    |
    v
Personality Update (background)
    |
    v
Reply to User
```

---

## 10. Interaction Handlers

### Buttons (`interactions/buttons.js`)

| Prefix | Purpose |
|--------|---------|
| `btn_dm_*` | DM verification (partner/disciple requests) |
| `btn_vacation_*` | Vacation management (submit, return, extend) |
| `btn_profile_*` | Profile customization (IGN, loadout, inner ways) |
| `btn_key_*` | API key contribution |
| `btn_admin_*` | Admin operations |
| `btn_owner_*` | Bot owner operations |
| `btn_help_*` | Help system |
| `btn_return_leave_*` | Return from leave |
| `btn_edit_game_username_*` | IGN editing |

### Select Menus (`interactions/selects.js`)

| Prefix | Purpose |
|--------|---------|
| `select_vacation_duration_*` | Vacation duration |
| `select_weapons_*` | Weapon loadout |
| `select_inner_way_*` | Skill slot assignment |
| `select_relationship_*` | Partner/disciple |
| `select_lookup_result_*` | Member lookup result |
| `select_owner_manage_server` | Server management |
| `event_wizard_*` | Event creation |
| `event_signup_*` | Event participation |

### Modals (`interactions/modals.js`)

| Prefix | Purpose |
|--------|---------|
| `modal_game_username_*` | IGN entry |
| `modal_profile_bio_*` | Bio editing |
| `modal_vacation_*` | Vacation reason |
| `modal_leave_*` | Leave reason |
| `modal_*_extend_*` | Vacation extension |

---

## 11. AI/LLM System

### 8-Model Groq Cascade

```
Primary:  llama-3.1-8b-instant (fastest, highest daily quota)
    | rate limit/error
Fallback 1: qwen/qwen3-32b (highest RPM)
    |
Fallback 2: llama-3.3-70b-versatile (best reasoning)
    |
Fallback 3: openai/gpt-oss-120b
    |
Fallback 4: openai/gpt-oss-20b
    |
Fallback 5: groq/compound-mini (compound routing)
    |
Fallback 6: groq/compound
    |
Fallback 7: allam-2-7b (last resort)
```

### Specialized Models

| Task | Model |
|------|-------|
| Vision | `meta-llama/llama-4-scout-17b-16e-instruct` |
| Audio STT | `whisper-large-v3-turbo` (fallback: `whisper-large-v3`) |
| Memory Extraction | `allam-2-7b` |
| Image Generation | Cloudflare Workers AI (`@cf/stabilityai/stable-diffusion-xl-base-1.0`) |

### Key AI Features

- **Message Classification:** Routes to appropriate model based on complexity
- **Community Key Pool:** Users contribute Groq API keys (AES-256-GCM encrypted)
- **Key Rotation:** Automatic cycling on rate limit
- **Background Thinking:** Queue-based memory extraction
- **Bot Dreams:** Nightly memory consolidation and deduplication
- **3-Model Pipeline:** Optional architect/critic/finalizer multi-pass
- **Critic Passes:** Multi-model debate mode

---

## 12. Web Dashboard

**Server:** Express v5 (`src/dashboard/server.js`, with route modules under `src/dashboard/routes/`)

### Features

- **SPA Frontend:** `src/dashboard/public/`
- **Wiki System:** Pages, categories, version history, comments, roles, media
- **Event Management:** Create/manage events with templates
- **Admin Panel:** Guild approvals, module toggles, DB mode
- **Live Console:** WebSocket-streamed process logs
- **Owner Panel:** Server management, restart, command reload
- **File Uploads:** Multer-based handling
- **API Rate Limiting:** Express-rate-limit middleware

### API Routes

| Category | Routes |
|----------|--------|
| Auth | `/api/auth/discord`, `/api/auth/callback`, `/api/auth/me` |
| Profile | `/api/profile`, `/api/profiles` |
| Guild | `/api/guilds`, `/api/guild/:id/config` |
| Admin | `/api/admin/*` |
| Owner | `/api/owner/*` |
| Wiki | `/api/wiki/*` |
| Events | `/api/events/*` |
| Keys | `/api/keys/*` |
| System | `/api/system/*` |

### Authentication Flow

```
Discord OAuth2 -> JWT Token (7-day expiry) -> httpOnly secure cookie
```

---

## 13. Security Architecture

### Authentication Layers

1. **Discord OAuth2** -> JWT (7-day expiry, httpOnly secure cookie)
2. **Role-Based Access:** `owner` -> `server_admin` -> `user`
3. **Wiki Roles:** `viewer` -> `contributor` -> `trusted_editor` -> `moderator` -> `admin`
4. **Live Discord Cache** for admin checks (5-minute LRU)

### Encryption

- **AES-256-GCM** for contributed API keys at rest
- **AES-256-GCM** for sync payload encryption
- **Storage Format:** `<iv_hex>:<authTag_hex>:<ciphertext_hex>`

### Guild Approval System

```
New Guild -> "pending" -> Bot Owner Approves -> "approved"
                              |
                              +-> Denies -> "blocked"
```

Per-guild module toggles: nameplate, AI

---

## 14. Failover & Sync

### Cluster Failover — Render 1..6 + local (`utils/instanceRegistry.js` + `utils/syncManager.js`)

Six Render instances (priorities 1..6) plus a local node (priority 100) run the same codebase in a priority chain. All share the same bot token and synchronize with the GitHub Database repository.

**Cluster config — only ONE env var is required, per host:**
```
INSTANCE_PRIORITY=1   # 1..6 = Render, 100 = Local
```
The chain itself is baked into the code (`DEFAULT_INSTANCES`: Render 1..6 → Local), so no shared env var is needed. `INSTANCE_PRIORITY` is the single source of truth: it identifies the node (first chain entry with that priority), sets the bot election role, and sets the GitHub Database sync cadence (full 2-way sync default 24 hours — `GITHUB_DB_SYNC_INTERVAL_MS` overrides). `INSTANCES` (same value on all instances), `INSTANCE_ID`, and `BOT_ROLE` are optional overrides:
```
INSTANCES=moonstomper:1:https://moonstomper.onrender.com|moonstomper2:2:https://moonstomper2.onrender.com|local:100:
INSTANCE_ID=moonstomper
```
Setting `INSTANCES` to an explicit empty value opts out of the cluster (legacy lone-primary mode) and prints a loud boot warning.

**Bot election (only one Discord gateway ACTIVE at a time):**
- Role from `BOT_ROLE` or `INSTANCE_PRIORITY` (1=PRIMARY, 2=SECONDARY, 3..100=TERTIARY).
- Every instance maintains ONE pinned, tagged heartbeat message (`<ROLE>_HEARTBEAT:<instance>:` e.g. `TERTIARY_HEARTBEAT:moonstomper3:`) in a private `#bot-sync-status` channel and watches for fresh heartbeats from EVERY other instance. The message is edited in place every 30s, so the channel stays quiet instead of filling with delete+send spam.
- Any fresh foreign heartbeat → demote to STANDBY (no double-ack / 40060). Heartbeats stale >90s (or explicit `BACKUP_STATUS: STANDBY:<instance>:` release ack) → ACTIVE + pinned `CLUSTER_LEADER` message + activation callback.
- Backups wait a 90s grace period before first activation on an empty channel (prevents all-instances-ACTIVE race at cold boot).

**Smart links:** link generation goes through `getCachedPrimaryUrl()` — bot embeds carry the highest-priority ALIVE instance (Render 1 while healthy, next Render node on failover, flip back automatically on recovery). Probes hit `/health` (4s timeout, 2-fail threshold, 30s probe cache, 15s background refresh).

**Website:** backup instances intercept browser page visits while the primary is confirmed healthy and show a 5-second interstitial ("⚡ A faster MoonStomper site is active") with a countdown + **Go now →** / **Stay here** buttons. "Stay here" sets a `cluster_skip` cookie (7 days) so the backup keeps serving. Crawlers/embeds (no `Sec-Fetch-Dest` header) get the plain 302 so Discord previews follow through. When the primary dies, backups serve normally (failover); when it recovers, they resume the interstitial. Assets/API/auth/health are never intercepted. `GET /api/instance` reports cluster state; every page renders a small instance badge; `/health` carries `instance` identity + cluster config (`mode`/`configured`/`selfIdentified`) + GitHub DB `sync` freshness. A host without `INSTANCE_PRIORITY` logs a prominent "CANNOT IDENTIFY THIS HOST" warning at boot and reports `cluster.selfIdentified=false` on `/health` — so a misconfigured node can never silently run as a lone primary again.

### Database Durability & Cloud Persistence (Render ephemeral disk)

- **Local SQLite Engine (`memory.db`):** Runs high-speed queries locally in WAL mode with sub-millisecond response times.
- **GitHub Repository Cloud Store (`sujoykar0308-sys/MoonStomper-Database`):** An adaptive flush controller commits all dirty tables in one commit. Priority tables (`PRIORITY_TABLES` = event/notification Tier 0 plus accounts/auth/tokens/rewards/economy/redeem/audit tables) trigger `GITHUB_DB_PRIORITY_DELAY_MS` (default 30000) after first dirty; other tables trigger `GITHUB_DB_NORMAL_DELAY_MS` (default 60000). Minimum gap between commits scales with commits in the last 60 minutes: 0-9 → 60s, 10-19 → 180s, 20+ → 360s; when the rolling 24h count reaches `GITHUB_DB_DAILY_SOFT_CAP` (default 300) the gap becomes 600s. Optional gap overrides: `GITHUB_DB_MIN_GAP_LOW_MS`, `GITHUB_DB_MIN_GAP_MID_MS`, `GITHUB_DB_MIN_GAP_HIGH_MS`, `GITHUB_DB_MIN_GAP_OVERCAP_MS`. Any dirty table older than `GITHUB_DB_MAX_STALENESS_MS` (default 1800000 = 30 min) forces an immediate flush ignoring gap/cap; failed pushes keep tables dirty and retry with exponential backoff capped at 5 min (`GITHUB_DB_RETRY_BASE_MS` default 15000). Tables marked dirty during an in-flight push stay dirty. Shutdown, manual `!db-sync`, and full-sync paths bypass gap/cap. A full 2-way sync also runs at startup, shutdown, and on the `GITHUB_DB_SYNC_INTERVAL_MS` cadence (default 86400000 = 24h); the pull scheduler runs every `GITHUB_DB_PULL_INTERVAL_MS` (default 300000 = 5 min). Dirty REST fallback skips tables whose local git-blob SHA equals the remote blob SHA. Status output exposes commits last hour/day and oldest dirty age.
- **Instant Cold Start Recovery:** If a node restarts on ephemeral disk, `restoreFromGithubIfConfigured()` pulls and applies the schema and all 53 tables in ~1 second.

### 15.8 GitHub Database Persistence Engine (`turso.js`)

Cloud-synced SQLite with local fallback.

**Architecture:**
```
Local SQLite (WAL mode) <-> libsql Embedded Replica <-> Turso Cloud
```

**Monthly Write Limit:**
Tracks writes via `system_stats` table. Hard cap at 9,999,000 (safety buffer below 10M limit). When reached, sync suspended.

**Cached Reads:**
```javascript
tursoReadCache: LRUCache({ max: 500, ttl: 5 * 60 * 1000 })
```
Invalidated by pattern matching on SQL queries.

**Database Modes:**
- `sqlite`: High-performance SQLite engine with GitHub cloud persistence (default)
- `local`: Local SQLite only, no cloud sync
- `p2p`: Cluster peer replica fallback

**Sync Handling:**
libsql native sync handles replication automatically. Manual sync function is a no-op (legacy compatibility).

---

### 15.9 Background Thinking System (`backgroundThinking.js`)

Async post-conversation analysis and memory consolidation.

**Trigger:**
Queue-based: Runs every 30 seconds, processes channels quiet for 2+ minutes.

**Analysis Prompt (4 outputs):**
1. **Feedback/Sentiment**: positive | negative | neutral + explanation
2. **Personality Patch**: tone, depth, nickname, topics, knowledge, avoidances, relationship metrics
3. **Memory Updates**: ADD/UPDATE/DELETE commands for user/server facts
4. **Channel Summary**: Consolidated conversation summary (< 200 chars)

**JSON Repair (`repairTruncatedJSON`):**
Handles truncated LLM output by:
1. Closing unclosed strings
2. Removing trailing commas
3. Closing unclosed braces/brackets via stack tracking

**Model Score Feedback Loop:**
- Positive sentiment: +0.05 score delta per model used
- Negative sentiment: -0.10 score delta per model used
- Scores influence model selection in `selectAndSortModels`

**Memory Update Commands:**
```
ADD_USER_FACT: <fact>
UPDATE_USER_FACT: <idx> | <new_fact>
DELETE_USER_FACT: <idx>
ADD_SERVER_FACT: <fact>
UPDATE_SERVER_FACT: <idx> | <new_fact>
DELETE_SERVER_FACT: <idx>
```

**Correction Learning:**
Detects user corrections in history (e.g., "no that's wrong") and stores failure reasons as "Correction:" facts with +100 priority boost.

---

### 15.10 Profile Card System (`nameplate.js`)

Discord embed-based profile cards with tier color coding.

**Tier Color Mapping:**
| Inner Way Tier | Color | Hex |
|----------------|-------|-----|
| T6 | Crimson | 0xe74c3c |
| T5 | Orange | 0xe67e22 |
| T4 | Gold | 0xf1c40f |
| T3 | Purple | 0x9b59b6 |
| T2 | Blue | 0x3498db |
| T1 | Green | 0x2ecc71 |
| T0 | Grey | 0x95a5a6 |

**Nameplate Components:**
- Header (sect/guild, registration status)
- Player info (Discord mention, IGN)
- Bio/personal quote (smart-truncated at word boundaries)
- Equipped loadout (primary/secondary weapons)
- 4 Inner Way slots with tier/type indicators
- Relationship status (partners/disciples)
- Leave/vacation status

**SVG-to-PNG Pipeline:**
Worker thread pool (`imageWorkerPool.js`) processes SVG templates via `sharp` for image-based cards.

---

### 15.11 WebSocket & Live Updates

**Dashboard Communication:**
- WebSocket server in Express for real-time log streaming
- `botBridge.js` sends commands from dashboard to bot
- `eventBus.js` internal pub/sub for in-process events

**Live Console:**
WebSocket streams process logs to dashboard admin panel in real-time.

---

### 15.12 Image Processing Pipeline

**Worker Pool (`imageWorkerPool.js`):**
- Configurable min/max workers (1-4)
- SVG-to-PNG conversion via `sharp`

---

### 15.13 Maintenance Scheduler (`maintenance.js`)

Daily automated tasks:
- API key validation (test each contributed key)
- Vacation check-in processing
- Active member thread synchronization
- GitHub database backup
- Stale cache cleanup
- Memory consolidation ("bot dreams")

---

### 15.14 Bot Dreams (`botDreams.js`)

Nightly memory consolidation system:
- Deduplicates similar memory facts
- Merges related facts
- Prunes low-importance, unused facts
- Consolidates personality data
- Runs during low-traffic hours

---

*Living document -- counts and inventories live in the code, not here.*
