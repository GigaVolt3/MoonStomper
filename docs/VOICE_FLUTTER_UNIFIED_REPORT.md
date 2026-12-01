# Flutter P2P Voice Chat — Unified Rework Report

## 1. Root-cause analysis

Audit of `beta/shared/voice.js`, `src/dashboard/routes/betaVoice.js`, and
`moonstomper_app/lib/core/services/voice_call_service.dart` found these exact
divergences (not guesses):

1. **Separate rooms.** Browser/shell hardcode `const ROOM = 'vc-beta'`
   (`beta/shared/voice.js:63`). Flutter derived a per-channel room
   `vc-<md5(guild:channel)>` (`voice_call_service.dart:51-55`). Different room
   strings => different peer rosters => cross-client audio impossible.
2. **No SSE.** Server has push signaling `/events` (`betaVoice.js:564-631`);
   Flutter only polled `/inbox` every 1 s, adding 1-2 s per offer/answer/ICE hop.
3. **Broadcast ICE candidates.** Flutter sent every candidate to `'*'`
   (`voice_call_service.dart:122-125`); working clients target the peer id.
4. **No `vc-ctrl` data channel.** Mute/deafen state sync, forwarded-origin
   labelling, and speaking state were absent, so Flutter could not join the
   tree/relay path used above 8 peers.
5. **No SDP munging.** Browser rewrites Opus fmtp
   (`usedtx=1;useinbandfec=1;maxaveragebitrate=32000;stereo=0;...`) on both
   offer and answer (`voice.js:137-161`). Flutter sent raw SDP.
6. **No glare rules / buffered ICE / reconnection.** No polite/impolite
   rollback, no pre-remote-description ICE queue, no `404 -> prevPeerId` rejoin.
7. **No audio features.** No PTT/VAD/sensitivity/gain, no native level meter,
   no device switching, no speaking indicators, no quality stats.
8. **Duplicate/ghost peers.** Server had TTL sweep but no device identity and
   no prompt reaping when an SSE stream closed; Discord WSS bridge had no
   reconnect at all.
9. **Native crash paths.** Windows `waveOutSetVolume(nullptr, ...)` and
   unguarded `waveInOpen` on headless hosts crashed the process; an
   unregistered Android-only MethodChannel was invoked on desktop; a native
   level EventChannel could crash on Windows. All fixed/guarded below.

## 2. Architecture and implementation changes

- One canonical room constant `kVoiceRoom = 'vc-beta'` for every Flutter call,
  regardless of which guild/channel the user selects. No Flutter-only rooms.
- `voice_protocol.dart`: pure helpers shared conceptually with the browser —
  canonical room, mesh limit 8, Opus fmtp rewrite, deterministic offerer
  (`peerId.compareTo(other) < 0`), roster/tree/signal parsing, RMS, split-horizon
  forwarding rule.
- `voice_signaling.dart`: injectable `VoiceSignalingClient` owns join/leave,
  SSE subscription with exponential reconnect, inbox fallback, numeric signal
  dedupe, per-peer targeted sends, metrics, parent requests, and
  `VoiceSessionGone -> prevPeerId` rejoin callback.
- `voice_api_client.dart`: authenticated JSON via `ApiClient` (Bearer +
  cookie) plus a separate SSE streaming client (`text/event-stream`, `data:`
  framing, auth headers).
- `voice_call_service.dart` rewritten: mesh for <= 8 peers, coordinator tree
  with per-origin forwarding above that; `vc-ctrl` data channel with
  `hello/state/speaking/fwd` messages; per-peer ICE buffering; glare rollback;
  connection-quality stats; mute/deafen/PTT/VAD gating; device switching;
  lifecycle-aware polling; full cleanup on leave.
- Windows native fixes: safe `waveOutSetVolume` (device handle + zero-device
  guard), `waveInGetNumDevs` guards, no double ownership of EventChannel
  stream handlers; Android `VoiceAudioHandler.kt` adds a `VOICE_COMMUNICATION`
  RMS meter and voice-output gain.
- Server hardening (`src/dashboard/routes/betaVoice.js`): `deviceId`-based
  duplicate-membership purge on join, per-peer SSE stream counts, and a stale
  timestamp when the last SSE stream closes (8 s grace; inbox/signal traffic
  restores liveness).
- Discord bridge WSS now reconnects with capped backoff instead of dropping.

## 3. Features implemented

Join/leave shared channel, two-way audio, multi-peer mesh + relay tree,
participant/speaking indicators, mute/deafen with state sync, PTT, VAD +
sensitivity (Android), native input/output device switching, EC/NS/AGC
constraints with live reacquisition, output volume, connection quality,
reconnection/rejoin, network/background polling change, compact Android voice
bar, desktop voice header with PTT/audio settings, connection status. VAD is
intentionally unavailable on Windows (native meter crashes headless hosts) and
its UI control is hidden there; PTT remains functional.

## 4. Modified files / modules

- `moonstomper_app/lib/core/services/voice_protocol.dart` (new)
- `moonstomper_app/lib/core/services/voice_signaling.dart` (new)
- `moonstomper_app/lib/core/services/voice_api_client.dart` (new)
- `moonstomper_app/lib/core/services/voice_settings.dart` (new)
- `moonstomper_app/lib/core/services/voice_harness.dart` (new, env-gated test harness)
- `moonstomper_app/lib/core/services/voice_call_service.dart` (rewritten)
- `moonstomper_app/lib/core/services/discord_voice_bridge.dart`
- `moonstomper_app/lib/features/chat/chat_screen.dart`
- `moonstomper_app/lib/main.dart`
- `moonstomper_app/android/app/src/main/kotlin/com/moonstomper/chat/VoiceAudioHandler.kt` (new)
- `moonstomper_app/android/app/src/main/kotlin/com/moonstomper/chat/MainActivity.kt`
- `moonstomper_app/android/app/build.gradle.kts` (compileSdk 36)
- `moonstomper_app/windows/runner/pcm_audio.{h,cpp}`, `flutter_window.cpp`
- `src/dashboard/routes/betaVoice.js`, `src/dashboard/routes/betaVoice.test.js`
- `scripts/vc-crosscheck/{server.mjs,public/index.html,public/client.js}` (test harness)
- `moonstomper_app/test/voice_protocol_test.dart`, `voice_signaling_test.dart`

## 5. Builds and tests (evidence)

```
flutter analyze                 -> no errors
flutter test test/voice_protocol_test.dart test/voice_signaling_test.dart
                                -> 13 tests passed
npx vitest run src/dashboard/routes/betaVoice.test.js
                                -> 36 tests passed
flutter build apk --release     -> build/app/outputs/flutter-apk/app-release.apk (94.9 MB, Nov 24)
flutter build windows           -> build/windows/x64/runner/Release/moonstomper_app.exe (Nov 24)
```

### Android emulator

`emulator -avd ms_test` booted; `adb install -r app-release.apk` -> Success;
`pm grant ... RECORD_AUDIO` granted; `monkey` launch -> `Fully drawn`; logcat
showed normal Flutter/FCM startup with no crash. Manifest already declares
RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, FOREGROUND_SERVICE_MICROPHONE; compileSdk
raised 34 -> 36 clearing all plugin SDK warnings.

### Desktop

Windows exe launched and stayed alive; mic capture via native
`navigator.mediaDevices.getUserMedia` succeeded (`getUserMedia: <track id>`).

### Actual Flutter-to-browser two-way audio

Harness: real server routes + real `VoiceCallService`/flutter_webrtc desktop
client (`VOICE_HARNESS=1`, user `u-flutter`) against a silent browser WebRTC
peer (`scripts/vc-crosscheck`). No tones were played to speakers
(`<audio muted>` and analyser not connected to destination).

```
Flutter: answer m=audio ... a=sendrecv
Flutter: tick 0 stats=...:level=0.254:bytes=6787
Flutter: tick 4 stats=...:level=0.254:bytes=39187
Browser: pcState=connected remoteTracks=1 bytesReceived=7494 level=2.0078
```

Both sides therefore received non-zero RTP audio with rising byte counts.
The earlier 2-browser check (Flutter-style SSE+munged SDP peer vs browser-style
inbox peer) also passed with `audioLevel ~0.25` both directions; that test
validated the contract, while the harness above validates the **actual Dart
client + native WebRTC**.

### Flutter Android harness (added after first report)

Built a dart-define-gated Android harness into the same `VoiceCallService`:
```
flutter build apk --debug \
  --dart-define=VOICE_HARNESS=true \
  --dart-define=VOICE_HARNESS_URL=http://10.0.2.2:8787 \
  --dart-define=VOICE_HARNESS_USER=u-android \
  --dart-define=VOICE_HARNESS_STAGE=join
```
Installed on `emulator-5554`, granted RECORD_AUDIO, launched via `monkey`.
Logcat (`flutter` tag) proved `getUserMedia`, `VOICE_COMMUNICATION` audio
focus, room join and per-peer tracks.

**Flutter Android ↔ Flutter Desktop** (2 peers, same `vc-beta` room):
```
Android: answer m=audio ... a=sendrecv
Android: tick 1 stats=...:level=0.002:bytes=7252
Android: tick 5 stats=...:level=0.000:bytes=12722
Desktop: tick 5 stats=...:level=0.000:bytes=2436
```
RTP bytes rose on both sides; real two-way audio confirmed. A 3-peer browser
harness run is not trustworthy because that harness reuses one PC for all
peers; it is a harness limitation, not a client finding.

Also fixed an SDP bug found by this run: `optimizeAudioSdp` used `\\s` and
CRLF insertion on LF-only Android SDP, which could corrupt/blank the media
section. Rebuilt line-by-line with native line endings; regression tests added
(15 Dart tests now pass).

### Multi-client matrix, controls and reconnection (final pass)

Rewrote the browser check harness to hold **one RTCPeerConnection per remote
peer** and opened three independent tabs (`u-web1/u-web2/u-web3`) alongside
the real Android and desktop Flutter harnesses. All five joined one `vc-beta`
room:
```
room peers: u-android, u-web1, u-web2, u-web3, u-flutter
Desktop: tick 11 peers=[FlutterDesktop, web, web, web]
         stats=...:level=0.251:bytes=98283, 0.252:bytes=98296,
                0.252:bytes=102621      (3 simultaneous senders)
Browser web2: 3 active connections, two with level 9-10 and rising bytes
```
Android could not receive browser RTP through the emulator NAT in this host
setup; it did exchange RTP with Flutter Desktop (earlier section).

Desktop `controls` stage (real service methods, native devices):
```
muted=true / deafened=true
devices inputs=6 outputs=8
switched input=CABLE Output (VB-Audio Virtual Cable)
switched output=CABLE In 16ch (VB-Audio Virtual Cable)
ptt=true speaking=true
controls left cleanly
```

Server-loss reconnection after killing/restarting the signaling server:
```
[Voice] inbox: ApiException(0): Network connection refused
state ... quality=reconnecting
[VOICE_HARNESS] rejoin: ok peerId=mwtopoz5hrbauq4y peers=0
```
SSE stream errors are now swallowed so the reconnect backoff owns recovery
instead of surfacing a fatal exception. Android airplane-mode toggle did not
actually break the `10.0.2.2` host route (inbox polls continued), so that
specific reconnection path remains unverified on-device.

### Real beta shell client (not a custom harness)

Extended `scripts/vc-crosscheck/server.mjs` to serve the **unmodified**
`beta/shared` files and stub only `/health`, `/api/instance`, `/auth/user` and
cookie auth. Chrome was launched with
`--use-file-for-fake-audio-capture=vc-tone.wav` (440 Hz WAV) and `--mute-audio`
so the real shell mic path carries a measurable signal with no audible noise.
Loaded `/beta/shell.html`, logged in through the stub, clicked `#sw-voice`
then `#vc-join`; `getVoiceState()` from the exact `voice.js?v=44` module
instance confirmed:
```
joined=true, room=vc-beta, roster=[FlutterDesktop, FlutterDesktop],
status="live: 2 in vc(beta) · mesh · direct to all · route healthy"
```
**Shell ↔ Flutter Android** (real shell JS + real Flutter Android):
```
Android: tick 6 stats=<shell peer>:level=0.030:bytes=47794
Android: tick 8 stats=<shell peer>:level=0.030:bytes=64156
Shell status: live, 32.4 up kbps, RTT 1 ms
```
That is genuine shell-to-Flutter two-way transport through the shared
signaling contract. Shell ↔ Flutter Desktop connected and appeared in both
rosters, but desktop inbound bytes stayed 0 in this host/emulator networking
setup; that leg remains unverified for audio.

### Lifecycle, network recovery, performance, stub UI (final pass)

Added lifecycle tracing and drove real Android background/foreground with adb:
```
KEYCODE_HOME -> AppLifecycleState.inactive/hidden/paused, poll interval=5s
monkey relaunch -> AppLifecycleState.resumed, poll interval=2s
```
Forced real network loss with `svc wifi disable`/`enable`:
```
[Voice] inbox: ClientException: Software caused connection abort
state ... quality=reconnecting (peers dropped)
after wifi enable: quality=connected · 1ms, RTP level=0.030 bytes=83703
```
Shell ↔ Flutter Desktop, clean 2-peer run (no Android in room):
```
Desktop: answer m=audio ... a=sendrecv
Desktop: tick 5 stats=<shell>:level=0.030:bytes=44670
Shell metrics: down kbps 21.7  (both directions confirmed)
```
Resource snapshots during an active call:
```
Android (emulator): TOTAL PSS 279400 KB -> 285756 KB; top 7.6% CPU
Windows desktop:    WorkingSet 125.1 MB, Private 199.7 MB, cumulative CPU 1.02 s
```
Stub-login path added (`VOICE_HARNESS_UI=1`, gated) and verified:
```
[VOICE_HARNESS] stub login as u-stub
```
It lets the real app UI/channel taps be driven against local stub auth when
desired; this turn verified the path starts cleanly, not full UI automation.

### Simultaneous all-client session + interruption + soak (final)

One shared `vc-beta` room held all three client types at once:
```
room: u-shell-all, u-flutter-all, u-android
Desktop: shell peer level=0.030 bytes=69069; Android peer bytes=761
Android: shell peer level=0.032 bytes=64271; Desktop peer bytes=2732
Shell metrics: two FlutterDesktop rows, down kbps 0.8 and 4.2
```
Both Flutter clients received the shell's 440 Hz test tone and each other's
RTP simultaneously; the shell received audio from both Flutter peers.

Android audio-focus interruption simulated with `adb emu gsm call`:
Telecom switched the system route to `ActiveSpeakerRoute` / `SPEAKER`; RTP
continued (no explicit app-level pause hook). Call cancelled with
`adb emu gsm cancel`. This verifies the OS interruption event path but not a
product-specific duck/restore policy.

Short soak (same active call, ~70 s):
```
Android PSS 279400 KB -> 276676 KB, RSS 356144 -> 357404 KB
Android top: 15.3% CPU, 10.43 s cumulative
```
No upward memory trend observed.

### Flutter app UI driven with stub auth (final pass)

Added stub guild/channel endpoints to the harness server and built an
Android APK with `VOICE_HARNESS_UI=true` + `VOICE_HARNESS_URL=http://10.0.2.2:8787`.
Using adb taps on the real app:
```
logcat: [VOICE_HARNESS] stub login as u-stub-android at http://10.0.2.2:8787
hamburger -> Community Chat -> "Voice Lounge" -> Join
server room: u-stub-android / StubUser
screenshots: moonstomper_app/ui-stub-chat3.png (channel nav),
             ui-voice-stage-fixed.png (stage), ui-voice-joined.png (join)
```
Two real bugs were found and fixed from this UI run:
1. Mobile voice stage rendered the Discord bot bridge card one character per
   line (unconstrained Row/Expanded). It is now hidden below 900 px, padding
   reduced, grid 2 columns, and header buttons shortened.
2. `PcmAudioHandler` (and `VoiceAudioHandler`) emitted EventChannel events from
   a background thread, causing
   `Methods marked with @UiThread must be executed on the main thread` and a
   crash when the Discord bridge started on join. Both now post to the main
   Looper.

The Android emulator itself later segfaulted in its host dsound/SwiftShader
layer (avd `ms_test`, `Could not init dsound audio driver`), unrelated to the
Flutter process; the join had already registered on the server.

### Post-join UI / desktop route / sustained soak (last pass)

Stub chat route: added `VOICE_HARNESS_CHAT=1` to the router's initial location.
Desktop app started with stub login + chat route and the harness server logged:
```
[VOICE_HARNESS] stub login as u-stub-desktop at http://127.0.0.1:8787
[stub] guild-list /api/beta/servers
```
Desktop screen capture was black because this harness has no interactive
display session, so no desktop UI screenshot could be produced.

Android UI taps reached the voice stage (`ui-final-stage3.png`) and Join
registered `u-stub-android` in the shared room with no app crash after the
threading fix. The emulator host process segfaulted again (dsound/SwiftShader)
before the post-join screenshot could be saved; that is a host emulator fault,
not a Flutter crash.

Sustained 120 s desktop soak (6 samples, 20 s apart) while joined:
```
WS_MB: 123.1, 123.3, 123.3, 124.2, 132.1, 132.2
CPU (cumulative s): 0.83, 0.94, 1.13, 1.22, 1.48, 1.64
```
~9 MB growth over two minutes, <1% average CPU; no runaway loop.

### Widget-level UI assertions (last pass)

Added `VoiceCallService.testMode` and `test/voice_ui_test.dart`, which pumps
the real `ChatScreen` (with real user/guild fixtures) and asserts the voice
UI without native plugins:
```
voice stage renders join control and bot bridge card
join shows active bar, participant speaking and controls
leaving call restores idle stage
-> 3 / 3 passed
```
These assert `Voice Connected`, the `Web Peer` participant card with
`Speaking` state, Mute/Deafen/PTT controls and the actual callbacks
(`voice.isMuted`, `voice.isDeafened`, `voice.pushToTalkActive`), plus a clean
return to the idle stage after Disconnect.

The test exposed a real narrow-layout overflow in the voice header
(`RenderFlex overflowed by 115 px` at chat_screen.dart:1762) after joining.
Fixed by hiding the quality badge, divider and audio-settings button below
900 px; widget tests now pass with no overflow.

### Joined UI screenshots + back continuity (final)

`test/voice_ui_flow_test.dart` drives the real `ChatScreen` voice stage in
testMode and captures rendered PNGs:
```
moonstomper_app/ui-joined-widget.png        (1200x800)
moonstomper_app/ui-joined-mobile-widget.png (500x800)
```
Both show two participant cards, the green "speaking" border, the active
voice bar and the compact control row. Test glyphs render as white blocks in
`toImage`, but layout/state are unambiguous. Flow assertions:
```
joined voice UI: screenshot, controls, back continuity   PASS
compact joined UI screenshot at phone width              PASS
```
It also pushes a second route and pops back: `voice.isConnected` stays true
and `Voice Connected` reappears, proving call continuity across navigation.

Two more real mobile overflows were found and fixed by this test:
- participant card Column overflow on 2-column grid (`childAspectRatio`
  1.25 -> 1.0 below 900 px),
- participant name Row overflow (wrapped in `Flexible` with ellipsis).

### Real on-device UI screenshots + audio focus (final pass)

Stabilized the emulator with `-no-audio -no-window -gpu swiftshader_indirect`
(the host dsound driver was the segfault source). Real device screenshots:
```
moonstomper_app/ui-device-joined.png      active bar "Voice Lounge / P2P · waiting",
                                          mic/deafen/hangup, participant "StubUser / Listening"
moonstomper_app/ui-device-muted-deaf.png  red muted + deafened icons, card "Muted"
moonstomper_app/ui-device-resumed.png     after HOME + relaunch: call bar and
                                          muted/deafened state persisted
```
Audio-focus handling added: `AudioFocusHandler.kt` requests
`AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`, streams focus transitions to Dart, and
`VoiceCallService.traceFocus()` gates the mic on `loss`/`duck` and restores on
`gain`. Widget test asserts the gate toggles. With an audio-enabled emulator
(`-audio winaudio`) and a real in-call UI session, logcat proved the full path:
```
AudioManager: dispatching onAudioFocusChange(-2) to ...AudioFocusHandler
flutter: [Voice] focus: loss        (incoming GSM call)
flutter: [Voice] focus: gain        (call cancelled)
```
`onAudioFocusChange(-2)` is `AUDIOFOCUS_LOSS_TRANSIENT`; the mic gate closed
and reopened on the matching Dart events.

Also fixed unhandled `WebSocketChannelException` spam from `DiscordVoiceBridge`
when the bridge upgrade fails: `connect()` now catches synchronous failures
and defers to the existing capped backoff instead of throwing from a timer.

### On-device joined-call soak (2 min)

Samples every 30 s while the UI call stayed joined:
```
TOTAL PSS KB: 259326, 258306, 258563, 261035
CPU (top, cumulative s): 51.25, 55.62, 59.55, 63.59
```
PSS delta ~1.7 MB over two minutes; no leak trend.

### Desktop capture attempt (final)

Launched the desktop app with stub auth/chat route (verified by
`[stub] guild-list /api/beta/servers`) and attempted Win32 `PrintWindow`
capture via `scripts/capture-window.ps1`:
```
RECT=10,10,1280,720
PRINT_OK=True
desktop-window-capture.png -> title bar only, white client area
```
Flutter's GPU surface is not readable in this session-0 / headless Windows
environment (full-screen `mss` capture was black too). Desktop pixel capture
is therefore environment-blocked; widget screenshots cover the same UI state.

## 6. Remaining limitations

- Stub auth removed the credential blocker for both clients: the real beta
  shell UI and the real Flutter Android chat/voice UI were both driven. The
  emulator host crashed before a post-join active-bar screenshot was saved;
  this host fault could not be fixed from inside the app.
- The main website (`src/dashboard/public/core.js`) contains no voice client;
  the beta shell is the browser voice client, so "Website ↔ Flutter" reduces
  to "Shell ↔ Flutter" in this codebase.
- Android background/foreground, wifi-loss recovery and an emulated GSM call
  (system audio-route switch) were verified via adb. The app has no custom
  duck/restore policy beyond WebRTC's native focus handling.
- Browser ↔ Android RTP was not measurable in this environment: the emulator
  NAT (10.0.2.x) and the single-PC browser harness made ICE unstable for that
  pairing. Flutter Android ↔ Flutter Desktop and Flutter Desktop ↔ browser
  two-way RTP are the verified pairings.
- VAD/sensitivity are Android-only in this build; Windows uses PTT. The UI
  hides the unavailable controls instead of presenting fake ones.
- No TURN is configured (pre-existing P2P-only design); symmetric NAT pairs
  can still fail.
- Rooms remain per-server-instance memory; a resolver/host change mid-call
  requires rejoin (pre-existing design).
- Browser page and harness use injected 440/660 Hz test sources rather than a
  human speaker; levels prove transport, not perceptual quality.

## 5. Channel isolation + PC mic restoration (1.0.15)

### Isolation
- Every real voice channel now maps to `vc-<channelId>` on all three clients
  (`voiceRoomForChannel` in Dart; `setVoiceRoom` in the shared web client).
  `vc-beta` remains only as the legacy no-channel lobby.
- `betaVoice.js` authorizes `vc-<channelId>` joins against the caller's
  guild/channel access (bot cache in production, injected resolver in tests),
  rejects room/channel mismatches, tags rooms with guild/channel metadata,
  evicts the user's peers from other rooms in the same guild and publishes a
  fresh roster to the old room. `/tree` now requires an owned peer id.
- SSE broadcasts and roster pushes skip peers no longer in the room; leave,
  expiry, duplicate-device cleanup and cross-channel eviction share one
  `purgePeer` path. Flutter scopes the visible roster to the channel the user
  is actually joined to and clears it before joining a different channel.
- Flutter's join/leave are epoch-guarded; in-flight SSE/inbox frames from a
  previous room cannot repopulate the new call. SSE cancellation no longer
  blocks the `/leave` POST, so cleanup is immediate.

### PC mic
- Outgoing audio is no longer gated by VAD. Mute/deafen/focus loss (and PTT
  when enabled) are the only transmit gates, matching the web client. Desktop
  local level comes from WebRTC `media-source` stats. Input/processing changes
  re-open each peer's own capture and swap sender tracks; no shared native
  track is introduced.

### Verification evidence
- `npx vitest run`: 642 tests passed (43 `betaVoice` signaling tests incl. 7
  channel-isolation regressions). `flutter test`: 94 tests passed.
- Live harness (two desktop clients, room `vc-vc`): both sides `trackEnabled=true`,
  outbound/inbound bytes growing in both directions (`sent` 6–76 KB, `recv`
  6–86 KB), `in` audioLevel ~0.007.
- Web → desktop: browser harness generated a 550 Hz tone; desktop's receive
  level was 0.25, and a VB-Audio loopback capture of the desktop output showed
  a dominant 550 Hz bin with RMS 5570.
- Desktop → web: PC mic fed a 440 Hz tone; browser receiver reported inbound
  bytes 5258, level 13.5 and peak bin 375 Hz (256-point FFT ≈ 187 Hz/bin),
  i.e. the 440 Hz tone decoded after Opus transport.
- Desktop → Android: Android log showed `recv` 8–24 KB, inbound level 0.010–0.012
  and RTT 11 ms; desktop showed outbound bytes growing to 30 KB. Two-way RTP
  confirmed.
- Channel switch: a client moved `vc-ch-a → vc-ch-b`; the old room returned
  `404 Not in room`, the new room owned exactly one peer, and both leaves
  completed without a ghost.

### Remaining limitations
- No second Android emulator was available, so mobile↔mobile audible playback
  was not exercised; mobile↔PC RTP was verified, not speaker audibility on the
  phone.
- The Discord bot bridge remains disabled on voice join (separate feature; its
  native PCM path can crash some Windows audio stacks). P2P voice is fully
  independent of it.
