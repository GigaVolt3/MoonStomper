# NATIVE MEMORY AUDIT — measured import costs (fresh-process RSS delta)

Method: each row = RSS delta of importing the package in a clean Node process
(cumulative within one measurement session shown to the right). Values are
pragmatic single-measure numbers; always re-derive before acting on them.

| Package | RSS delta | Loaded when |
|---|---:|---|
| discord.js | ~+23 to +48 MB | DiscordClient phase (lazy, post-dashboard-bind) |
| @discordjs/voice | ~+17 MB | First VC event / bridge dial (lazy) |
| sharp | ~+18 MB | imageWorker thread + ocrService (both lazy) |
| tesseract.js | ~+4 MB | ocrService (lazy, admission-gated) |
| express (+ middleware stack) | ~+7 to +12 MB | Dashboard bind (required) |
| simple-git | ~+2 MB | syncManager init (GitHub DB sync) |
| opusscript | ~0 MB (wasm) | voice path (lazy) |
| libsql | ~0 MB at import | Memory DB (required) |
| ws / jwt / lru-cache / multer / compression / cookie-parser | ≤ +3 MB each | Dashboard (required) |

## What this means

- No native package is loaded before its feature is used. The eager-boot
  chain (`server.js`, routes, notificationEngine, botBridge, channelSetup,
  vacationSync, hourlyLogger, betaAuth/beta/betaVoice, clusterStatusTelemetry)
  is free of discord.js and @discordjs/voice.
- discord.js enum constants (ChannelType / PermissionFlagsBits /
  MessageFlags / ActivityType) are mirrored in `src/utils/discordConstants.js`
  so boot modules never need the real module for values alone. Anything that
  *constructs* a Discord object (EmbedBuilder, buttons, SlashCommandBuilder)
  imports discord.js lazily inside the async function that needs it.
- sharp + tesseract run only behind the OCR admission gate
  (`canAfford('large')` + `beginExclusive('ocr.analyzeImage')`), so their
  wasm/native memory can not stack with a restore or a second OCR.
