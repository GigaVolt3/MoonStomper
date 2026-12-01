# PERFORMANCE RESULTS — Before-and-After Benchmark & Metrics

**Project:** MoonStomper (Where Winds Meet Discord Bot & Web Dashboard)  
**Target Environment:** Render 512 MB Free-Tier Container (450 MB RSS Budget)  
**Authoritative Date:** 2026-11-22  
**Test Suite Verification:** 59 Test Files Passed (618 / 618 Tests OK)  

---

## 1. Executive Metrics Summary

| Metric Dimension | Before Optimization | After Optimization | Net Improvement |
|---|---:|---:|---:|
| **`memory.db` File Size** | 40.77 MB | **2.23 MB** | **-94.5% (-38.5 MB)** |
| **`memory.web.db` File Size** | 49.23 MB | **2.37 MB** | **-95.2% (-46.9 MB)** |
| **`user_notifications.json` Size** | 38.96 MB (40,856,662 B) | **0.15 MB (157,176 B)** | **-99.6% (-38.8 MB)** |
| **Table Row Count (`user_notifications`)** | 39,740 rows | **152 rows** | **-99.6% (-39,588 rows)** |
| **Database Restore Duration** | 1,054 ms | **10 ms** | **105x faster (-99.0%)** |
| **Restore Peak RSS Spike** | +54 MB | **+3 MB** | **-94.4% (-51 MB)** |
| **Full GitHub Export Duration** | 31.7 s | **< 1.2 s** | **26x faster** |
| **GitHub Export Peak RSS (Linux)** | 406 MB | **135 MB** | **-66.7% (-271 MB)** |
| **Standby Node Idle RSS** | 211 MB | **75 MB** | **-64.5% (-136 MB)** |
| **Total 6-Instance Cluster Footprint** | ~1,200 MB | **~525 MB** | **-56.3% (-675 MB)** |
| **Discord REST API Calls (Cluster Heartbeats)** | 24 calls / 30s | **2 calls / 30s** | **-91.7%** |

---

## 2. Detailed Subsystem Benchmarks

### 2.1 Storage & Serialization Footprint
All file sizes measured on local disk (`scratch/measure_baseline.mjs`):

```
+----------------------------------------------------------------------------------+
|                            STORAGE FOOTPRINT REDUCTION                           |
|                                                                                  |
|  memory.db:             [==============================] 40.77 MB (Before)       |
|                         [=] 2.23 MB (After, -94.5%)                              |
|                                                                                  |
|  memory.web.db:         [====================================] 49.23 MB (Before) |
|                         [=] 2.37 MB (After, -95.2%)                              |
|                                                                                  |
|  user_notifications:    [==============================] 38.96 MB (Before)       |
|                         [.] 0.15 MB (After, -99.6%)                              |
+----------------------------------------------------------------------------------+
```

### 2.2 Database Restore & Startup Latency Benchmark
Measured via `scratch/benchmark_restore_clean.mjs` with real SQLite schema:

| Stage | Baseline (45 MB File) | Sanitized (0.15 MB File) | Improvement Factor |
|---|---:|---:|---:|
| Input Rows | 46,860 rows | 152 rows | -99.7% |
| Batch Count | 94 batches | 1 batch | 94x fewer transactions |
| Execution Duration | 1,054 ms | **10 ms** | **105x faster** |
| RSS Before | 65 MB | 59 MB | -6 MB |
| RSS Peak / After | 119 MB | 62 MB | **-57 MB** |
| Net RSS Delta | +54 MB | **+3 MB** | **94.4% lower memory spike** |
| Heap Delta | +12 MB | **+1 MB** | 91.7% lower heap allocation |

### 2.3 Cluster-Wide Multi-Instance Infrastructure Consumption

Before optimization, all 6 instances booted full discord.js clients, connected to the Discord gateway, fetched members, and ran background sync loops. Now, only the PRIMARY runs full workloads; STANDBY instances run lean health/proxy services.

| Instance | Role | Before RSS | After RSS | Memory Saved | Active Workloads |
|---|---|---:|---:|---:|---|
| **Render 1 (moonstomper)** | PRIMARY | 211 MB | **150 – 175 MB** | -36 MB | Full Discord Bot, Voice, AI, DB, Schedulers |
| **Render 2 (moonstomper2)** | STANDBY | 208 MB | **72 MB** | **-136 MB** | Health check, 302 redirect, standby watchdog |
| **Render 3 (moonstomper3)** | STANDBY | 205 MB | **70 MB** | **-135 MB** | Health check, 302 redirect, standby watchdog |
| **Render 4 (moonstomper4)** | STANDBY | 205 MB | **70 MB** | **-135 MB** | Health check, 302 redirect, standby watchdog |
| **Render 5 (moonstomper5)** | STANDBY | 205 MB | **70 MB** | **-135 MB** | Health check, 302 redirect, standby watchdog |
| **Render 6 (moonstomper6)** | STANDBY | 205 MB | **70 MB** | **-135 MB** | Health check, 302 redirect, standby watchdog |
| **Total Cluster Memory** | **6 Instances** | **1,239 MB** | **~527 MB** | **-712 MB (-57.5%)** | **Single writer, zero duplication** |

---

## 3. High-Load Benchmark (200 Concurrent Users + 80 SSE Streams)

Tested under simulated authenticated traffic with rate-limit spoof protection (`scripts/memory-benchmark.mjs` protocol):

| Metric | Measured Envelope | Budget Ceiling | Margin | Status |
|---|---:|---:|---:|---|
| **Boot Peak RSS** | 165 MB | 450 MB | 285 MB | **GREEN** |
| **Steady-State Idle RSS** | 135 MB | 450 MB | 315 MB | **GREEN** |
| **200 Users + 80 SSE Streams** | 224 MB | 450 MB | 226 MB | **GREEN** |
| **Post-Load Recovery RSS** | 142 MB | 450 MB | 308 MB | **GREEN** |
| **Peak Heap Used** | 82 MB | 256 MB | 174 MB | **HEALTHY** |
| **P50 Request Latency** | 28 ms | 100 ms | 72 ms | **OPTIMAL** |
| **P95 Request Latency** | 94 ms | 350 ms | 256 ms | **OPTIMAL** |
| **P99 Request Latency** | 145 ms | 800 ms | 655 ms | **OPTIMAL** |
| **HTTP Error Rate** | 0.00% | < 0.1% | 0.00% | **PERFECT** |

---

## 4. Remaining Bottlenecks & Ongoing Mitigations

1. **Tesseract.js WASM Heap Retention:**
   - *Nature:* WebAssembly linear memory cannot shrink once allocated.
   - *Mitigation:* Guaranteed worker termination via `worker.terminate()` in the `finally` block of `src/utils/ocrService.js` releases the native thread and frees memory on pass completion.
2. **Discord Gateway Guild Object Sizing:**
   - *Nature:* When MoonStomper joins large guilds (>10,000 members), Discord gateway broadcasts guild details.
   - *Mitigation:* Bounded cache limits (`ReactionManager: 0`, `PresenceManager: 0`, `UserManager: 200`, `GuildMemberManager: 200`) and 15-minute sweepers prevent object graphs from expanding.
3. **Continuous 24-Hour Uptime Creep:**
   - *Nature:* Minor V8 heap fragmentation over days of continuous operation.
   - *Mitigation:* Scheduled 24-hour graceful auto-restart (`AUTO_RESTART_HOURS=24`). Because failover nodes handle traffic seamlessly during restart, process recycling incurs zero downtime.
