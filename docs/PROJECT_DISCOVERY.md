# PROJECT DISCOVERY & TECHNICAL AUDIT

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Principal Software Architect, Senior Flutter Engineer, Performance Specialist  
**Execution Objective:** Complete application transformation into native Flutter clients (Desktop & Mobile) while maintaining an independent, high-performance web dashboard.

---

## 1. Executive Summary & Purpose

MoonStomper is a comprehensive, production-grade platform dedicated to the wuxia MMORPG *Where Winds Meet*. It integrates:
1. **Discord Community Bot:** 20 slash commands, event scheduling, interactive buttons/modals, voice bridge channels, and an 8-model Groq LLM cascade for in-game lore, guides, and conversational interactions.
2. **Web Dashboard:** An Express 5 single-page application (SPA) offering character nameplate/profile customization (IGN, martial arts inner ways, weapon loadouts, vacation leaves, social relationships), player search, full-featured game wiki with version histories and block-based editing, guild event management, tournament brackets, and owner administration tools.
3. **Beta Shell Clients:**
   - **PC:** A WinForms C# wrapper (`beta/pc/wrapper.cs`) hosting `Microsoft.Web.WebView2` (Chromium engine) rendering remote `/beta/shell.html`.
   - **Mobile:** A Capacitor 6 wrapper (`beta/mobile/`) booting a minimal `boot.html` that navigates to remote `/beta/shell.html` via Android System WebView.
4. **Resilient Multi-Node Backend:** Six Render instances (Primary -> Failovers 2..6) + local dev node with single-writer election, heartbeat monitoring, and continuous Git Smart-HTTP database synchronization to GitHub.

### The Transformation Mandate
The existing shell apps are thin web wrappers with high runtime memory footprints (WebView2/Chromium allocates 160–250 MB RAM on desktop and 120–210 MB on mobile), zero native caching, high latency over poor networks, and stretched UI layouts. 

The mandate is to build a **fully native Flutter application** for Windows Desktop and Android Mobile that:
- Preserves 100% of existing functionality across Member, Server Admin, and Owner roles, plus Discord chat/voice.
- Replaces the webview wrapper shells with genuine compiled native Flutter interfaces.
- Dramatically lowers RAM, CPU, bandwidth, and battery consumption.
- Keeps the existing browser website (`https://moonstomper.onrender.com`) operating completely independently from the same Node.js + SQLite backend.

---

## 2. Comprehensive System Architecture

```
                                  +------------------------------------+
                                  |    Discord Gateway & User Clients  |
                                  +-----------------+------------------+
                                                    |
                   +--------------------------------+--------------------------------+
                   |                                |                                |
                   v                                v                                v
       +-----------------------+        +-----------------------+        +-----------------------+
       | Native Flutter Client |        |  Web Browser Client   |        | Discord API / Gateway |
       | (Desktop & Mobile)    |        | (Vanilla SPA + SSE)   |        | (Slash Cmds, Events)  |
       +-----------+-----------+        +-----------+-----------+        +-----------+-----------+
                   |                                |                                |
                   | REST API (Gzip)                | REST API & SSE                 | Discord.js Client
                   | Bearer Token / Cookies         | Cookies / Sessions             | Gateway WS
                   | Conditional ETags              | Dynamic Modules                |
                   v                                v                                v
    +-----------------------------------------------------------------------------------------------+
    |                        Node.js 22 LTS Unified Backend (src/index.js)                          |
    |                                                                                               |
    |  +-----------------------------------------------------------------------------------------+  |
    |  | Express 5 API Server (Port 9303)                                                        |  |
    |  | - Auth: Discord OAuth2, JWT 7-day tokens, Device 12-digit code pairing                  |  |
    |  | - 215 Route Handlers: /api/user/*, /api/guild/*, /api/wiki/*, /api/beta/*, /health     |  |
    |  | - Realtime: Server-Sent Events (SSE) & WebSocket console (/api/ws/console)              |  |
    |  | - Compression: Gzip & Brotli HTTP middleware, LRU in-memory caches                      |  |
    |  +-----------------------------------------------------------------------------------------+  |
    |                                              |                                                |
    |  +-------------------------------------------+---------------------------------------------+  |
    |  | Services & Integration Layer                                                            |  |
    |  | - botBridge & eventBus (In-process pub/sub)                                              |  |
    |  | - groqChat & modelRouter (8-Model Cascade: Llama 3.1 8B -> Qwen 32B -> Llama 3.3 70B...) |  |
    |  | - notificationEngine & fcmSender (Push notifications, anti-spam suppression)            |  |
    |  | - voiceBridge (P2P WebRTC mesh coordinator, channel headcount tracking)                |  |
    |  +-----------------------------------------------------------------------------------------+  |
    |                                              |                                                |
    |  +-------------------------------------------+---------------------------------------------+  |
    |  | Persistence & Synchronization Subsystem                                                 |  |
    |  | - SQLite memory.db (libsql WAL mode, 2MB cache, sub-millisecond local reads/writes)     |  |
    |  | - GitHub Smart-HTTP Repository Sync (53 tables serialized as human-readable JSON)       |  |
    |  | - Cluster Failover Watchdog (Render Priorities 1..6, 30s heartbeat in #bot-sync-status)  |  |
    |  +-----------------------------------------------------------------------------------------+  |
    +-----------------------------------------------------------------------------------------------+
```

---

## 3. Technology Stack & Framework Inventory

| Component | Current Shell / Web Tech | Flutter Native Target |
|---|---|---|
| **Desktop Shell** | C# WinForms + WebView2 (Chromium) | Flutter Windows Desktop (AOT Compiled Native x64) |
| **Mobile Shell** | Capacitor 6 + Android System WebView | Flutter Android (AOT Compiled Native ARM64/x86_64) |
| **Web Client** | Vanilla JS (ES Modules) + HTML5 + CSS3 | Unaltered (Preserved as independent product) |
| **Backend Runtime** | Node.js >= 22.0.0 LTS (ES Modules) | Shared Node.js Backend (Zero breaking changes) |
| **Web Framework** | Express v5.2.1 | Express v5.2.1 |
| **Database** | SQLite via `libsql` v0.5.29 in WAL mode | Same backend database + local offline cache in Flutter |
| **Cloud Sync** | Git Smart-HTTP via `simple-git` v3.36.0 | Continues unchanged on backend |
| **Discord Engine** | `discord.js` v14.26.4 | Gateway connection handled on Primary backend |
| **AI LLM Cascade** | Groq Cloud API (8-model cascade) | Consumed via backend `/api/user/chat` SSE stream |
| **Push Notifications** | Firebase Cloud Messaging (FCM HTTP v1) | Native Flutter Firebase/HTTP notification client |
| **Real-time Comms** | Server-Sent Events (SSE) & WebSockets | HTTP/2 / SSE streaming & WebSockets in Flutter |

---

## 4. Authentication & Security Audit

### 4.1 Authentication Protocols
1. **Web Browser:** Discord OAuth2 (`/auth/login` -> Discord -> `/auth/callback`). Issues 7-day signed JWT stored in an `httpOnly, SameSite=Lax, Secure` cookie named `token`.
2. **Mobile Device Pairing:** Native mobile app cannot safely perform embedded OAuth inside a webview (Discord blocks embedded user agents). The server provides `/auth/app-login` generating a 12-digit cryptographic code (60-second TTL). The app presents or auto-pastes the code to `/auth/device?code=...` which exchanges it for the JWT token.
3. **Developer Bypass:** For local testing and staging, `/api/dev/login` permits instant session establishment as `member`, `server_admin`, or `owner` when `DEV_MODE=true`.

### 4.2 Authorization & Roles
The application enforces strict three-tier role-based access control (RBAC):
- `user` (Member): Can manage their own profile, view events, sign up for events, chat with AI, contribute API keys, read game wiki.
- `server_admin`: All member rights + manage guild events, view away members, configure guild modules (AI/nameplate), inspect command logs, view server analytics.
- `owner`: Full system access, global analytics, approve/block server registrations, live console WebSocket, system resource telemetry, bot maintenance controls, database table browser, wiki administration.

---

## 5. API Surface & Endpoint Inventory (215 Total Endpoints)

Our forensic code audit discovered **215 endpoints** partitioned into functional domains:

1. **Authentication & Session (7 endpoints):**
   - `GET /auth/login`, `GET /auth/callback`, `GET /auth/logout`, `GET /auth/user`
   - `GET /auth/app-login`, `GET /auth/device`, `POST /api/dev/login`, `GET /api/dev/status`

2. **User Profile, Wanderer Nameplate & AI (18 endpoints):**
   - `GET /api/user/profile`, `POST /api/user/profile/update`
   - `POST /api/user/vacation/start`, `POST /api/user/vacation/extend`, `POST /api/user/vacation/end`
   - `POST /api/user/chat` (SSE AI stream), `GET /api/user/chat/history`, `DELETE /api/user/chat/clear`
   - `GET /api/user/memories`, `DELETE /api/user/memories/:id`, `GET /api/user/activity`
   - `GET /api/user/keys`, `POST /api/user/keys/contribute`, `DELETE /api/user/keys/:id`

3. **Guild Administration & Events (30 endpoints):**
   - `GET /api/my-guilds`, `GET /api/guild/:id/overview`, `GET /api/guild/:id/members`
   - `GET /api/guild/:id/settings`, `POST /api/guild/:id/settings`, `GET /api/guild/:id/commands`
   - `GET /api/guild/:id/analytics`, `GET /api/guild/:id/events`, `POST /api/guild/:id/events`

4. **Game Wiki System (51 endpoints):**
   - `GET /api/wiki/pages`, `GET /api/wiki/page/:slug`, `POST /api/wiki/page/create`
   - `PUT /api/wiki/page/:slug`, `GET /api/wiki/page/:slug/history`, `GET /api/wiki/page/:slug/comments`
   - `POST /api/wiki/page/:slug/comments`, `POST /api/wiki/page/:slug/reactions`
   - `POST /api/wiki/page/:slug/lock`, `DELETE /api/wiki/page/:slug/lock`
   - `GET /api/wiki/media`, `POST /api/wiki/media/upload`, `GET /api/wiki/admin/roles`

5. **Discord Text & Voice Chat Mirror (24 endpoints):**
   - `GET /api/beta/chat/guilds`, `GET /api/beta/chat/guild/:guildId/channels`
   - `GET /api/beta/chat/guild/:guildId/channel/:channelId/messages`
   - `POST /api/beta/chat/guild/:guildId/channel/:channelId/send`
   - `GET /api/beta/chat/stream` (SSE live Discord messages)
   - `GET /api/voice/status`, `POST /api/voice/join`, `POST /api/voice/leave`

6. **Notification Subsystem (22 endpoints):**
   - `GET /api/notifications`, `GET /api/notifications/unread-count`
   - `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`
   - `POST /api/notifications/push-token`, `DELETE /api/notifications/push-token`
   - `GET /api/notifications/settings`, `POST /api/notifications/settings`

7. **System, Cluster & Database Administration (63 endpoints):**
   - `GET /health`, `GET /readiness`, `GET /metrics`, `GET /api/instance`, `GET /api/version`
   - `GET /api/bot/metadata`, `GET /api/bot/status`, `GET /api/bot/analytics`
   - `GET /api/servers`, `POST /api/servers/:id/approve`, `POST /api/servers/:id/block`
   - `GET /api/database/stats`, `GET /api/database/tables/:dbType/:tableName`
   - `POST /api/bot/control/:action` (maintenance, restart, cache-flush)
   - `WS /api/ws/console` (Realtime log stream)

---

## 6. Bottlenecks & Architectural Flaws of Existing Shell

1. **Unacceptable Memory Footprint of WebView2 / Capacitor:**
   - On Windows, launching `MoonStomperChat.exe` starts `msedgewebview2.exe` with multiple sub-processes consuming 160–250 MB RAM at idle.
   - On Android, Capacitor hosts System WebView, drawing 120–210 MB PSS in background/foreground.
2. **Zero Offline Capability & Network Fragility:**
   - The shell apps bundle only `boot.html` and rely entirely on pulling remote HTML/JS assets. If the network drops or Render sleeps, users see a blank error screen.
3. **Bandwidth Inefficiency & Lack of Local Caching:**
   - Every visit downloads uncompacted JSON, DOM scripts, and markdown trees. No conditional ETag checking is used on client state.
4. **Desktop Layout Flaws:**
   - The web app relies on CSS media queries that don't take full advantage of wide screens (1440p / 4K). Fixed-width cards and single-column lists leave vast empty regions.
5. **Mobile Ergonomics:**
   - The mobile web interface packs dense desktop-style data tables and modals, making one-handed mobile touch operation cumbersome.

---

## 7. Migration Readiness & Risk Mitigation

- **Preservation of Existing Web:** The web dashboard files (`src/dashboard/public/`) will remain untouched and active.
- **Backend API Stability:** All endpoints will retain backwards compatibility. The Flutter app will communicate over standard HTTPS using `Authorization: Bearer <jwt>` or session cookie headers, with `Accept-Encoding: gzip, br`.
- **Database Non-Destruction:** No schema migrations or breaking changes will be made to SQLite `memory.db` or the GitHub sync repository.
