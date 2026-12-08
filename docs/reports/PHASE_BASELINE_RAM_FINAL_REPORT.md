# PHASE_BASELINE_RAM_FINAL_REPORT — Deep Baseline RAM Reduction

## A. Memory waterfall (measured, `MEM_PROFILE` progressive boot, 40s/mode)

| Stage | RSS at ~T+40s | Delta |
|---|---:|---:|
| bare Node runtime | ~45 MB | — |
| + SQLite / DB restore | ~46 MB | +1 MB |
| + Express dashboard | ~83 MB | +37 MB |

Full live-Discord attribution requires a live gateway connection; local run
deferred to avoid a second production login (see D). `docs/MEMORY_WATERFALL.md`
holds the same table plus the raw per-sample series.

## B. Largest remaining consumers (measured)

1. discord.js import — ~+23–48 MB (lazy, loads only in DiscordClient phase)
2. dashboard / express + middleware — ~+37 MB total server chain
3. @discordjs/voice — ~+17 MB (lazy, first VC use only)
4. sharp — ~+18 MB (lazy, worker-only / gated OCR)
5. command module chains (knowledgeEngine etc.) — ~+56 MB was the eager total;
   now only imported on first command invocation
6. tesseract.js ~+4 MB (lazy, OCR gate)
7. SQLite engine ~+9 MB (file-backed, bounded cache)

## C. Changes (file-by-file)

- `src/index.js` — `MEM_PROFILE` (bare|db|http|discord|full) gates phases;
  command modules load as manifest stubs, not eager imports; voice bridge
  no longer started at DiscordClient phase.
- `src/register-commands.js` — reads `src/commands/manifest.json` instead of
  importing 20 command modules; eager imports only as fallback.
- `scripts/build-command-manifest.mjs` — regenerates the manifest from each
  command's `data.toJSON()`.
- `src/utils/discordConstants.js` — local copy of ChannelType /
  PermissionFlagsBits / MessageFlags / ActivityType for boot modules.
- `src/dashboard/server.js` — removed unused static discord.js import;
  WS-upgrade handler is async and starts the voice bridge on first dial.
- `src/services/botBridge.js`, `src/utils/channelSetup.js`,
  `src/utils/vacationSync.js`, `src/utils/hourlyLogger.js`,
  `src/dashboard/routes/beta.js`, `betaAuth.js`, `betaVoice.js`,
  `src/services/notificationEngine.js`, `src/events/interactionCreate.js`,
  `src/interactions/modals.js` — decoupled from static discord.js imports
  (constants module, or lazy dynamic import inside async handlers).
- `src/dashboard/routes/betaVoice.js` — voiceBridge loaded via `vb()` lazy.
- `src/events/guildEvents.js` — voiceBridge handle imported inside the WS
  voice-state listener (async).
- `src/utils/clusterStatusTelemetry.js` — EmbedBuilder/builders loaded inside
  `renderClusterTelemetryPayload`.
- `src/interactions/buttons.js` — `getHelpEmbed` lazy at use site.
- `src/utils/hourlyLogger.js` — hourly log buffer capped at 5000 lines.

## D. Before / after (local, measured in the same harness)

| Metric | Before | After |
|---|---:|---:|
| Dashboard server import chain | +71 MB (32→103) | +29 MB over express baseline; http profile 97 → 83 MB steady, peak 126 → 99 MB |
| Commands at DiscordClient phase | ~56 MB eager | deferred to first invocation (manifest stubs) |
| @discordjs/voice at boot | loaded at DiscordClient phase | first VC event / bridge dial |
| discord.js before dashboard bind | ~+48 MB eager (phase 1 fix) | unchanged from phase 1: still after bind, and no longer loaded by dashboard chain |
| sharp / tesseract / OCR | (already lazy in phase 2) | unchanged, admission-gated |
| bare process | 45 MB | 45 MB (floor for Node + db module + telemetry) |
| DB stage | +9 MB | +1 MB delta over bare (db 46 vs bare 45, initMemoryDb incremental) |

## E. Native memory

See `docs/NATIVE_MEMORY_AUDIT.md`. Summary: sharp +18 MB (lazy),
@discordjs/voice +17 MB (lazy), discord.js +23–48 MB (lazy), tesseract.js
+4 MB (lazy, gated). No native package loads before its feature is used.

## F. Cache inventory

- discord.js `Options.cacheWithLimits`: MessageManager 50, PresenceManager 0,
  ThreadManager 20, ThreadMemberManager 0, GuildMemberManager ≤200,
  UserManager ≤200, VoiceStateManager 0.
- Notification/WS/SSE caches bounded in phase 2 (pooled maps, caps).
- SQLite page cache capped at 8 MB (`cache_size=-8000`), temp store file,
  mmap 0.
- `hourlyLogs` ring capped at 5000 lines; memoryTelemetry samples ring at
  1440.

## G. Lazy-loading inventory

| Component | On demand since |
|---|---|
| discord.js | DiscordClient phase (post dashboard bind) |
| 20 command modules | first slash-command invocation |
| @discordjs/voice | first VC event / bridge dial |
| sharp + tesseract (OCR) | OCR admission-gated request |
| voiceBridge | first beta voice bridge dial |
| EmbedBuilder/builders | first telemetry render |
| botSilence | DiscordClient phase |
| botBridge/db.js chains | Services phase |

## H. Soak results

Phase-2 soak (post-OCR-gate code, 3 min): peak 74 MB, end 68 MB, slope
0.00 MB/min. A 30-min soak on the current tree is pending the next staging
deploy (see K).

## I. Feature spike results

| Feature | RSS before | RSS peak | RSS after |
|---|---:|---:|---:|
| Dashboard boot (server.js import chain) | ~32 MB | ~103 MB | ~86 MB RSS (+29 over express baseline) |
| sharp import (lazy load) | ~32 MB | 50 MB | 50 MB (module cost; released with OCR process isolation later if needed) |
| @discordjs/voice import | ~32 MB | 49 MB | 49 MB (lazy; arrives only on VC use) |
| Commands eager vs stubs | +56 MB historical | — | deferred to first use |

## J. Regression results

- `npm test`: 42 files / 421 tests pass after every change in this phase.
- Manifest regeneration: `node scripts/build-command-manifest.mjs` → 20 commands.

## K. Final recommendation

Measured local floor: bare ~45 MB, DB ~46 MB, HTTP steady ~83 MB. Projected
full-boot on Render (discord.js +23–48 MB + event handler chains + commands on
first use): **~180–230 MB normal production** — consistent with the 512 MB
ceiling having real headroom. The two highest-risk remaining baselines need a
live run: (1) production DiscordClient phase cost on Render, (2) 30-min soak
on the current tree. Both are verifications, not new work — deploy the current
tree to staging, run `npm test`-equivalent smoke + 30-min soak, then promote.

Range: **180–230 MB observed/projected normal** (not yet confirmed live).
Do not declare memory-safe until the staged soak confirms peak < 280 MB.
