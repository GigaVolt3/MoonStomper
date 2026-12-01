# COMPLETE FEATURE INVENTORY

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Principal Software Architect, Senior Flutter Engineer, Product Designer  

---

## 1. Feature Map & Role Matrix

| Module | Feature / Screen | User (Member) | Server Admin | Bot Owner | API Dependencies |
|---|---|:---:|:---:|:---:|---|
| **Auth** | Login with Discord (OAuth2) | ✅ | ✅ | ✅ | `/auth/login`, `/auth/callback` |
| **Auth** | Mobile Device Code Login (12-digit) | ✅ | ✅ | ✅ | `/auth/app-login`, `/auth/device` |
| **Auth** | Developer Role Bypass | ✅ | ✅ | ✅ | `/api/dev/login`, `/api/dev/status` |
| **Auth** | Session Management & Logout | ✅ | ✅ | ✅ | `/auth/logout`, `/auth/user` |
| **Profile** | Wanderer Nameplate Display | ✅ | ✅ | ✅ | `/api/user/profile` |
| **Profile** | In-Game Username (IGN) & Bio Editor | ✅ | ✅ | ✅ | `/api/user/profile/update` |
| **Profile** | Martial Arts Inner Ways (4 Slots) | ✅ | ✅ | ✅ | `/api/user/profile/update` |
| **Profile** | Weapon Loadout Selection | ✅ | ✅ | ✅ | `/api/user/profile/update` |
| **Profile** | Sect & Alignment Selection | ✅ | ✅ | ✅ | `/api/user/profile/update` |
| **Profile** | Leave of Absence / Vacation Request | ✅ | ✅ | ✅ | `/api/user/vacation/start` |
| **Profile** | Vacation Extension & Early Return | ✅ | ✅ | ✅ | `/api/user/vacation/extend`, `/end` |
| **Profile** | Partner / Disciple Relationship Requests | ✅ | ✅ | ✅ | `/api/user/profile/update` |
| **AI Chat** | Real-time AI Assistant Chat (SSE) | ✅ | ✅ | ✅ | `/api/user/chat` |
| **AI Chat** | Multi-Model Cascade Indicator | ✅ | ✅ | ✅ | `/api/user/chat`, `/api/version` |
| **AI Chat** | Conversation History & Clear Session | ✅ | ✅ | ✅ | `/api/user/chat/history`, `/clear` |
| **Memories** | View Personal AI Knowledge Facts | ✅ | ✅ | ✅ | `/api/user/memories` |
| **Memories** | Delete / Prune Stale Memories | ✅ | ✅ | ✅ | `/api/user/memories/:id` |
| **Activity** | Command Execution History & Audit | ✅ | ✅ | ✅ | `/api/user/activity` |
| **API Keys** | Contribute Groq Key (AES-256 Encrypted) | ✅ | ✅ | ✅ | `/api/user/keys/contribute` |
| **API Keys** | View Key Token Usage & Revoke Key | ✅ | ✅ | ✅ | `/api/user/keys`, `/api/user/keys/:id` |
| **Events** | Guild Events Calendar & List | ✅ | ✅ | ✅ | `/api/user/events` |
| **Events** | Event Signup (DPS, Tank, Healer, Sub) | ✅ | ✅ | ✅ | `/api/user/events/:id/signup` |
| **Events** | Withdraw / Update Attendance | ✅ | ✅ | ✅ | `/api/user/events/:id/withdraw` |
| **Search** | Where Winds Meet Player Search | ✅ | ✅ | ✅ | `/api/player-search` |
| **Wiki** | Article Catalog & Categorization | ✅ | ✅ | ✅ | `/api/wiki/pages`, `/categories` |
| **Wiki** | Rich Article Reader (Markdown/Blocks) | ✅ | ✅ | ✅ | `/api/wiki/page/:slug` |
| **Wiki** | Version History & Visual Diff | ✅ | ✅ | ✅ | `/api/wiki/page/:slug/history` |
| **Wiki** | Interactive Comments & Emoji Reactions | ✅ | ✅ | ✅ | `/api/wiki/page/:slug/comments`, `/reactions` |
| **Wiki** | Block-Based Article Editor | 🔒 (Trusted) | 🔒 (Trusted) | ✅ | `/api/wiki/page/create`, `/page/:slug` |
| **Wiki** | Media Library Asset Upload | 🔒 (Trusted) | 🔒 (Trusted) | ✅ | `/api/wiki/media`, `/media/upload` |
| **Wiki** | Editing Concurrency Lock Management | 🔒 (Trusted) | 🔒 (Trusted) | ✅ | `/api/wiki/page/:slug/lock` |
| **Guild Admin** | Server Selector & Active Guild Switcher | ❌ | ✅ | ✅ | `/api/my-guilds` |
| **Guild Admin** | Server Overview & Health Telemetry | ❌ | ✅ | ✅ | `/api/guild/:id/overview` |
| **Guild Admin** | Away Members Roster & Leave Tracking | ❌ | ✅ | ✅ | `/api/guild/:id/members` |
| **Guild Admin** | Audit Logs & Command History | ❌ | ✅ | ✅ | `/api/guild/:id/commands` |
| **Guild Admin** | Guild Module Toggles (AI/Nameplate) | ❌ | ✅ | ✅ | `/api/guild/:id/settings` |
| **Guild Admin** | Server Analytics & Usage Trends | ❌ | ✅ | ✅ | `/api/guild/:id/analytics` |
| **Guild Admin** | Event Wizard, Creation & Templates | ❌ | ✅ | ✅ | `/api/guild/:id/events` |
| **Tournament** | 3v3 Bracket Generation & Team Roster | ❌ | ✅ | ✅ | `/api/tournament/:eventId` |
| **Tournament** | Match Progression & Winner Declaration | ❌ | ✅ | ✅ | `/api/tournament/:eventId/declare-winner` |
| **Chat Mirror** | Discord Guild & Channel Switcher | ✅ | ✅ | ✅ | `/api/beta/chat/guilds`, `/channels` |
| **Chat Mirror** | Real-time Message Stream (SSE) | ✅ | ✅ | ✅ | `/api/beta/chat/stream` |
| **Chat Mirror** | Send Message via Webhook Persona | ✅ | ✅ | ✅ | `/api/beta/chat/guild/:g/channel/:c/send` |
| **Voice** | P2P Voice Room Status & Headcount | ✅ | ✅ | ✅ | `/api/voice/status` |
| **Voice** | Join / Leave Mesh Voice Session | ✅ | ✅ | ✅ | `/api/voice/join`, `/leave` |
| **Notifications**| Notification Center & Unread Badge | ✅ | ✅ | ✅ | `/api/notifications`, `/unread-count` |
| **Notifications**| Mark Read / Mark All Read | ✅ | ✅ | ✅ | `/api/notifications/:id/read`, `/read-all` |
| **Notifications**| Register FCM Push Device Token | ✅ | ✅ | ✅ | `/api/notifications/push-token` |
| **Notifications**| Notification Preferences / Filtering | ✅ | ✅ | ✅ | `/api/notifications/settings` |
| **Owner** | Global Cluster Overview & Priorities | ❌ | ❌ | ✅ | `/api/instance`, `/api/bot/metadata` |
| **Owner** | Global Analytics & Token Consumption | ❌ | ❌ | ✅ | `/api/bot/analytics` |
| **Owner** | All Servers Registry (Approve/Block) | ❌ | ❌ | ✅ | `/api/servers`, `/api/servers/:id/approve` |
| **Owner** | Live Console Log Stream (WebSocket) | ❌ | ❌ | ✅ | `WS /api/ws/console` |
| **Owner** | System Resource Telemetry (CPU/RAM/DB) | ❌ | ❌ | ✅ | `/api/database/stats`, `/health` |
| **Owner** | Bot Control (Maintenance, Restart) | ❌ | ❌ | ✅ | `/api/bot/control/:action` |
| **Owner** | Database Table Explorer & Query Tool | ❌ | ❌ | ✅ | `/api/database/tables/:dbType/:tableName` |
| **Owner** | Wiki Administration & Role Management | ❌ | ❌ | ✅ | `/api/wiki/admin/roles` |

---

## 2. Granular Interactive Workflows

### 2.1 Wanderer Nameplate & Profile Customization Workflow
1. User opens **My Profile**.
2. Client queries `GET /api/user/profile`.
3. UI presents:
   - Discord avatar and username.
   - Game IGN, bio, sect emblem, level.
   - Primary & secondary weapon slots.
   - 4 martial arts Inner Ways slots (with tooltip skill mechanics).
   - Vacation / Leave status banner.
   - Social bonds: Confidant / Partner, Master, Disciple.
4. User clicks **Edit Nameplate**:
   - Updates IGN or Bio.
   - Selects weapons from standard Where Winds Meet weapon taxonomy (Sword, Spear, Dual Blades, Umbrella, Fan, Mo Blade).
   - Assigns Inner Ways techniques from database taxonomy (`src/utils/innerWays.js`).
5. User clicks **Save**:
   - Client sends `POST /api/user/profile/update`.
   - Local state updates immediately, and server caches are invalidated.

### 2.2 AI Chatbot Interaction Workflow
1. User enters **AI Chat**.
2. Client loads recent conversation messages: `GET /api/user/chat/history`.
3. User types a prompt (e.g. asking about martial arts combos or boss mechanics) and presses Enter.
4. Client opens an SSE connection or sends `POST /api/user/chat`:
   - Streams chunks in real time as the Groq model generates tokens.
   - Displays which cascade model responded (`llama-3.1-8b-instant`, `qwen/qwen3-32b`, `llama-3.3-70b-versatile`, etc.).
   - If Groq rate limits, the backend automatically transitions to fallback models without dropping the stream.
5. In background, `backgroundThinking.js` extracts facts into `user_memories`.

### 2.3 Discord Text Chat Mirror Workflow
1. User switches to **Community Chat**.
2. Client requests `GET /api/beta/chat/guilds` to populate guild icons.
3. User selects a guild: client fetches `GET /api/beta/chat/guild/:guildId/channels`.
4. User selects a channel:
   - Fetches historical messages `GET /api/beta/chat/guild/:guildId/channel/:channelId/messages`.
   - Opens persistent Server-Sent Events stream `/api/beta/chat/stream`.
5. User submits a message:
   - Client posts `POST /api/beta/chat/guild/:guildId/channel/:channelId/send`.
   - Server relays to Discord via webhook matching user's avatar/name.
   - Message broadcasts over SSE to all connected clients and syncs to SQLite.

### 2.4 Event Creation & Sign-up Workflow
1. Server Admin navigates to **Event Management**.
2. Admin opens **Event Wizard**:
   - Fills Title, Description, Date/Time, Max Capacity, Role Requirements (Tank, Healer, DPS counts).
   - Selects template (Dungeon Raid, World Boss, Guild War).
3. Submits `POST /api/guild/:id/events`.
4. Event broadcasts to members.
5. Member opens **Events Calendar**:
   - Clicks **Sign Up**: picks preferred role (e.g., Healer).
   - Submits `POST /api/user/events/:id/signup`.
   - Roster updates live.

### 2.5 Where Winds Meet Game Wiki Workflow
1. User opens **Game Wiki**.
2. Fetches categories: `GET /api/wiki/categories` (e.g., Combat Mechanics, Weapons, Inner Ways, Boss Guides, Quests).
3. User searches or clicks an article: `GET /api/wiki/page/:slug`.
4. UI renders rich content (headings, markdown callouts, weapon tables, stat blocks).
5. User can view comments and add reactions (`POST /api/wiki/page/:slug/reactions`).
6. Trusted editors / Admins can acquire lock (`POST /api/wiki/page/:slug/lock`), edit content, and publish revisions.
