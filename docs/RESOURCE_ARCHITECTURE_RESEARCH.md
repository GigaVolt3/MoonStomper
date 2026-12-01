# RESOURCE ARCHITECTURE RESEARCH: EXTREME OPTIMIZATION

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Performance Engineering Specialist, Network Optimization Engineer  

---

## 1. The Core Optimization Mandate

The primary motivation of migrating from the WebView wrappers (`beta/pc/wrapper.cs` and `beta/mobile/`) to Flutter is **resource efficiency and user experience**.
A webview shell wastes immense host memory: Chromium spawns separate processes for GPU, rendering, audio, and networking, totaling 160–250 MB RAM on desktop and 120–210 MB on mobile.

However, Flutter does not magically consume less memory unless its runtime and widget architecture are purposefully engineered for resource boundaries. This research documents the five core resource vectors and their architectural mitigations:
1. **RAM Optimization:** Dart heap, native GPU textures, and leak-free lifecycles.
2. **CPU Optimization:** Elimination of layout thrashing, idle wakeups, and unnecessary rebuilds.
3. **Bandwidth Optimization:** HTTP compression, conditional caching, request batching, and dedup.
4. **Storage Optimization:** Bounded disk caches and compact serialization.
5. **Battery & Power Management:** Eliminating unmetered polling and background wake locks.

---

## 2. RAM Optimization Architecture

```
+---------------------------------------------------------------------------------+
|                                 Total Process RAM                               |
|                                                                                 |
|  +---------------------------+  +----------------------+  +------------------+  |
|  |     Dart Managed Heap     |  | Native Graphics RAM  |  | OS & Engine RSS  |  |
|  |  - ViewModels & State     |  | - Decoded GPU Texturs|  | - Flutter.dll/so |  |
|  |  - In-flight Data Models  |  | - Bounded ImageCache |  | - Impeller ctx   |  |
|  |  - List Controller Trees  |  | - Window Swapchain   |  | - Thread Stacks  |  |
|  |                           |  |                      |  |                  |  |
|  | Target: 10 – 25 MB        |  | Target: 15 – 30 MB   |  | Target: 25 – 40MB|  |
|  +---------------------------+  +----------------------+  +------------------+  |
|                                                                                 |
|                      Target Total Working Set: 50 – 95 MB                       |
|               (Compared to 175 – 289 MB for WebView2 / Capacitor)               |
+---------------------------------------------------------------------------------+
```

### 2.1 Bounded In-Memory Image Cache
By default, Flutter's `ImageCache` retains up to 1000 images and 100 MB of native memory (`PaintingBinding.instance.imageCache`). On mobile devices and budget laptops, this allows stale profile avatars and wiki screenshots to consume dozens of megabytes.
- **Architectural Solution:**
  ```dart
  void configureMemoryBounds() {
    PaintingBinding.instance.imageCache.maximumSize = 100;
    PaintingBinding.instance.imageCache.maximumSizeBytes = 20 * 1024 * 1024;
  }
  ```

### 2.2 Image Decode Downscaling via `ResizeImage`
Never decode full-resolution images into GPU memory when displaying small UI components.
- An avatar displayed at $40 \times 40$ points on a $3\times$ display requires at most $120 \times 120$ pixels.
- Raw download: $1024 \times 1024$ RGBA = $4.19\text{ MB}$ uncompressed.
- Resized decode: $120 \times 120$ RGBA = $57.6\text{ KB}$ (73x reduction).
- We wrap all network image decoders in `ResizeImage(provider, width: 120, height: 120)`.

### 2.3 Eliminating Memory Leaks through Deterministic Disposal
In long-running client applications, memory leaks occur when controllers, streams, or listeners hold strong references to unmounted widgets.
- **Rules Enforced:**
  1. Every `StatefulWidget` owning a `TextEditingController`, `ScrollController`, or `AnimationController` must invoke `.dispose()` inside `void dispose()`.
  2. Every stream subscription (e.g. SSE message streams, WebSocket channels) must be cancelled in `dispose()`.
  3. `ChangeNotifier` listeners must use weak references or be explicitly removed upon route pop.

---

## 3. CPU & Frame Performance Optimization

### 3.1 Minimizing Widget Tree Rebuilds
- **Aggressive Use of `const` Constructors:** In Flutter, `const` widgets are instantiated at compile time and reused across all rebuild frames, reducing young-generation garbage collector allocations to zero.
- **Isolated Rebuild Boundaries with `ListenableBuilder`:** Rather than wrapping entire scaffold trees in state observers, wrap only the exact leaf widget (e.g., the unread badge or the button spinner) that requires updating.
- **`RepaintBoundary` on Dynamic Subtrees:** Wrap animated or high-frequency rendering components (e.g. streaming AI chat text or live latency indicators) in `RepaintBoundary` to prevent raster repainting of the surrounding static navigation shell.

### 3.2 List Virtualization via `ListView.builder`
Never use `Column(children: ...)` or `SingleChildScrollView` with long lists of items (such as 100+ Discord messages, server members, or wiki articles).
- Use `ListView.builder` with `cacheExtent: 150.0`.
- Flutter only creates and lays out widgets that are currently visible within the viewport plus a 150px buffer. Offscreen list tiles are destroyed and recycled, maintaining flat CPU and memory consumption regardless of list length.

---

## 4. Bandwidth & Network Payload Engineering

### 4.1 Conditional Requests with ETags (`304 Not Modified`)
The current web dashboard repeatedly requests full JSON arrays for `/api/user/events`, `/api/wiki/pages`, and `/api/my-guilds`.
- In Flutter, our `ApiClient` saves the HTTP `ETag` header from responses.
- Subsequent requests include `If-None-Match: "<etag>"`.
- When data is unchanged, the Express backend responds with `304 Not Modified` and an **empty body** ($0\text{ bytes}$ data payload).
- This reduces network data transfer on repetitive screen navigation by **up to 98%**.

### 4.2 Transparent Compression (`Accept-Encoding: gzip, br`)
The Node.js backend already includes `compression` middleware.
Our Flutter `ApiClient` explicitly sends:
```
Accept-Encoding: gzip, deflate, br
```
And handles stream decompression natively, shrinking JSON payloads by **60% to 85%**.

### 4.3 In-Flight Request Deduplication
When multiple UI components request the same data simultaneously (e.g. user profile loaded in both TopBar and Nameplate), the `ApiClient` checks an internal pending `Map<String, Future<dynamic>>`.
- If a request for `/api/user/profile` is already in flight, the second call shares the existing Future.
- Prevents double-fetching and cuts initial page load requests in half.

---

## 5. Battery & Background Execution

### 5.1 Elimination of the 8-Second Safety Poll
The original shell app ran an 8-second polling timer (`setInterval(check, 8000)`) to compensate for multi-render failovers. This timer prevented Android devices from entering deep sleep (Doze mode) and kept desktop CPUs from reaching low-power C-states.
- In Flutter, we replace polling with **Event-Driven Resilience**:
  1. The app maintains an active SSE stream.
  2. If the connection drops or the device wakes from sleep, the `ApiClient` detects the socket disconnect and initiates an exponential-backoff reconnect ($1\text{s} \to 2\text{s} \to 4\text{s} \to \max 30\text{s}$).
  3. When the app is minimized/backgrounded, active streaming sockets are paused, saving battery and data.

### 5.2 Respecting Device Lifecycle
By listening to `WidgetsBindingObserver.didChangeAppLifecycleState`:
- On `AppLifecycleState.paused` or `detached`: Stop heartbeat timers, close idle streams, flush memory caches.
- On `AppLifecycleState.resumed`: Re-verify token validity, issue lightweight `304` conditional updates, and restore real-time listeners.
