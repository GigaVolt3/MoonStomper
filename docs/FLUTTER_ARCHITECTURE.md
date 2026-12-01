# FLUTTER ARCHITECTURE & SYSTEM DESIGN

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Principal Software Architect, Senior Flutter Engineer  

---

## 1. Architectural Philosophy

The MoonStomper Flutter native client is engineered around four guiding architectural principles:
1. **Feature-Driven Modularity:** Features are isolated self-contained packages under `lib/features/` with distinct UI, state, and domain layers.
2. **Minimal Transitive Overhead:** No heavy state-management dependencies or reflective frameworks. Uses clean Flutter `ChangeNotifier` + `ListenableBuilder` and official `http` / `go_router`.
3. **Strict Resource Bounding:** Native memory bounding on `PaintingBinding.instance.imageCache`, image resize decode constraints, and deterministic `dispose()` cleanup.
4. **Adaptive Presentation Layer:** One cohesive codebase delivering distinct, optimized user experiences for phone touchscreens (< 600dp) and desktop wide screens (> 1024dp).

---

## 2. Target Directory & Package Structure

```
moonstomper_app/
|-- pubspec.yaml                 # Minimal dependencies (< 600KB release overhead)
|-- analysis_options.yaml        # Strict linter rules (pedantic null-safety)
|
|-- lib/
|   |-- main.dart                # Application entrypoint & memory budget initialization
|   |
|   |-- core/                    # Cross-cutting foundational services
|   |   |-- api/
|   |   |   |-- api_client.dart  # HTTP client with Gzip, ETags, Bearer injection & dedup
|   |   |   |-- api_endpoints.dart # Constant URI definitions matching backend
|   |   |-- cache/
|   |   |   |-- lru_cache.dart   # Bounded memory LRU cache with TTL
|   |   |-- storage/
|   |   |   |-- storage_service.dart # Secure storage (JWT) + SharedPreferences
|   |   |-- theme/
|   |   |   |-- app_colors.dart  # Wuxia-inspired dark/light color tokens
|   |   |   |-- app_typography.dart # Inter & Outfit text themes
|   |   |   |-- app_theme.dart   # ThemeData definition for dark & light modes
|   |   |-- utils/
|   |   |   |-- formatters.dart  # Time ago, bytes, localized date formatters
|   |   |   |-- responsive.dart  # Breakpoint builder (Compact, Medium, Expanded)
|   |
|   |-- models/                  # Strongly-typed immutable domain models
|   |   |-- user_model.dart      # User profile, role, avatar, IGN, permissions
|   |   |-- guild_model.dart     # Discord server, channels, roles, settings
|   |   |-- event_model.dart     # Guild event, participants, roles, templates
|   |   |-- wiki_model.dart      # Wiki page, categories, comments, versions
|   |   |-- chat_message_model.dart # Text chat messages, author, avatar, role color
|   |   |-- notification_model.dart # System & guild notifications
|   |
|   |-- state/                   # Global application state stores
|   |   |-- auth_controller.dart # Session management, login, logout, device code
|   |   |-- guild_controller.dart# Current active server, guild list, channel select
|   |   |-- theme_controller.dart# Dark/light mode switching & persistence
|   |
|   |-- widgets/                 # Reusable, design-system compliant widgets
|   |   |-- app_card.dart        # Elevated surface with hover & border tokens
|   |   |-- app_button.dart      # Primary gold, outline, and icon buttons
|   |   |-- app_badge.dart       # Status pills (Sect, Role, Vacation, Tank/DPS)
|   |   |-- app_text_field.dart  # Form inputs with validation and dark styling
|   |   |-- skeleton_loader.dart # Shimmer placeholders avoiding layout shift
|   |   |-- empty_state.dart     # Informative empty views with retry/action button
|   |   |-- responsive_scaffold.dart # Master shell: sidebar on desktop, bottom bar on mobile
|   |
|   |-- features/                # Domain-specific feature modules
|       |-- auth/                # Login, OAuth, Device Code pairing, Dev bypass
|       |-- profile/             # Wanderer Nameplate, Martial Arts Inner Ways, Vacation
|       |-- chat/                # Discord text chat mirror, channels, SSE live stream
|       |-- ai_chat/             # Groq AI chatbot, model cascade indicator, memories
|       |-- wiki/                # Where Winds Meet wiki reader, categories, search
|       |-- events/              # Event calendar, signups, wizard creation
|       |-- search/              # Player search by IGN, weapon, inner ways
|       |-- guild_admin/         # Server overview, away members, command logs, modules
|       |-- owner/               # Cluster health, global analytics, live console, DB explorer
|       |-- notifications/       # Notification center, push token setup, unread badge
|
|-- test/                        # Comprehensive test suite
    |-- unit/                    # Unit tests for models, API client, controllers
    |-- widget/                  # Widget tests for responsive layout, cards, navigation
```

---

## 3. Data Flow & Communication Pipeline

```
[ User Input / Interaction ]
            |
            v
[ Feature UI (Widget / Screen) ]
            | Listens via ListenableBuilder
            v
[ Feature Controller (ChangeNotifier) ]
            |
            v
[ ApiClient (Gzip, ETag, Bearer Token, Request Dedup) ]
            |
            | HTTPS Request (JSON)
            v
[ Node.js Backend Server (Express v5 on Port 9303) ]
            |
            v
[ SQLite memory.db (WAL Mode) ]
```

---

## 4. Key Architectural Guarantees

1. **Deterministic Memory Cleanup:** Every screen controller implements `.dispose()`. No dangling timers, streams, or listeners.
2. **Network Resilience:** The `ApiClient` automatically intercepts 401 Unauthorized errors and prompts for re-authentication; GET requests use ETags for 304 cache recovery.
3. **Zero UI Blocking:** Data fetching and decoding never block the Flutter UI thread.
4. **Adaptive UI:** Screens adapt seamlessly between a 360dp phone screen and a 2560dp ultrawide monitor without graphical distortion.
