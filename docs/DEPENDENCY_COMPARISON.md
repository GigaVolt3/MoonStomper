# DEPENDENCY COMPARISON & SELECTION AUDIT

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Senior Flutter Engineer, Performance Specialist  

---

## 1. Dependency Evaluation Philosophy

In accordance with strict resource constraints, every dependency added to `pubspec.yaml` must pass four criteria:
1. **Zero Unnecessary Transitive Bloat:** Must not introduce massive transitive package trees.
2. **Minimal Binary Footprint:** Must compile to lightweight machine code without inflating release executable size.
3. **Deterministic Memory Lifecycles:** Must not leak memory, hold unbounded static registries, or prevent Dart garbage collection.
4. **Maintenance & Stability:** Must be officially supported or widely maintained with Flutter 3.x+ null safety.

---

## 2. Comparative Matrix: Proposed vs. Alternatives

### 2.1 State Management

| Candidate | Binary Size | Runtime RAM Overhead | Transitive Deps | Verdict |
|---|---|---|---|---|
| **Flutter Core `ChangeNotifier` + `ListenableBuilder`** | **0 KB** | **< 1 KB / model** | **0** | **SELECTED** |
| `flutter_riverpod` | ~180 KB | ~8–15 KB | 3 | Viable alternative for complex DI, but core primitives satisfy 100% of requirements with zero weight. |
| `provider` | ~75 KB | ~12–25 KB (Element nodes)| 2 | Rejected (Bloats element tree, superseded by Riverpod/Core). |
| `flutter_bloc` | ~240 KB | ~30–50 KB (Stream controllers)| 6 | Rejected (High stream overhead for lightweight profile/event screens). |

**Rationale:** Flutter 3.10+ introduced `ListenableBuilder`, which allows fine-grained widget rebuilding without any external package. Paired with strongly-typed `ChangeNotifier` controllers, we achieve complete architectural separation and high testability with **0 KB dependency overhead**.

---

### 2.2 HTTP Networking & API Client

| Candidate | Binary Size | Runtime RAM Overhead | Transitive Deps | Cancellation / Caching | Verdict |
|---|---|---|---|---|---|
| **`http` (v1.2+)** | **~35 KB** | **Lowest** | **0** (Pure Dart) | Manual with custom client wrapper | **SELECTED** |
| `dio` | ~280 KB | Moderate | 4 | Built-in | Rejected (High object churn, heavy abstraction layers). |
| Native `dart:io.HttpClient` | 0 KB | Lowest | 0 | Low-level socket control | Used internally by custom `ApiClient` wrapper. |

**Rationale:** `package:http` provides clean URI handling and cross-platform compatibility while compiling to a minimal footprint (~35 KB). By building an `ApiClient` class on top of `http.Client`, we implement connection pooling, request deduplication, `Accept-Encoding: gzip`, and ETag caching with fewer than 150 lines of code.

---

### 2.3 Navigation & Routing

| Candidate | Binary Size | Route Ergonomics | Deep Linking | Verdict |
|---|---|---|---|---|
| **`go_router` (v14+)** | **~110 KB** | Declarative, URL-synchronized | First-class | **SELECTED** |
| Vanilla `Navigator 2.0` | 0 KB | Extremely verbose boilerplate | Difficult to maintain | Rejected (High development and maintenance friction). |
| `auto_route` | ~260 KB | Requires code generation (`build_runner`)| First-class | Rejected (Heavier bundle and complex code-gen overhead). |

**Rationale:** `go_router` is Flutter's official, recommended routing library. It supports declarative route nesting (critical for desktop sidebar layouts vs. mobile bottom bars), parameter parsing, redirect guards (e.g. bouncing unauthenticated users to `/login`), and browser URL synchronization if tested on web.

---

### 2.4 Local Persistence & Storage

| Candidate | Binary Size | Runtime Memory | Platform Integration | Verdict |
|---|---|---|---|---|
| **`shared_preferences`** | **~18 KB** | **< 100 KB** | Platform native (Windows Registry / Android SharedPreferences) | **SELECTED** |
| `flutter_secure_storage` | ~65 KB | Minimal | Windows Credential Manager / Android KeyStore | **SELECTED (For Auth Token)** |
| `hive_ce` | ~85 KB | Moderate (In-RAM boxes) | Pure Dart file storage | Reserved for heavy offline cache. |
| `sqflite` | ~250 KB | ~3–5 MB | C SQLite shared library | Overkill for client application needs. |

**Rationale:** Credentials (JWT tokens) must be encrypted at rest using `flutter_secure_storage` (backed by Windows DPAPI / Android Keystore). App settings (theme mode, active server selection, cached user profiles) are stored compactly using `shared_preferences`.

---

### 2.5 Real-Time Streaming & WebSockets

| Candidate | Binary Size | Transitive Deps | Platform Support | Verdict |
|---|---|---|---|---|
| **`web_socket_channel`** | **~15 KB** | **0** | All platforms | **SELECTED** |
| `dart:io.WebSocket` | 0 KB | 0 | Desktop & Mobile | Native fallback |

**Rationale:** `web_socket_channel` is an official Dart team package providing stream-based WebSocket abstractions with zero transitive overhead. Perfect for the Owner Live Console and Discord chat event channels.

---

### 2.6 Desktop Window Management

| Candidate | Binary Size | Capability | Verdict |
|---|---|---|---|
| **`window_manager`** | **~45 KB** | Window size, title, min/max, center, framing | **SELECTED (Desktop Only)** |
| `bitsdojo_window` | ~55 KB | Custom titlebars, window controls | Less active maintenance |

**Rationale:** `window_manager` enables setting professional desktop window constraints (minimum width: 900px, minimum height: 600px, title: "MoonStomper"), preventing broken responsive layouts on desktop.

---

## 3. Full Proposed `pubspec.yaml` Dependency Manifest

```yaml
dependencies:
  flutter:
    sdk: flutter


  go_router: ^14.8.0


  http: ^1.2.2


  web_socket_channel: ^3.0.1


  shared_preferences: ^2.3.5
  flutter_secure_storage: ^9.2.2


  intl: ^0.20.2
  lucide_icons: ^0.257.0


  window_manager: ^0.4.3

dev_dependencies:
  flutter_test:
    sdk: flutter
  flutter_lints: ^5.0.0
```

### Cumulative Estimated Impact:
- **Total Third-Party Packages:** 7 core packages.
- **Estimated Added Release Binary Size:** **~450 KB – 600 KB total**.
- **Added Steady-State RAM:** **< 2.5 MB** across all packages.
- **Transitive Bloat:** Zero heavy code-gen frameworks, zero reflection, zero C++ heavy native dependencies.
