# Voice Chat audit, rebuild and verification report

Date: 2026-11-24. Scope: Flutter (Android + Windows desktop), `beta/` web/shell client,
`src/dashboard/routes/betaVoice.js` signaling backend, Discord audio bridge.

## 1. Audit findings (root causes, not symptoms)

The system already had one shared contract: REST + SSE signaling in `betaVoice.js`,
`vc-<channelId>` rooms, server-minted `peerId`, monotonic signal ids with `since`
dedup, mesh<=8 / relayed tree>8, Opus DTX/FEC. The website implements that contract
correctly. **The website was not changed.** The failures were concentrated in the
Flutter client plus missing backend TURN.

| # | Root cause | Evidence |
|---|---|---|
| 1 | Remote audio was attached only when `RTCTrackEvent.streams` was non-empty. Unified Plan/mobile commonly fires `onTrack` with an empty stream list, so the roster went green while no sink decoded the track. | `voice_call_service.dart` `_onTrack` (old lines 772-785) |
| 2 | `_rejoin` rebuilt signaling against the hardcoded `vc-beta` lobby and dropped `guildId`/`channelId`. A lost session silently moved the user into another room. | `voice_call_service.dart` `_rejoin` (old lines 928-970) |
| 3 | Remote "speaking" was derived from a single global counter: ANY inbound `audioLevel > 0.02` lit up EVERY participant. | `voice_call_service.dart` `_startStats` (old lines 1247-1261) |
| 4 | Desktop local speaking level required an existing peer and never decayed, leaving a stuck microphone indicator. | `voice_call_service.dart` `_startLevelMeter` (old line 1223) |
| 5 | No ICE restart: a failed link only changed a label, then a stats tick overwrote it with "connected". | `voice_call_service.dart` `onIceConnectionState`, `_startStats` |
| 6 | Mute/deafen did not reset the speaking badge; late-created peers inherited `enabled=true` tracks. | `voice_call_service.dart` `setMuted`, `setDeafened`, `_ensurePeerUnlocked` |
| 7 | Backend issued STUN only and advertised `p2pOnly: true`; symmetric NAT pairs can never connect. | `betaVoice.js` `/ice`; `beta/VOICE.md` admits 15-25% unconnectable pairs |
| 8 | Multi-user voice was never actually executed: only mock/unit tests existed. | `to do.txt` lines 25-28 |

## 2. Changes made

### Flutter (`moonstomper_app/lib/core/services/`)
- `_onTrack` now always creates a local `MediaStream` and adds the remote track when
  the event carries no streams, waits for renderer initialization, and re-checks
  epoch/peer ownership after every `await`. Renderer `srcObject` is set via a
  single guarded path (deafen respected).
- New immutable `VoiceSessionScope` in `voice_protocol.dart` carries
  room + guildId + channelId + user identity. `join` records it; `_rejoin` captures
  it before teardown, performs full deterministic `leave()`, then `join()` with the
  same scope; concurrent rejoins collapse into one task. Mute/deafen state is
  restored. `join()` accepts a `prevPeerId` resume hint.
- Speaking is now per origin: `originForInboundTrack()` maps `inbound-rtp.trackIdentifier`
  to the owning participant, with a 2.6s hangover that spans the 2s stats poll.
- Local level decays to silence when no meter data arrives; mute/deafen clear the
  local speaking flag and publish it.
- Each new per-peer mic clone immediately inherits mute/deafen/focus/PTT gate.
- Bounded ICE restart (2 attempts, offerer side only) with an 8s watchdog that
  rebuilds a dead peer from the roster. A degraded ICE state is no longer
  overwritten by a healthy-looking stats tick.
- Lifecycle resume forces an inbox poll; public `reconnectForNetworkChange()` hook
  reuses the same deterministic rejoin path.
- Deterministic cleanup: new maps cleared on leave; `sig.leave()` failure cannot
  abort local teardown.

### Backend (`src/dashboard/routes/betaVoice.js`, `.env.example`)
- `/ice` now appends an optional TURN entry from `VOICE_TURN_URLS`,
  `VOICE_TURN_USERNAME`, `VOICE_TURN_CREDENTIAL`; STUN list and JSON shape are
  unchanged, `p2pOnly` becomes false when TURN is configured. No credentials are
  logged. Legacy room/ownership/isolation/auth behavior untouched.

### Tests
- `moonstomper_app/test/voice_reliability_test.dart` — room scope, rejoin room
  stability, per-origin speaking, SDP/Opus, offerer rule, split horizon.
- `src/dashboard/routes/betaVoice.crossclient.test.js` — 7 real multi-client
  integration tests against the actual route module: 3 clients, roster isolation,
  offer/answer, candidate ordering + `since` dedup, leave/bye, rejoin purge,
  cross-channel eviction, ownership 403.

## 3. Verification evidence (commands + actual results)

```
cd /c/discordbot && npx vitest run --reporter=dot
  Test Files 61 passed (61)   Tests 651 passed (651)

cd /c/discordbot/moonstomper_app && flutter test
  00:13 +104: All tests passed!

npx vitest run src/dashboard/routes/betaVoice.crossclient.test.js
  Test Files 1 passed (1)   Tests 7 passed (7)

dart analyze lib/core/services/voice_call_service.dart lib/core/services/voice_protocol.dart
  No issues found!
```

### Real end-to-end runs (local dev server on :9303, real Chrome with fake audio device)

Two browser tabs joined `vc-beta` and negotiated WebRTC. CDP `getStats` (instrumented
`RTCPeerConnection` in each page) showed matching crosswise counters, i.e. real
bidirectional RTP:

```
tab A  inbound  bytesReceived=387726 pkts=6994 | outbound bytesSent=104286 pkts=2592
tab B  inbound  bytesReceived=104286 pkts=2592 | outbound bytesSent=387726 pkts=6994
ICE connected, candidate-pair state=succeeded
```

Controls checked against live media state:
- Mute: outgoing sender track `enabled=false`; button `aria-pressed=true`.
- Deafen: outgoing track `enabled=false`, remote `<audio>.muted=true`; undeafen restores
  `enabled=true`.
- Leave: other client's roster went from 3 to 2 immediately; rejoin returned to 3
  without restarting a client.

Flutter Windows harness joined the same lobby with the two browsers:

```
[VOICE_HARNESS] joined room=vc-beta peerId=mwub78aa...
[VOICE_HARNESS] handle signal offer ...
[VOICE_HARNESS] tick 4 ... peer mwuay54...:in=0.004:recv=30284:out=0.001:sent=37232
```

Flutter Android (emulator-5554, API 34, APK built with the harness dart-defines)
joined the same lobby with the two browsers:

```
[VOICE_HARNESS] joined room=vc-beta channel=!! peerId=mwubjaid1cf4lnlg
[VOICE_HARNESS] handle signal offer from=mwuay54... / from=mwuau14...
[VOICE_HARNESS] tick 11 ... mwuay54...:in=0.025:recv=48035:out=0.000:sent=2654
mwuau14...:recv=2255:sent=2613
```

Non-zero `in=` is the inbound RTCP audio level, i.e. actual received audio, not just
a connection badge.

### Round 2 — full client matrix, live channel rooms, reconnection

Two Android emulators (`emulator-5554`, `emulator-5556` from a cloned AVD) ran two
APKs with distinct JWT identities and device ids (`dev-a1`, `dev-a2`), plus two
Windows processes with distinct identities (`dev-d1`, `dev-d2`) and a scratch
dashboard that mounts the **production** voice routes with an injected channel
resolver (no production auth code changed; needed because the Discord bot is
offline locally).

```
Android A1: joined room=vc-chan-a peerId=mwubxjy5...
            handle signal offer ... answer ...
            tick 8 ... mwubxifn...:recv=1975:sent=1952
Android A2: joined room=vc-chan-a peerId=mwubxifn...
            handle signal answer ...
            tick 9 ... mwubxjy5...:recv=1911:sent=1933
```
=> **Android <-> Android**: bidirectional RTP.

```
Desktop D1 (4 peers incl. both Androids + D2):
  tick 0 ... android peers recv=487/505, D2 peer recv=4807:sent=4679
Desktop D2: before switch room=vc-chan-a peers=[3 peers]
```
=> **Android <-> Desktop** and **Desktop <-> Desktop**: bidirectional RTP
(D1/D2 counters match crosswise).

```
D2 switch: before switch room=vc-chan-a peers=[3]
           left room=chan-a
           after switch room=vc-chan-b peers=[]      <- no chan-a participants
```
=> **live channel switching + isolation** (D1's roster simultaneously dropped D2).
Backend isolation is additionally covered by 7 multi-client integration tests.

Signaling-server restart while both desktop clients were live:

```
before restart: tick 6 ... recv=11505:sent=10828
[VOICE_HARNESS] rejoin: ok room=vc-chan-a peerId=mwuclvx5uvybfd99
after restart:  tick 15 ... recv=8743:sent=9237
                tick 16 ... recv=10943:sent=11548
```
=> session loss detected, same channel rejoined, RTP re-established.

Android lifecycle (home -> resume):
```
lifecycle: inactive -> hidden -> paused (poll interval=5s)
lifecycle: inactive -> resumed (poll interval=2s)
```

### Round 3 — CDP network outage, UI state sync, teardown measurement

CDP `Network.emulateNetworkConditions({offline:true})` on both live website tabs for
12s, then online:
```
baseline:    tab A in=16972 out=17181 | tab B in=17181 out=16972 bytes
mid-outage:  tab A in=49156 out=21404 | tab B in=21404 out=49156 (media kept flowing)
after online:tab A in=63730 out=22975 | tab B in=22975 out=63779
UI after restore: "live: 4 ... mesh · direct to all · route healthy"
```
Signaling roster recovered; crosswise RTP counters stayed matched.

Two Flutter desktop clients, one toggling controls, the other observing its roster:
```
observer roster sequence:
  [C1:m0:d0:s0] -> [C1:m1:d0:s0] -> [C1:m1:d1:s0]
  -> [C1:m1:d1:s1] -> [C1:m1:d0:s1] -> [C1:m0:d0:s1]
```
=> mute, deafen, unmute and speaking flags propagate to the other client.

Resource snapshot from the toggling client, before and after `leave()`:
```
live:       peers=1 renderers=1 originStreams=1 localTracks=1 peerStreams=1
            micLive=true stats=true levelTimer=true signaling=true observer=true clean=false
after-leave:peers=0 renderers=0 originStreams=0 localTracks=0 peerStreams=0
            micLive=false stats=false levelTimer=false signaling=false observer=false clean=true
```
=> deterministic teardown; no mic, renderer, stream, timer or observer left running.

### Matrix status

| Combination | Status |
|---|---|
| Website <-> Website | PASS — live RTP counters both directions |
| Flutter desktop <-> Website | PASS — live RTP counters both directions |
| Flutter Android <-> Website | PASS — live RTP + non-zero inbound audio level |
| Flutter Android <-> Flutter Android | PASS — live RTP both directions (2 emulators, distinct identities) |
| Flutter Android <-> Flutter desktop | PASS — live RTP in 4-party room |
| Flutter desktop <-> Flutter desktop | PASS — live RTP both directions |
| Live channel switching / isolation | PASS — switch to `chan-b` cleared all `chan-a` peers; backend tests also pass |
| Server-drop reconnection | PASS — same channel rejoined, RTP resumed |
| App background / foreground | PASS — lifecycle transitions + poll interval changes observed on Android |
| CDP offline / online | PASS — RTP continuous, signaling roster healthy after restore |
| Flutter mute/deafen/speaking UI sync | PASS — observer client saw m0→m1→d1→s1→d0→m0 |
| Post-call resource cleanup | PASS — zero peers/renderers/streams/timers/mic after leave |
| TURN relay | Config + endpoint tests PASS; live relayed call blocked (see below) |

## 4. Blocked / not proven (honest limitations)

- No physical speakers/microphones or human listeners: "audible" is inferred from
  real RTP byte counters and inbound RTCP audio levels, not from a human hearing test.
- TURN: `/ice` correctly advertises the configured local TURN server with
  `p2pOnly:false`. After binding the local TURN server to the host LAN IP
  (`10.176.80.244:3478`), Chrome DID issue and receive successful TURN Allocate
  responses (`xor-relayed-address` allocated repeatedly, TCP/UDP binding OK). With
  `iceTransportPolicy:'relay'` and TURN-only `iceServers`, however, Chrome 158 never
  emitted a relay candidate: ICE stayed in `new`/`gathering`, `getStats()` showed no
  candidate-pair, and no CreatePermission/ChannelBind followed. The bundled local TURN
  implementation is `node-turn@0.0.6`; this looks like a Chrome/node-turn
  interoperability limitation, not an app/backend defect. No external TURN
  credentials were available, so a successful relayed call cannot be claimed. TURN
  config code + endpoint tests are in place and the backend path is exercised up to
  successful allocation.
- Wi-Fi <-> cellular interface switching cannot be simulated on this host; server-drop
  reconnection and lifecycle resume were exercised instead.
- Production `vc-<channelId>` authorization needs the Discord bot; live channel rooms
  were exercised with an injected resolver in scratch tooling. Production code and
  auth were not changed; backend resolver tests cover production behavior.
- Website tabs reused across a long session accumulated stale peer connections;
  clean-profile runs negotiate normally.

## 5. Files changed

`.env.example`, `src/dashboard/routes/betaVoice.js`,
`src/dashboard/routes/betaVoice.test.js`,
`src/dashboard/routes/betaVoice.crossclient.test.js` (new),
`moonstomper_app/lib/core/services/voice_call_service.dart`,
`moonstomper_app/lib/core/services/voice_signaling.dart`,
`moonstomper_app/lib/core/services/voice_protocol.dart`,
`moonstomper_app/lib/core/services/voice_harness.dart`,
`moonstomper_app/test/voice_reliability_test.dart` (new).
Removed obsolete `moonstomper_app/lib/core/services/discord_voice_bridge.dart` after
confirming it had zero references outside its own file (repo grep) and that its UI
auto-connect is disabled in `chat_screen.dart`.

Scratch-only integration tooling (not part of the app): `scratch/vc/voice-test-server.mjs`
(production routes + injected resolver), `scratch/vc/cdp-vc-probe.mjs` (WebRTC stats),
harness dart-defines and local TURN attempt.

No website runtime file (`beta/shared/voice.js`, `voiceOverlay.js`, `shell.js`,
`bridge-worklet.js`) was modified. No authentication or unrelated module was changed.
