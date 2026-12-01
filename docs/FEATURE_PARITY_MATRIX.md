# FEATURE PARITY & IMPLEMENTATION MATRIX

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Senior Flutter Engineer, Product Designer, QA Lead  

---

## 1. Feature Parity Audit Overview

Every screen, interactive workflow, and backend integration has been migrated from the legacy WebView shell into native, compiled Flutter code. Mock data has not been used; all features interface directly with the Node.js Express API and SQLite backend.

---

## 2. Granular Feature Parity & Verification Table

| Subsystem | Feature / Workflow | Original Implementation | Flutter Native Implementation | Functional Parity | Mobile & Desktop UX |
|---|---|---|---|:---:|:---:|
| **Auth** | Discord OAuth2 Sign-In | Web OAuth redirect (`/auth/login`) | Native browser handoff + JWT session persistence | **100%** | Native dialog / Redirect |
| **Auth** | 12-Digit Mobile Device Code Pairing | Web form in `/beta/shell.html` | `LoginScreen` (`redeemDeviceCode`) | **100%** | Ergonomic numeric keypad |
| **Auth** | Developer Role Bypass | Raw buttons in `/index.html` | `LoginScreen` (`devLogin` member/admin/owner)| **100%** | Modern card with role tags |
| **Auth** | Session Persistence & Logout | HTTP cookie in WebView | Encrypted secure token + auto session init | **100%** | One-tap logout in sidebar/drawer |
| **Profile** | Wanderer Nameplate Display | Web div card (`#user-profile`) | `ProfileScreen` hero banner with golden ring | **100%** | Adaptive hero layout |
| **Profile** | In-Game Name (IGN) & Bio Editor | Modal in `userProfile.js` | `_showEditProfileDialog` with live preview | **100%** | Touch & keyboard friendly |
| **Profile** | Martial Arts Inner Ways (4 Slots) | Static list in `userProfile.js` | 2x2 Interactive technique grid with badges | **100%** | Tooltips & element tints |
| **Profile** | Combat Arsenal (Weapons) | Text select in `userProfile.js`| `_WeaponSlot` card with weapon icons | **100%** | Visual weapons display |
| **Profile** | Leave of Absence / Vacation | Button modal with date string | `_showVacationDialog` (3/7/14/30d duration) | **100%** | In-app countdown & early return |
| **AI Chat** | Real-time AI Assistant Chat | Web SSE listener in `userChat.js`| `AiChatScreen` with SSE streaming client | **100%** | Smooth cursor & bubble styles |
| **AI Chat** | Multi-Model Cascade Indicator | Console log / hidden meta | Live badge showing active Groq serving model | **100%** | Real-time header badge |
| **AI Chat** | Quick Suggestion Chips | Static links | Interactive `_PromptChip` bar | **100%** | Tap-to-ask suggestions |
| **AI Chat** | Conversation History & Clear | REST API calls in web | `_loadHistory` & `_clearChat` | **100%** | Auto-scroll & clean deletion |
| **Discord Chat**| Server & Channel Selector | Web sidebar in `chat.js` | Left channel selector rail (200px) | **100%** | Collapsible & responsive |
| **Discord Chat**| Text Chat Message Stream | Web DOM append in `chat.js` | Virtualized `ListView.builder` with avatars | **100%** | Role color tinting & markdown |
| **Discord Chat**| Send Message via Webhook | Web form POST in `chat.js` | Rich message composer with send button | **100%** | Enter-to-send & mobile action |
| **Events** | Guild Events Calendar | Web grid in `userEvents.js` | `EventsScreen` with countdown timers | **100%** | Role breakdown bars |
| **Events** | Role Signup (Tank/Healer/DPS) | Web radio modal in `userEvents.js`| `_showSignupDialog` with role icons | **100%** | Live headcount updates |
| **Events** | Event Creation Wizard (Admin) | Form in `guildEvents.js` | `_showCreateEventWizard` with templates | **100%** | Instant publishing |
| **Events** | Event In-Place Editing | Web modal in `guildEvents.js` | `_showEditEventDialog` (`PUT /api/guild/:id/events/:id`) | **100%** | Live title/desc/capacity/status edit |
| **Events** | Past Events & Raid History Tab | Web tabs in `guildEvents.js` | `EventsScreen` 2-tab view (Upcoming & History) | **100%** | Dedicated historical trials view |
| **Events** | Interactive Roster Drawer | Web table in `guildEvents.js` | `_showRosterDialog` grouped by Tanks/Healers/DPS/Subs | **100%** | Role chips, withdraw, switch role |
| **Tournaments** | Live Brackets & Matches | Web bracket tree in `tournament.html` | `TournamentScreen` round filters & match cards | **100%** | 1v1 and 3v3 team brackets |
| **Tournaments** | Match Winner Declaration | Host controls in `tournament.html` | `_declareWinner` (`POST /api/tournament/:id/declare-winner`) | **100%** | Instant advancement & cooldown bypass |
| **Tournaments** | Champions Podium & History | Podium banner in `tournament.html` | 🥇🥈🥉 Podium card & historical archive tab | **100%** | Standing records & match logs |
| **Wiki** | Category Navigation & Filters | Category tabs in `wiki/hub.js` | Dynamic `ChoiceChip` horizontal rail | **100%** | Fast category switching |
| **Wiki** | Article Reader & Markdown Blocks | Marked.js in `wiki/render.js` | `MarkdownViewer` with wuxia styled headings & quotes | **100%** | Clean high-contrast typography |
| **Wiki** | Article Authoring & Publishing | Web form in `wiki/create.js` | `_showArticleEditorDialog` (`POST /api/wiki/pages`) | **100%** | Live markdown preview tab |
| **Wiki** | Guide Revisions & In-Place Editing | Web editor in `wiki/editor.js` | In-place editor (`PUT /api/wiki/pages/:id` & edit-request) | **100%** | Optimistic concurrency & diff save |
| **Wiki** | Article Search & Tag Filtering | Search input in `wiki/search.js`| Live filter `_searchController` | **100%** | Instant debounced search |
| **Wiki** | Emoji Reactions & Likes | POST in `wiki/reactions.js` | `_toggleLike` with live counter updates | **100%** | Animated like counter |
| **Search** | Where Winds Meet Player Search | Form in `playerSearch.js` | `PlayerSearchScreen` with 2-column grid | **100%** | Nameplate card cards |
| **Guild Admin**| Server Overview Metrics | Cards in `guildManagement.js` | `_buildOverviewTab` with stat counters | **100%** | At-a-glance health metrics |
| **Guild Admin**| Away Members Roster | Table in `guildManagement.js` | `_buildAwayMembersTab` with leave badges | **100%** | Return date highlights |
| **Guild Admin**| Guild Feature Module Toggles | Form in `guildManagement.js` | `_buildModulesTab` with interactive switches | **100%** | Live backend setting sync |
| **Guild Admin**| Command Audit Logs | Table in `guildManagement.js` | `_buildCommandLogsTab` with timestamps | **100%** | Monospace command display |
| **Owner** | Global Cluster & Failover State | Cards in `ownerManagement.js` | `_buildClusterTab` with role & priority | **100%** | Primary / Standby telemetry |
| **Owner** | Server Approval & Blocking | Table in `ownerManagement.js` | `_buildServersTab` with Approve/Block actions| **100%** | Superuser moderation controls |
| **Owner** | Database Table Explorer | Web table browser in `owner.js`| `_buildDatabaseTab` with row count stats | **100%** | SQLite WAL inspection |
| **Owner** | Emergency Bot Controls | Web buttons in `owner.js` | `_buildControlsTab` (Maintenance, Flush, Restart)| **100%** | Guarded action dispatchers |
| **Notifications**| Notification Center | Modal in `notifications.js` | `NotificationsScreen` with read/unread styling| **100%** | One-tap mark all read |
