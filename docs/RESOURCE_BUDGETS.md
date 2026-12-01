# RESOURCE BUDGETS & ACCEPTANCE CRITERIA

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Performance Engineering Specialist, Systems Architect  

---

## 1. Objective & Methodology

Resource budgets are hard engineering constraints that govern every architectural, dependency, and widget design decision. 
In the previous architecture, WebView2 and Capacitor allocated 160–250 MB RAM on desktop and 120–210 MB RAM on mobile simply to boot an empty Chromium context.

The Flutter application must achieve a **meaningful, measurable reduction in resource consumption** across all target environments while delivering superior UI responsiveness and complete functional parity.

---

## 2. Platform-Specific Resource Budgets

### 2.1 Memory (RAM) Budgets

| Target Platform & Environment | Baseline (Original Shell) | Flutter Budget (Idle) | Flutter Budget (Active) | Flutter Ceiling (Peak) | Maximum Permitted Dart Heap |
|---|---|---|---|---|---|
| **Low-End Android (2 GB – 3 GB RAM)** | ~140 MB PSS | **< 55 MB PSS** | **< 85 MB PSS** | **110 MB PSS** | < 18 MB |
| **Mid-Range Android (4 GB – 8 GB RAM)** | ~185 MB PSS | **< 68 MB PSS** | **< 105 MB PSS** | **135 MB PSS** | < 25 MB |
| **High-End Android (8 GB+ RAM)** | ~220 MB PSS | **< 80 MB PSS** | **< 125 MB PSS** | **160 MB PSS** | < 35 MB |
| **Low-Spec Desktop (4 GB – 8 GB RAM)** | ~185 MB Working Set | **< 75 MB Working Set** | **< 110 MB Working Set** | **140 MB Working Set** | < 22 MB |
| **Standard Desktop (16 GB+ RAM)** | ~240 MB Working Set | **< 95 MB Working Set** | **< 135 MB Working Set** | **175 MB Working Set** | < 35 MB |
| **Render Backend (512 MB Container)** | 162 MB / 68 MB RSS | **< 70 MB (Standby)** | **< 180 MB (Primary)** | **210 MB RSS (Ceiling)** | < 35 MB V8 Heap |

> **Measurement Rules:**
> - Android memory must be measured as **Proportional Set Size (PSS)** via `adb shell dumpsys meminfo` or Android Profiler, never superficial Dalvik/Dart heap alone.
> - Windows Desktop memory must be measured as **Private Working Set** via Windows Performance Monitor / Sysinternals `Process Explorer`.

---

### 2.2 Startup Latency & Responsiveness Budgets

| Metric | Baseline Shell | Target Flutter Budget | Acceptance Threshold |
|---|---|---|---|
| **Cold Startup Time (Desktop)** | 2,150 – 3,400 ms | **< 950 ms** | **< 1,200 ms** |
| **Warm Startup Time (Desktop)** | 1,200 – 1,800 ms | **< 400 ms** | **< 500 ms** |
| **Cold Startup Time (Mid-Range Mobile)**| 1,850 – 2,900 ms | **< 1,100 ms** | **< 1,400 ms** |
| **Warm Startup Time (Mid-Range Mobile)**| 950 – 1,400 ms | **< 350 ms** | **< 450 ms** |
| **Screen Transition Latency** | 220 – 480 ms (DOM rebuild) | **< 16 ms (60 FPS)** | **< 33 ms (30 FPS worst-case)** |
| **Frame Time (Scrolling)** | Periodic drops (15–30 FPS) | **< 16.6 ms (Target 60 FPS)** | No frame > 33.3 ms |

---

### 2.3 Network & Bandwidth Budgets

| Network Metric | Baseline Web/Shell | Flutter Target Budget | Reduction Percentage |
|---|---|---|---|
| **Release Download Size (Windows)** | 355 KB (Installer only)* | **< 28 MB (Standalone Self-Contained Exe/Zip)** | *Eliminates 200MB Chromium dependency |
| **Release Download Size (Android APK)** | 4.63 MB (Thin bootloader)* | **< 22 MB (Complete Offline-Capable APK)** | *Includes all native rendering engines |
| **Initial Login / Session Data Transfer** | 4.82 MB | **< 1.20 MB** | **-75.1%** |
| **Normal 15-Minute Session Transfer** | 3.65 MB | **< 0.65 MB** (with ETags & Gzip) | **-82.2%** |
| **Background Network Consumption** | ~18 KB/min (8s safety poll)| **0.0 KB/min (Stream paused on background)**| **-100% idle background drain** |
| **Repeated Route Navigation Payload** | 180 – 350 KB per page | **0 KB (304 Not Modified)** | **-100% on unchanged data** |

---

### 2.4 Local Storage & Cache Budgets

| Storage Dimension | Hard Budget Ceiling | Mitigation & Enforcement Mechanism |
|---|---|---|
| **Installed Binary Footprint** | < 60 MB | Compiled AOT with debug symbols stripped (`--split-debug-info`). |
| **In-Memory Image Cache** | 20 MB | `PaintingBinding.instance.imageCache.maximumSizeBytes = 20 * 1024 * 1024`. |
| **Persistent Disk Storage** | < 30 MB | Bounded LRU cache; expired wiki and profile caches purged on startup. |
| **Temporary / Upload Files** | < 10 MB | Temporary cache files flushed on app shutdown. |

---

## 3. Strict Acceptance Criteria Gate

A build or release is considered **UNACCEPTABLE** if any of the following occur:
1. Process Private Working Set on Windows exceeds **140 MB** during normal active browsing.
2. Android PSS exceeds **110 MB** on a 3 GB device.
3. Uncaught exceptions or UI frame stutters (> 50 ms freeze) occur during navigation.
4. Memory grows monotonically over a 15-minute soak session without garbage collection recovery.
5. In-flight network requests are duplicated or fire continuously in the background while the app is paused.
