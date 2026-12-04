# MoonStomper Changelog

## [1.0.31] - 2026-12-05

### Added
- **Unified Differential Update System (Android BSDIFF + Windows Velopack):**
  - **Android (`BSDIFF40`):** Implemented streaming `BZip2` + `BSDIFF40` patch reconstruction against the installed signed APK (`sourceDir`) inside a background isolate, native `PackageInstaller` session verification (SHA-256, package ID, version, and signing certificate checks), resumable HTTP `Range` downloads, storage/permission checks, and automatic full-APK fallback.
  - **Windows (`Velopack`):** Integrated Velopack (`vpk` + `Update.exe`) with `--veloapp-*` lifecycle hooks in `main.cpp`, delta `.nupkg` chaining, SHA-256 verification, portable distribution compatibility, one-time safe migration from legacy NSIS setups, and user-data preservation outside `current/`.
  - **Cloudflare Worker & Backend:** Added `/android/manifest.json`, `/android/patches/:filename`, `/android/apks/:filename`, `/windows/releases.win.json`, and `/windows/packages/:filename` streaming routes with `Range` (`206`), `X-Checksum-Sha256`, and immutable vs revalidated cache policies, plus enriched `/api/updates/manifest` (`protocol=2`) backward-compatible with `<= 1.0.30`.
  - **Unified Update UI & Release Automation:** Added separate download and reconstruction progress bars, bandwidth-savings metrics, cancellation, mandatory update banners, active voice-call restart protection, and automated GitHub Actions + CLI patch/delta generation and two-phase release verification.

## [1.0.30] - 2026-12-04

### Added
- **Private Pure-P2P Voice Calls (DMs & Group Chats):** Added direct P2P WebRTC voice calling inside private DMs and Group Chats on both Web (`/messages` & Discord clone shell) and Flutter (`MessagesScreen`), using `dm:<conversationId>` P2P signaling rooms without connecting any Discord bot bridge, with mute, deafen, live peer badges, and leave controls.
- **Group Invite Link Creation & Solo Invite Groups:** Automatically generates a shareable `inviteCode` on group creation, supports `allowEmpty: true` to create an invite-ready group before adding members, and upgrades the Invite dialog so users can join via invite link/code, copy/rotate the active group's invite link, or create a new group and copy its invite link in one step.

### Fixed
- **UUID Private Voice Room Authorization:** Fixed `authorizeVoiceRoom` in `src/dashboard/routes/betaVoice.js` so truncated 32-char `vc-...` room names validate cleanly against full 36-char conversation UUIDs for `dm:` calls.

## [1.0.29] - 2026-12-04

### 🔐 Discord DM OTP Required for Password Creation & Reset
- **Mandatory OTP on creating, updating, or resetting passwords:** Replaced direct `/api/account/password/set` with `POST /api/account/password/request` and `POST /api/account/password/verify` so adding a new password, changing an existing password in **Settings**, or using **Forgot password?** always dispatches a 6-digit Discord DM OTP to the user's Discord ID before updating credentials.
- **Web & Flutter Settings UI:** Added inline Discord OTP entry, resend cooldown, closed-DM invite fallback, and verification state directly inside Flutter Settings -> General (`_AccountPasswordCard`), Web/Desktop Beta Settings (`#settings-modal`), and Web Profile (`userProfile.js`).
- **Forgot Password lookup by Discord username:** `/api/account/reset/request` resolves accounts by Discord username (`discord_username`), normalized handle, or Snowflake ID (and auto-links existing Player Card profiles).

### 🧪 Verification
- Web/Backend: `check-css-tokens` passed, `node --check` passed on modified JS files, Vitest auth/messaging/contract suites passed (`40/40` tests across 7 suites).
- Flutter: `flutter analyze --no-pub` 0 errors/warnings in updated files, `flutter test --no-pub` `201/201` passed, `responsive_audit_test` `AUDIT TOTAL=0` across all 11 viewports.

---

## [1.0.28] - 2026-12-04

### 👤 Unified Discord & Player Card Accounts
- **Discord-only initial sign-up & Player Card sync:** Initial sign-up is handled cleanly through **Discord OAuth** (`Continue with Discord`), automatically creating and syncing the user's messaging account with their Player Card (`profiles` table) including In-Game Name sync (`ensureAccountForSession`, `syncPlayerCardToAppUser`).
- **Add Password in Settings:** Added `POST /api/account/password/set` and a **Quick Password Login** section inside **Settings** (Flutter Settings -> General tab and Web Settings modal / Profile) so users can add a password without Discord OAuth every time.
- **Simple Discord Username + Password Login:** Removed the separate Discord ID OTP signup form across Web and Flutter login screens. Returning users can sign in directly with **Discord Username + Password** (or `Continue with Discord`), with `Forgot password?` reset available if needed.

### 💬 DMs & Group Chats Integrated Inside the Discord Clone
- **Discord Home / DM Switcher (Web & Flutter):** Moved Direct Messages and Group Chats directly inside the Discord Clone UI (`/beta/shell.html` and Flutter `ChatScreen` at `/community-chat`) via the top DM Home button on the far-left Server Rail with live unread badge counts, removing the separate `Messages` navigation tab.
- **Automatic DM Mode & Unread Badges:** Users with or without Discord servers can switch smoothly between Server Channels and Direct Messages/Group Chats on both Desktop and Mobile viewports.

### 🧪 Verification
- Web/Backend: `check-css-tokens` passed, `node --check` passed on all modified JS files, targeted auth/messaging/CSP/tokens Vitest suites passed (40/40 tests across 7 suites).
- Flutter: `flutter analyze --no-pub` 0 errors/warnings in updated files, `flutter test --no-pub` 201/201 passed, `responsive_audit_test` 0 findings across all 11 viewports.

---

## [1.0.27] - 2026-12-04

### 🔐 Discord Bot DM OTP Authentication & Permanent Accounts
- **Server-independent accounts:** Added `app_users` and `otp_verifications` SQLite tables keyed by Discord User ID (Snowflake) with bcrypt password hashing and HMAC-SHA256 6-digit OTPs (5-minute TTL, 5-attempt lockout, 3/10-minute rate limit, single-use invalidation).
- **Auth flows (Web + Native App):** Added Sign Up with Discord DM OTP, Password Sign In, Forgot/Reset Password via Discord DM OTP, Developer Mode User ID tooltip, 6-digit auto-focusing OTP inputs with paste support and 60s resend timer, and closed-DM fallback instructions with conditional server invite CTA.

### 💬 Direct Messages & Group Chats (Web + Desktop/Android)
- **Real-time messaging:** Added `/api/messages/*` REST routes and `/ws/messages` WebSocket hub supporting 1-on-1 DMs and multi-user group chats with live presence, typing indicators, optimistic message updates, and Sent/Delivered/Seen read receipts.
- **Rich interactions & management:** Added reply quotes, edit (`(edited)`), delete for me / everyone, forward, pin/unpin, emoji picker & reactions, in-chat search, user search, 25 MB media/file uploads with lightbox preview, voice notes (web), group admin controls (add/remove/promote/demote/leave, custom name/avatar, invite links), skeleton loaders, and light/dark theme toggle.

### 🧪 Verification
- Web/Backend: ESLint 0 errors, CSS token check passed, targeted auth/messaging/dashboard Vitest suites 81/81 passed.
- Flutter: `flutter analyze` 0 errors/warnings in new/updated files, `flutter test` 200/200 passed, `responsive_audit_test` 0 findings across 11 viewports.

---

## [1.0.26] - 2026-12-02

### 🔊 Audio output switching
- **Bluetooth and headsets now appear mid-call.** The app re-reads the audio device list when the system reports a change, so plugging in a headset or connecting Bluetooth during a call adds it to the picker without rejoining.
- **Quick output switch in the call bar.** A speaker button next to mute/deafen lists every output the platform exposes — speaker, earpiece, Bluetooth headset and wired headset — and marks the active one.
- **Refresh button** in the voice settings sheet for when the list goes stale.
- **Failures are visible.** A rejected switch now shows a message instead of silently keeping the old route, which previously only reached the debug log.

### 🐛 Web
- Site theme now always applies an explicit light/dark choice and defaults to dark instead of following the OS preference, and the roster page gained a light palette.

### 🧪 Verification
- Flutter: 195/195 tests, `responsive_audit_test` total 0, `flutter analyze` 0 errors and 0 warnings.

---

## [1.0.25] - 2026-12-02

### 🐛 Client fixes
- **Voice call cleanup:** ICE recovery timers are now stored and cancelled when a call is left or the screen is disposed. Previously a pending recovery timer could fire after teardown and touch a disposed call session.
- **Dev harness gating:** the development voice harness is now compiled out of release builds behind `kDebugMode`.
- **Mobile cache correctness:** cache TTL is honoured for 304 responses, cached data is scoped per account, and a 401 only ends the session on auth paths instead of on every request.
- **Mobile hardening:** release signing, token storage, the in-app updater and deep-link handling were tightened; Android backup/cleartext policy hardened and the app version is generated into the build.

### 🧹 Code quality (no behaviour change)
- Split the 11 largest Flutter screens and services along their existing seams (18,971 -> 9,507 lines in the mega-files), adding characterisation tests around `VoiceCallService` before decomposition.
- Consolidated repeated `EdgeInsets`, `TextStyle` and inline hex colours into `AppSpacing`, `AppTypography` and `AppColors` tokens, with a token guard in CI. Typography metrics were preserved, verified by 42/42 byte-identical screenshots.

### 🧪 Verification
- Flutter: 195/195 tests, `responsive_audit_test` total 0, `flutter analyze` 0 errors and 0 warnings.
- Node: 1,296 passed / 1 skipped / 0 failed; `eval:ai` 100%.
- Server-side fixes in this cycle are already live on the primary node; this release brings the desktop and Android clients up to the same commit.

---

## [1.0.24] - 2026-11-27

### 🔊 Desktop voice reliability
- Fixed the local speaking indicator on Windows: the desktop level meter exited before its first stats poll whenever `audioLevel` had not been seen yet, so `_inputLevelAvailable` could never flip to true and the badge stayed dark for the whole call. Polling now starts immediately and decays the badge when a peer stops reporting audio.
- The persisted speaker is now applied **before** the first peer connection is created. WebRTC initialises the Windows ADM playout module as soon as a peer/audio track exists; `SetPlayoutDevice` called after that point is ignored, leaving remote audio on the OS default endpoint.

### 🧪 Verification
- Installed v1.0.23 rendered a 550 Hz remote tone to the saved Headphones endpoint (loopback RMS 0.31) and transmitted the selected USBAudio2.0 capture to a browser peer (analyser level ~12), so both media directions work on this machine.
- With the desktop level-meter fix, a live call reports `micLevel=stats` from the first poll.
- 681 JS tests, the Flutter voice suite, and `dart analyze` pass (35 pre-existing infos elsewhere).

---

## [1.0.23] - 2026-11-26

### 🎙️ Windows microphone uplink fixed (peers heard silence)
- Root cause: the Windows flutter_webrtc engine reads the capture endpoint only from `optional: [{sourceId: <id>}]`. It ignores a top-level `sourceId`, treats a top-level `deviceId` as the **playout** device, and when no `sourceId` is present it unconditionally calls `SetRecordingDevice(0)`. Recording index 0 follows the audio backend's enumeration order; on the affected machine it was `CABLE Output (VB-Audio Virtual Cable)`, a virtual endpoint that produces silence. Peers received a connected, enabled track carrying silence while downlink kept working — exactly the reported "phone cannot hear the PC" symptom.
- The client now enumerates capture endpoints before the first `getUserMedia`, resolves the OS default communications endpoint through a new native `getDefaultInput` call, validates a persisted device against the current list, and sends Windows capture ids in the `optional[].sourceId` shape the plugin actually reads. Android/iOS keep the top-level `deviceId` shape their engines expect.
- If a saved endpoint disappears, the client re-resolves the OS default instead of falling back to native device 0. The chosen endpoint and its EC/NS/AGC flags are logged once per capture for support.
- Per-peer captures reuse the same resolved endpoint, so every participant receives the same microphone.

### 🧪 Verification
- End-to-end: a Flutter Windows client captured a 440 Hz tone from the selected endpoint and transmitted it to a browser peer through the real signaling server; the peer decoded 22,715 bytes with a non-zero audio level and a 375 Hz analyser peak (the 440 Hz tone's bin on a 187.5 Hz grid).
- Outbound RTP stats showed `audioLevel=0.089` with continuously increasing `bytesSent`.
- New regression tests cover the Windows `optional[].sourceId` contract, the Android top-level `deviceId` contract, and the no-device case.
- 681 JS tests and the Flutter voice suite pass; `dart analyze` is clean.

---

## [1.0.22] - 2026-11-25

### 🛠️ Windows VC join crash fixed (real root cause)
- Crash dump analysis (fault offset `0xa85d` in `moonstomper_app.exe`) resolved the fault to `flutter::ForwardToHandler` inside the Flutter desktop client wrapper. The failing platform message was 9 bytes — the EventChannel `listen` call for `com.moonstomper.chat/pcm_in`, sent by the Discord bridge when it subscribes to native capture on VC join.
- Root cause: `PcmAudioHandler` and `VoiceAudioHandler` were registered through a **stack-local** `flutter::PluginRegistrarWindows` in `FlutterWindow::OnCreate`. A registrar owns its own `BinaryMessengerImpl`; when the stack object was destroyed at the end of `OnCreate`, its handler map was freed while the engine still held callbacks into it. The first `pcm_out.read` after the freed memory was reused dereferenced garbage and crashed in `ForwardToHandler`.
- Fix: both handlers now register their channels on the engine-owned messenger (`FlutterEngine::messenger()`), which lives for the lifetime of the engine. The temporary registrars are gone.
- This is independent of the 1.0.21 microphone-capture collision fix; that fix remains in place.

### 🧪 Verification
- Two-client desktop harness with the Discord bridge enabled reaches `addTrack`, `data channel ready`, `quality=connected`, and `left cleanly` with no crash in both Debug and Release builds.
- 681 JS tests, 30 Flutter voice tests, `dart analyze` clean.

---

## [1.0.21] - 2026-11-25

### 🛠️ Desktop VC join crash fixed
- Root cause: with the Discord bridge enabled, its native Windows `waveIn` PCM capture and flutter_webrtc's per-peer microphone capture opened the same device concurrently. The second `pc.addTrack()` segfaulted the process (reproduced in a two-client harness; crash at `addTrack begin`, fault offset `0xa85d`).
- The bridge now suspends only its microphone uplink before any peer capture is opened; the WebSocket/Opus downlink stays alive so Discord audio is still heard. Uplink is re-enabled on the next clean join, never during peer churn.
- Native `dispose()`/`close()` calls during teardown no longer raise unhandled `PlatformException`s when flutter_webrtc already released a handle.

### 🧪 Verification
- Two-desktop harness with bridge enabled: previously segfaulted on join; now reaches `data channel ready`, `quality=connected`, and `left cleanly` with no crash and no unhandled exception.
- 681 JS tests, 30 Flutter voice tests, `dart analyze` clean.

---

## [1.0.20] - 2026-11-25

### 🛠️ Full-mesh voice rebuild + reliability hardening
- Browser voice now uses a dedicated `MeshVoiceManager` with W3C perfect negotiation (deterministic polite/impolite roles, rollback, queued ICE), Opus FEC/DTX tuning, ICE restart/rebuild recovery, and per-peer `getVoiceStats()` diagnostics.
- Added WebSocket signaling (`voice:join/peers/peer-joined/peer-left/signal/leave`); legacy REST/SSE clients remain interoperable through inbox mirroring.
- Hardened lifecycle races: join/leave ABA guard, bounded ICE queues, socket connect timeout, peer DOM map, idempotent teardown, and safe handling of malformed WebRTC events.
- Flutter: native calls after `leave()` are aborted cleanly; stats/roster/capture callbacks are epoch- and dispose-guarded; synchronous throws in unawaited callbacks are contained.
- Server: shared upgrade rejection helper, WS ping/pong watchdog, SSE slow-consumer socket teardown, and prototype-free tree maps.

### 🧪 Verification
- 681 backend tests, 30 Flutter voice tests, `dart analyze` clean, Node syntax checks clean.

---

## [1.0.19] - 2026-11-24

### 🛠️ Discord bot audio in the P2P mesh
- The Discord bot is not a WebRTC peer: its downlink arrives on a single WS "anchor" client. The website anchor forwards it into the mesh, but a Flutter anchor previously played it locally only, so other app users could not hear the bot.
- Flutter anchors now relay raw bot Opus frames over the existing `vc-ctrl` data channel; every other client decodes and plays them locally via the native PCM output. Deafen mutes both local and relayed playback.
- Bridge codec setup is shared between direct WS frames and relayed frames, so standby clients can play bot audio without opening their own bot WS.

### 🧪 Verification
- 652 backend + 107 Flutter tests pass; `dart analyze` clean.

---

## [1.0.18] - 2026-11-24

### 🛠️ Voice audit fixes
- **Desktop microphone selection now real:** flutter_webrtc's native engine expects string device ids (`sourceId` on Windows, `deviceId` on Android) and calls `Helper.selectAudioInput` explicitly. The previous web-style `{exact: id}` map silently fell back to capture device 0, producing "connected but silent" calls on machines with virtual/unplugged default inputs.
- **Persisted speaker restored on join:** the saved output device is re-applied after every cold join instead of only after opening the settings dialog.
- **Deafen actually mutes native playback:** remote WebRTC tracks are muted through the audio device module; setting the video renderer's `srcObject` to null never muted audio on mobile/desktop.
- **Settings changes no longer share one track across peers:** `reapplyAudioConstraints` uses the per-peer capture path, preventing stopped/forwarded tracks from being attached to senders.
- **Discord bridge protocol fixed:** Discord→app audio now sends raw PCM bytes (native handlers rejected the previous map), Windows capture is started via the `pcm_in` subscription, standby/anchor role is honored, normal `bye` is retried instead of treated as permanent, and connect/disconnect races no longer leak native capture.
- **Session reliability:** SSE 404 now triggers the same rejoin path as inbox 404; glare rollback is serialized with other negotiations; resume checks failed ICE links and re-applies the bridge; duplicate `leave()` cannot tear down a newly joined session.
- **Backend:** a same-user peer whose SSE stream drops is no longer evicted by a second device joining — only a genuinely TTL-expired peer is collapsed.

### 🧪 Verification
- 652 backend tests, 107 Flutter tests, `dart analyze` clean.
- Live Android↔desktop RTP after all changes: mobile `recv=10807 sent=48609`, PC `recv=47980 sent=10759` (crosswise, ICE connected).

---

## [1.0.17] - 2026-11-24

### 🛠️ Voice input + Discord bot bridge
- **Desktop microphone input:** the microphone selected in Voice & Audio settings is now used for every peer's transmitted capture, not just the local meter. A stale/unplugged device id falls back to the system default instead of leaving the call silent.
- **Discord bot bridge restored as opt-in:** app audio can be linked to the Discord bot via the new "Bridge app audio to Discord bot" toggle (Voice & Audio settings). Bridge failures never break P2P voice. Mute/deafen now gate bridge uplink/downlink, and leaving a call always tears the bridge down.
- The bridge remains off by default because the native PCM path was previously unstable on some Windows audio stacks; summon the bot into the same Discord voice channel before enabling it.

### 🧪 Verification
- Desktop capture verified live: selected VB-Audio input produced bidirectional RTP between two desktop clients; 651 backend + 104 Flutter tests pass.

---

## [1.0.16] - 2026-11-24

### 🛠️ Voice rebuild (Flutter + shared signaling)
- **Silent connections fixed:** remote tracks are now attached even when WebRTC fires `onTrack` with an empty stream list (common on mobile/Unified Plan), so "connected" always has a real audio sink.
- **Reconnect stays in the right channel:** a dropped session captures an immutable room/guild/channel scope before teardown and rejoins the same channel; concurrent rejoins collapse into one task and mute/deafen state is restored.
- **Speaking indicators are per participant:** inbound RTCP audio levels are mapped to the owning track origin instead of lighting up every participant; indicator hangover now spans the stats poll.
- **Reliable recovery:** bounded ICE restarts with a dead-peer rebuild, degraded ICE states are no longer overwritten by stats ticks, lifecycle resume forces a roster sync, and signaling failures cannot abort local cleanup.
- **Mute/deafen fixed:** controls clear the speaking badge, stop outgoing capture, stop remote playback, and newly created peers inherit the current gate state.
- **Optional TURN:** `/api/beta/voice/ice` appends TURN credentials from `VOICE_TURN_*` env vars while keeping the existing STUN list and response shape; `p2pOnly` reflects availability.
- Removed the unused, disconnected `discord_voice_bridge.dart` implementation after confirming it had no references.

### 🧪 Tests / verification
- 651 backend tests + new 7-client multi-client signaling integration suite; 104 Flutter tests (10 new voice reliability regressions).
- Live RTP proven across all six client combinations (website↔website, desktop↔website, Android↔website, Android↔Android, Android↔desktop, desktop↔desktop) using distinct identities and two Android emulators.
- Live channel switch/isolation, server-drop reconnection with RTP resume, CDP offline/online, Android background/foreground, cross-client mute/deafen/speaking flags, and zero-resource teardown all verified. See `docs/VOICE_REBUILD_REPORT.md`.
- **Known limitation:** TURN allocation succeeds against a local TURN server, but headless Chrome emits no relay candidate with the bundled local TURN implementation, so a forced-relay call is not claimed. No external TURN credentials were available.

---

## [1.0.15] - 2026-11-24

### 🚀 New Features
- **Channel-isolated P2P voice:** Flutter, shell and website now join `vc-<channelId>` rooms for a real Discord voice channel, with `vc-beta` kept only as the legacy lobby. Presence, speaking state, offers/answers/ICE and roster/tree events stay inside one channel; joining another channel moves the user instead of adding a second membership.

### 🛠️ Bug Fixes
- **PC microphone silence:** VAD no longer gates the outgoing RTP track. Windows now reads local audio level from WebRTC `media-source` stats, so the mic transmits continuously while unmuted (PTT still gates explicitly). Device switching rebuilds each peer's own capture instead of sharing one native track.
- **Ghost peers on channel switch:** SSE subscription cancellation no longer blocks the `/leave` POST; switching channels removes the old peer, SSE subscriber and roster entry immediately. In-flight frames from the previous room are ignored.
- `/tree` now requires an owned peer id, so an authenticated account cannot read another channel's roster by guessing its room name.

### 🧪 Tests
- 43 signaling tests (7 new channel-isolation regressions), 22 Dart voice tests, full suite 642 vitest + 94 Flutter tests.
- Live harness: desktop↔desktop and desktop↔web RTP both directions; 550 Hz web tone decoded and captured from desktop output; 440 Hz PC mic captured, decoded and measured by the web client; desktop↔Android RTP both directions.

---

## [1.0.14] - 2026-11-24

### 🛠️ Bug Fixes
- **Voice Join Crash:** Disabled automatic Discord bot bridge startup during VC join. Its native PCM path can crash the desktop app on some Windows audio stacks; the P2P voice call no longer depends on it.
- Guarded the bridge's reconnect against concurrent connects and made a failed HTTP upgrade unhandled-exception-free.

---

## [1.0.13] - 2026-11-24

### 🛠️ Bug Fixes
- **Voice Join Crash:** Fixed unhandled WebSocket handshake errors and a duplicate `opus` initialization that crashed both the desktop app and phone whenever a voice channel was joined or the Discord bridge retried.
- Fixed a typed-`Future.catchError` misuse in peer setup that could emit unhandled async errors on connection failures.
- Stub harness now keeps its session token alive during voice joins.

---

## [1.0.12] - 2026-11-24

### 🚀 New Features
- **Unified P2P Voice:** Flutter Android and desktop now join the same `vc-beta` room as the shell client, with SSE signaling, targeted ICE, Opus SDP compatibility, tree-aware peers and real two-way audio. Multi-user sessions, speaking indicators, PTT/VAD, device switching, mute/deafen and connection quality are live across clients.
- **Audio Focus:** Android ducks/restores the microphone on OS audio-focus loss/gain during a call.

### 🛠️ Bug Fixes
- Fixed per-channel Flutter rooms, broadcast ICE candidates, missing data channel and SDP direction corruption that prevented cross-client calls.
- Fixed Windows native audio crashes, mobile voice-stage layout overflows, an Android EventChannel thread crash on join, and repeated WebSocket bridge exceptions.
- Hardened room membership (device identity, ghost-peer reaping) and added capped Discord bridge reconnection.

### 🧪 Tests
- 20 Dart tests and 36 signaling tests, plus real shell/Android/desktop RTP checks and joined-UI screenshots.

---

## [1.0.11] - 2026-11-23

### 🚀 New Features
- **Discord Voice Bridge in the App:** Mobile and desktop clients now speak and hear Discord users through the real authenticated Opus-over-WebSocket bridge, using native PCM capture/playback on both platforms.

### 🛠️ Bug Fixes
- **Windows Plugin Build:** Generated a Dart-only plugin placeholder so fresh clones build without manual CMake edits.
- **Android SDK Compatibility:** Opus native library requires API 21+, now enforced explicitly.

---

## [1.0.10] - 2026-11-23

### 🚀 New Features
- **Real Voice Chat:** Phone and desktop clients now open actual WebRTC audio connections through the existing voice signaling server. Voice channels show live peers instead of mock cards; mute/deafen control real tracks.
- **Voice Overlay & Background:** Android shows a microphone foreground service with an optional floating voice badge; Windows keeps the app window above others during a call.
- **Desktop Notifications:** Windows now shows native toasts (test button in Notifications verifies the pipeline).

### ⚡ Improvements
- **Permission Prompts:** Android requests microphone and notification permission when joining voice instead of failing silently.

### 🛠️ Bug Fixes
- **APK Installation:** Updates are saved to a platform temp directory covered by FileProvider, with a root-path fallback, so the Android installer can open the file.
- **Mock Voice Removed:** Hardcoded "RTC ~22ms", fake peers and decorative mic buttons are gone.

---

## [1.0.9] - 2026-11-23

### 🚀 New Features
- **Automatic App Sign-In:** The browser login page now hands the session straight back to the app on mobile via `moonstomper://auth`, and the app redeems it without asking you to copy a 12-digit code. Desktop keeps its automatic local callback.

### ⚡ Improvements
- **Consistent Post-Login Destination:** Every sign-in path (Discord, demo, code, deep link) lands in the server mirror instead of sometimes stopping on the profile page.
- **Faster Release Detection:** Manual "Check for Updates" now bypasses the release cache, and cached release data expires after 60 seconds instead of 10 minutes.

### 🛠️ Bug Fixes
- **Update Visibility:** Freshly published releases are detected immediately instead of being hidden by a stale cache.
- **Narrow-Screen Login:** Verified the login screen with worst-case long error text at 320-430px; no clipping or overflow.

---

## [1.0.8] - 2026-11-23

### 🚀 New Features
- **Working Android Self-Update:** The "Install Update" button now hands the downloaded APK to the Android package installer via a secure FileProvider URI. Updates no longer stop at "Downloaded" with no way to install.

### ⚡ Improvements
- **Discord-Like Mobile Switching:** A compact always-visible server rail and a tappable server chip make switching servers and channels a single tap on phones, using the same shared data and permissions as desktop.
- **Cleaner Settings:** The owner-only Storage infrastructure tab is now hidden for regular members.

### 🛠️ Bug Fixes
- **Android Install Feedback:** Missing files, unavailable installers and "Install unknown apps" restrictions now produce clear, actionable messages instead of silently doing nothing.

---

## [1.0.7] - 2026-11-23

### 🚀 New Features
- **Purpose-Built Mobile Layouts:** The same Flutter app now adapts from phones to desktop. On phones, chat replaces its two fixed 300+ pixel side rails with a compact guild/channel strip while keeping the exact same messages, permissions, and backend calls.
- **Automated Responsive QA:** New test harness checks every screen at 11 viewport sizes (320px phones through wide desktops) and fails the build on any overflow or clipping; screenshots are generated at 320, 390, 768, and 1440 pixels.

### ⚡ Improvements
- **Consistent Touch Targets & Wrapping:** Headers, action rows, badges, and dialogs now wrap or ellipsize instead of overflowing narrow screens; loading skeletons scale to available width.
- **Keyboard-Aware Dialogs:** Nameplate and role editors stay fully reachable with the software keyboard open, and the wiki block editor's palette and tabs adapt to phone width.
- **Honest Controls:** Non-functional chat controls were removed or wired to real actions; mobile wiki media upload is clearly labeled as desktop-only instead of silently failing.

### 🛠️ Bug Fixes
- **Silent Save Failures:** Wiki and event edits now surface rejected server responses instead of showing false "saved" confirmations; notification toggles roll back when persistence fails.
- **Duplicate Submissions:** Save buttons disable while a request is in flight; notification reads complete before deep-link navigation.
- **Layout Correctness:** Eliminated all 162 measured overflow/clipping findings across phones, tablets, landscape, and desktop heights while preserving desktop navigation and 3-pane chat.

---

## [1.0.6] - 2026-11-23

### 🚀 New Features
- **Mobile Push Notifications:** Native Firebase Cloud Messaging integration for the mobile Android app. Receive alerts for mentions, event updates, and tournament matches even when the app is in the background or closed.
- **Redesigned Login Page:** Modern, clean login experience with a live feature showcase, instant demo access, and convenient direct app download links for Windows and Android.

### ⚡ Improvements
- **Fully Responsive Layouts:** Improved page layouts across phones, tablets, and desktop split-screens. No more narrow text columns or awkward wrapping when resizing your window.
- **Compact Desktop Topbar:** Navigation bar and mode switcher now automatically adapt when using smaller screens or split-screen windows.
- **Scrollable Tournament Tabs:** Tournament brackets and match tabs now scroll smoothly on mobile displays.

### 🛠️ Bug Fixes
- **Mobile Text Wrapping:** Fixed an issue where player cards, profile stats, and slot badges were compressed into vertical text on small screens.
- **Touchscreen Laptop Navigation:** Fixed an issue where laptops with touchscreens incorrectly hid the sidebar and topbar at high resolutions.
- **Nameplate Editor on Small Windows:** Profile and nameplate edit dialogs now properly scale to fit smaller phone and landscape screens.

---

## [1.0.5] - 2026-11-23

### 🚀 New Features
- **Discover Public Servers:** Easily discover and browse Discord servers running MoonStomper with the new "Discover Servers" button.
- **Server Join Requests:** Guild leaders can now manage joining policies (Request to Join, Open, or Closed) and approve member applications with one-click invite generation.
- **Server Notification Preferences:** Customize notification settings for individual servers or mute specific servers without changing your global settings.

### ⚡ Improvements
- **Unified Notification Settings:** 10 clear notification categories (events, tournaments, announcements, wiki, pings, and messages) synchronized across PC, Mobile, and Web.
- **Interactive Server Menu:** Clicking your server header now opens a menu for server management, notification rules, and server ID copying.
- **Release History in App:** Release notes can now be viewed directly in the app, with the latest release expanded and previous versions expandable below.

### 🛠️ Bug Fixes
- **Settings Navigation Loop:** Fixed an issue where clicking notification controls in Settings got stuck on the same tab.
- **Sidebar Cleanup:** Removed non-working buttons from the chat rail and replaced them with functional shortcuts.

---

## [1.0.4] - 2026-11-23

### Summary
MoonStomper version 1.0.4 brings complete 1:1 parity between the website and the Flutter desktop application for Wanderer Profiles, Player Directory inspection, and Vacation management, alongside full tournament directory navigation refinement and strict semantic versioning.

---

### Highlights & Key Improvements

#### 1. Authentic Wuxia Nameplate & Profile 1:1 Parity
- **Wuxia Card Frame:** Implemented the authentic Wuxia Nameplate Card Frame with corner ornaments, tier glow borders, cultivator avatar tier border, and cultivation realm badges (`Mortal Wanderer`, `Qi Condensation`, `Foundation Establishment`, `Core Formation`, `Nascent Soul`, `Soul Transformation`, `Ascended Immortal`, T0–T6).
- **Biography & Creed:** Dedicated stylized quote box displaying player's cultivator creed.
- **Equipped Martial Loadout:** Dual weapon display tiles showcasing primary and secondary weapons.
- **Active Inner Ways Grid:** 4-slot internal martial arts grid displaying art title, slot number, and tier badges.
- **Affiliations & Ties:** Daoist Partners and Disciples affiliation chips.
- **First-Time IGN Enforcer:** Modal prompt requiring In-Game Name before accessing the nameplate (choice between "Use Discord Username" and custom IGN input).
- **Dynamic Nameplate Editor:** Full desktop modal querying `/api/bot/metadata` with live weapon, inner way, and registered user autocomplete selectors, 10-digit UID validation, and bio textarea.
- **Complete Vacation & Leave Suite:**
  - Active vacation status banner with end date and privacy indicators.
  - "End Vacation & Return" action (`POST /api/user/vacation/end`).
  - "Extend Vacation" custom duration dialog (`POST /api/user/vacation/extend`).
  - "File Vacation" form with duration dropdown, reason, and private reason toggle (`POST /api/user/vacation/start`).

#### 2. Player Search Directory & Interactive Card Inspection
- **Real-Time Debounced Search:** Search Wanderers across all connected guilds by IGN, weapons, sect, or Discord username with 300ms debouncing.
- **Quick Filter Chips:** Instant filtering by Spear, Sword, Dual Blades, Silk Fan, Umbrella, and Wudang.
- **Interactive Nameplate Inspection:** Clicking any player card in the search results opens their complete Wanderer Nameplate card in an interactive modal.

#### 3. Tournament Catalog List-First Navigation
- **Catalog-First Default:** Tournaments screen defaults to the overarching directory listing with All, Active, and Completed tabs.
- **Contextual Switcher & Back Navigation:** Top toolbar inside the bracket view features an instant "← All Tournaments" back button.

---

## [1.0.3] - 2026-11-22

### Summary
MoonStomper version 1.0.3 is a major production release delivering comprehensive Flutter-Website feature parity, full event creation and lifecycle management, an advanced Gutenberg/Notion-style Game Wiki authoring suite, edge-optimized Cloudflare Worker installer delivery, and robust SHA-256 update verification.

---

### Highlights & Key Improvements

#### 1. Complete Wiki Gutenberg/Notion Block Editor & Rendering Parity
- **Block-Based Architecture:** 1:1 parity with the website's `content_blocks` schema (headings H1–H4, rich text, quotes, code blocks with syntax styling and copy button, interactive checklists, data tables, dividers, accordions/spoilers).
- **Specialized Wuxia & Gaming Cards:** Native desktop rendering for Stat Cards, Martial Skill Cards (with Qi costs, cooldowns, and scalings), Jianghu Build Profiles (with combat combo rotations), and Pros & Cons comparative matrices.
- **Interactive Block Canvas:** Visual desktop editor (`WikiBlockEditorDialog`) featuring block insertion palette, drag/reorder actions (Up/Down), inline field editing, block duplication, and deletion.
- **Predefined Layout Templates:** One-click instantiation of canonical templates: "Boss Guide", "Weapon Database", "Build Guide", "Patch Notes", and "Standard Guide".
- **Revision History & One-Click Rollback:** Audited version tracking via `GET /api/wiki/pages/:id/versions` with author tags, edit summaries, and instantaneous version rollback (`POST /api/wiki/pages/:id/rollback`).
- **Media Asset Library & In-App Uploader:** Centralized media manager (`WikiMediaDialog`) querying `/api/wiki/media`, supporting local desktop file uploads (`/api/wiki/media/upload`), direct image insertion, and deletion.
- **Lossless Bidirectional Sync:** Preserves structured `content_blocks` while synthesizing markdown previews for search indexing and cross-platform backward compatibility.

#### 2. Full Event Creation & Lifecycle Management
- **Interactive Event Wizard:** Added the complete event creation and editing wizard in the Flutter desktop client (`EventEditorDialog`) and Web Dashboard.
- **Multiple Event Formats:** Native support for Standard Events & Raids, Community Giveaways (with automatic winner allocation and prizes), and Martial Tournaments (1v1, 1v1v1, 3v3 with custom elimination life counters).
- **Discord Integration:** Real-time selection of Discord announcement channels and auto-assignable signup roles directly from guild metadata.
- **Lifecycle Actions:** Support for editing, canceling, waitlist management, and cascading deletion with zero orphaned database rows.

#### 3. Tournament Architecture & Directory Synchronization
- **Directory Catalog View:** Added an overarching tournament browser with All, Active, and Completed filters, quick search, and summary badges.
- **Consistent Results & Podiums:** Authoritative podium normalization (`1st`, `2nd`, `3rd`) synchronized across Flutter desktop, Web, and mobile.
- **Cascading Integrity:** Enforced database foreign-key cleanup across `tournament_matches`, `tournament_judges`, and `event_participants`.

#### 4. Cloudflare Worker Edge Gateway Optimization (`/pc`, `/mobile`)
- **Edge Metadata Caching:** Implemented 5-minute edge caching (`caches.default`) for GitHub Release metadata, reducing Time to First Byte (TTFB) from ~650ms to < 15ms.
- **High-Speed Streaming Proxy:** Streams installer binaries directly through Cloudflare Workers using bounded ReadableStreams, hiding underlying GitHub repository and Azure CDN domains.
- **HTTP Range Requests (206 Partial Content):** Added full support for resumable, chunked, and multi-connection downloads.
- **Authoritative Release Notes:** Cloudflare Worker extracts markdown release body from authenticated GitHub API calls, serving rich formatted release notes to the client.

#### 5. Application Update Infrastructure
- **SHA-256 Verification:** Added client-side cryptographic SHA-256 integrity verification in `UpdateService` before launching installers.
- **Dynamic Update Discovery:** Automated version comparisons against `/api/updates/manifest` and Cloudflare Worker `/version`.
- **Installer Automation:** NSIS installer (`MoonStomper-Setup.exe`) runs detached and cleanly replaces the running desktop client.

---

### Release Assets & Checksums
- **Installer Asset:** `MoonStomper-Setup.exe`
- **Version:** `1.0.3` (Build `4`)
- **File Size:** `13,254,184 bytes` (~12.64 MB)
- **SHA-256 Checksum:** `75323e219dde81fb456e7201d669c56af1c02ada8cf4c1577f61041584a75b9f`
- **Cloudflare Edge Gateway Download:** `https://moonstepdownload.voltz-01.workers.dev/pc`
- **Cloudflare Version Endpoint:** `https://moonstepdownload.voltz-01.workers.dev/version`

---

### Verification & Test Coverage
- **Vitest Suites:** 60 test files passed (625 total tests passed).
- **Flutter Test Suites:** 59 widget and unit tests passed.
- **Static Analysis:** `flutter analyze` completed with 0 errors and 0 warnings.
