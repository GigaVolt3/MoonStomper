# FLUTTER MIGRATION PLAN & IMPLEMENTATION ROADMAP

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Principal Software Architect, Senior Flutter Engineer  

---

## 1. Migration Strategy & Core Principles

The transformation from the existing WebView shell wrappers into a production native Flutter application follows a controlled, risk-free methodology:
1. **Parallel Coexistence:** The existing web dashboard (`src/dashboard/public/`) remains 100% untouched and functional. Web users continue using the browser application without interruption.
2. **Shared Backend & Source of Truth:** Both the web dashboard and the Flutter native apps communicate with the exact same Node.js Express server (`src/index.js`), using the same database (`memory.db`), user accounts, and business logic.
3. **No Destructive Database Changes:** SQLite schemas, GitHub synchronization repositories, and existing user profiles are preserved with zero data loss.
4. **Prototype Performance Gate:** A release-mode prototype must be built and measured against the resource budgets before wide feature deployment.

---

## 2. Step-by-Step Implementation Roadmap

```
+-----------------------------------------------------------------------------------+
| STEP 1: Foundation Setup                                                          |
| - Initialize `moonstomper_app` Flutter project.                                   |
| - Configure `pubspec.yaml` with vetted, lightweight dependencies.                 |
| - Implement Design Tokens (Theme, Colors, Typography, Responsive Breakpoints).    |
+-----------------------------------------------------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 2: Core Infrastructure Layer                                                 |
| - Implement `ApiClient` (Gzip, ETag conditional 304, Bearer token injection).     |
| - Implement `StorageService` (Secure storage for JWT, SharedPreferences for flags)|
| - Implement `LruCache` (In-memory bounded cache with TTL).                        |
| - Implement Domain Models (User, Profile, Guild, Event, Wiki, ChatMessage).       |
+-----------------------------------------------------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 3: Mandatory Prototype & Performance Gate (Phase 12)                         |
| - Build functional vertical slice: Auth, Navigation Shell, Profile, API call.     |
| - Compile to Windows Desktop Release executable.                                  |
| - Measure Cold/Warm Boot, Idle/Active RAM, CPU, Binary Size.                      |
| - Validate measurements against Resource Budgets (< 140MB RAM, < 1.2s boot).      |
+-----------------------------------------------------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 4: Full Feature Migration                                                    |
| - Auth: Discord OAuth, Mobile Device Code, Dev Bypass.                           |
| - Personal: Wanderer Nameplate, Martial Arts Inner Ways, Weapons, Vacation.       |
| - AI Assistant: Real-time Groq Chat (SSE), Model Cascade indicator, Memories.    |
| - Community: Discord Text Chat Mirror (Guilds, Channels, Webhook Posting).        |
| - Explore: Game Wiki (Categories, Article Reader, Comments, Search), Events.      |
| - Guild Admin: Server Overview, Away Members, Command Logs, Module Toggles.      |
| - Owner: Cluster Overview, Analytics, Server Approvals, Live Console.            |
| - Notifications: Notification Center, Unread Counters, Push Token setup.         |
+-----------------------------------------------------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
| STEP 5: Verification, Benchmarking & Acceptance                                   |
| - Execute automated test suites (Unit, Widget, Contract).                         |
| - Verify backend regression testing (`npm test` 59/59 test files pass).           |
| - Measure before-and-after performance delta and generate final reports.          |
+-----------------------------------------------------------------------------------+
```

---

## 3. Rollback & Failsafe Guarantees

If any platform-specific issue occurs with the Flutter app on a user device:
- The user can instantly access the web application at `https://moonstomper.onrender.com` or local port 9303.
- The previous installer (`beta/pc/MoonStomperChat-Setup.exe`) and mobile APK remain archived in `beta/` until final acceptance testing is certified.
- Zero breaking changes are introduced to the REST API contracts or database tables.
