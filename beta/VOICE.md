# vc(beta) — P2P voice

One voice room (`vc(beta)`), P2P WebRTC audio. Full mesh for every peer:
`MeshVoiceManager` (`beta/shared/meshVoice.js`) implements W3C perfect
negotiation (deterministic polite/impolite roles, explicit rollback, queued ICE
candidates), Opus tuning, ICE restart/rebuild recovery and `getVoiceStats()`.

Signaling has two transports over the same room state:
- WebSocket `/beta/voice/signal`: `voice:join`, `voice:peers`,
  `voice:peer-joined`, `voice:peer-left`, `voice:signal` (`{to, from,
  description?, candidate?}`), `voice:leave`. Socket disconnect purges room
  membership immediately.
- Legacy REST + SSE + inbox poll (Flutter beta apps): still supported. WS
  signals to a non-WS target are mirrored into the existing inbox/SSE stream,
  and legacy signals arriving on SSE are fed into the same mesh manager.

No SFU. STUN by default; TURN is added from `VOICE_TURN_URLS`,
`VOICE_TURN_USERNAME`, `VOICE_TURN_CREDENTIAL` env vars on `/api/beta/voice/ice`
(never hardcoded). If those are unset the call is P2P-only and symmetric-NAT
pairs cannot connect.

## How it works

- Signaling (`GET /api/beta/voice/:room/events`): the server pushes
  `signal` the instant one is posted, so offer/answer/candidate no longer
  wait out the 1s inbox poll — that poll added 1-2s to *every* signaling
  round trip, and a negotiation is 2-3 such messages, which is why
  connecting felt slow. `roster`/`snapshot` events tell clients to re-run
  reconcile immediately. The poll still runs for roster/tree reconciliation
  and as the reconnect fallback, so SSE is never load-bearing on its own;
  `ingestSignal()` dedupes whichever path gets there first via `since`.
- Client (`beta/shared/voice.js`): mic → RTCPeerConnections to TREE NEIGHBORS
  only (parent + children from coordinator snapshot). Inbound tracks labeled
  by origin over the `vc-ctrl` data channel, auto-forwarded split-horizon
  (never back to source, hop ≤ 4, no duplicate origin per connection).
- **Mesh ≤ 8 peers** (`MESH_LIMIT`): links come from the roster instead of the
  tree, so every link is one hop and, critically, there is no subtree left to
  black out when a peer dies. Applied CLIENT-side — `myParent` stays null,
  which makes `evaluateRoute`/`emergencyMigrate` no-op on their own, and the
  coordinator (plus its overrides/proposals) keeps working for both modes.
  Forwarding is switched off in mesh (everyone already has the origin
  directly; the `ontrack` dup guard would drop it anyway, but it would still
  cost uplink and a renegotiation). Growing past 8 reverts to the tree and
  prunes the surplus links on the next poll.
- Coordinator (`src/dashboard/routes/betaVoice.js`): balanced 3-ary tree over
  join order (root = oldest), relay scoring from client metrics, validated
  parent overrides (loop/full guards), per-instance memory.
- Playback: per-origin GainNode → one DynamicsCompressor (anti-clip) → out.
  Individual streams stay individual; mixing is local-only.
- Silence: VAD gates the local mic track (~1s hangover) so relays carry
  voices, not noise.

## Routing policy (tuning values, not gospel)

| Knob | Value | Where |
|---|---|---|
| Metric window | 30 samples (~60s) | `voice.js` win map |
| Degraded threshold | loss > 5% or RTT > 400ms, 3 ticks (~6s) | `evaluateRoute` |
| Improvement required | > 25% better score, 2 consecutive proposals | server `computeProposals` + `startPrepare` |
| Cooldown after switch | 30s, no normal reroute | `COOLDOWN_MS` |
| Overlap on switch | keep old route 5s | `OVERLAP_MS` |
| Emergency (parent bye) | immediate, no cooldown | `emergencyMigrate` |
| Score weights | loss×2, rtt/200, jitter/50, load×1.5, depth×0.3, rejoins×0.5 | `scoreRelay` |

Tune from real tests. Smoother-high-latency beats jittery-low-latency.

## Recovery

- ICE failure on a **non-parent** link first tries an ICE restart
  (`attemptIceRestart`, budget 2, 5s watchdog): re-runs candidate discovery
  while keeping the DTLS/SRTP session and its tracks intact, so recovery
  costs one offer/answer instead of a teardown + renegotiation + track
  re-add. If it doesn't take, it falls through to exactly the previous
  teardown + redial. Reaching `connected` restores the budget.
- The **parent** link deliberately skips restarts — it has its own escalation
  (`parentIceFailCount` → `emergencyMigrate`) whose timing an entire subtree
  depends on, and a restart attempt would push it back a cycle.

## Bot ↔ Discord bridge (`src/services/voiceBridge.js`)

Separate subsystem from the app mesh: bot ↔ Discord can never be P2P, so it
gets recovery instead.

| Behavior | Why |
|---|---|
| Escalating watchdog: `rejoin()` (1-2) → destroy+recreate (3+) → unbind (>8), linear backoff | a wedged connection needs a cheap nudge before an expensive rebuild |
| Counter **resets on Ready** | a long-lived healthy session never accumulates toward the give-up limit |
| Breaks the `Signalling` stall | @discordjs/voice 0.19.2 never times that state out (merged-but-unreleased #11581/#11567) |
| close **4014** → unbind at once; other closes → 5s grace | 4014 means Discord told us not to reconnect |
| `connection.on('error')` listener | `VoiceConnection` emits bare `error` with no default listener → uncaughtException on Render → bot drops out of every VC at once |
| Receiver `AfterSilence` (1s) + gated resubscribe | a decrypt failure no longer kills audio until the speaker pauses and resumes |
| Bridge WS proxy pings both hops every 25s | opus only flows while someone speaks, so a silent-but-healthy VC looks idle and Render's LB cuts the pipe — reads as voice randomly breaking |

## Limits (honest)

- Rooms are PER-INSTANCE memory. Clients pin the host during a call; a
  resolver migration mid-call shows "rejoin". Cross-instance rooms need
  shared state (later).
- Cap 32 peers, fanout 3, depth ≤ 4 — but that only describes rooms **above
  8**, where the tree applies; ≤ 8 is flat mesh. 100-person needs
  speaker-cap (forward only N loudest) + mobile validation — not built.
- **No TURN.** ~15-25% of real-world pairs (symmetric NAT, UDP blocked)
  cannot complete ICE without a relay, and nothing on the client side fixes
  that. On Render free tier there is no public UDP, so no self-hosted TURN
  either — this is a hard constraint of the current hosting, not a bug.
  The metrics table now shows candidate type (host/srflx/relay) so a
  failing pair can be told apart from a lossy one.
- Mobile APK: mic permission + layout untested. PC exe has the WebView2 mic
  grant (`wrapper.cs`).

## Test

```bat
npx vitest run src/dashboard/routes/betaVoice.test.js   # coordinator + SSE
npx vitest run src/services/voiceBridge.recovery.test.js # bridge watchdog
node scripts/vc-stress.cjs --site <primary> --token <JWT> --n 16
node scripts/vc-stress.cjs --site <primary> --token <JWT> --n 32 --churn 10
```

Manual Phase 0/1: 2 PCs join, talk, check RTT/jitter/loss table. Phase 2:
3rd PC joins as leaf, confirm `via tree` rows appear. Phase 4: kill a
parent's network, watch orphans recover via emergency migrate. Phase 5:
3 simultaneous speakers, confirm no clipping, PLC% sane, silence = no
upload (watch up kbps → ~0).

## Report template (fill per run)

| Room size | Speakers | p50 audio delay | glitches | route changes | recovery time | overloaded peers | Notes |
|---|---|---|---|---|---|---|---|
| 4 | 2 | | | | | | |
| 8 | 3 | | | | | | |
| 16 | 3 | | | | | | |
| 32 | 4 | | | | | | |

Success = understandable overlap speech, no relay pegged, no flap, recovery
in seconds, typical delay < 200ms where networks allow.
