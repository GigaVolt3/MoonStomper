# Notification System — Architecture & Platform Limitations

Single source of truth for how notifications work across web, Windows desktop
(WebView2), and mobile (Capacitor Android). Read this before changing anything
in `src/services/notificationEngine.js`, `src/dashboard/routes/notifications.js`,
or `beta/shared/{notifications,chat}.js`.

## Principles

1. **One funnel.** Every chat message that should notify flows through
   `storeDiscordMessage` → `engine.onStoredMessage` (fire-and-forget, never
   blocks sending). Client-side message notifications are forbidden — the old
   `notifyIfMention()` history-replay path was removed.
2. **Eligibility ≠ delivery.** Muted channel → no row at all. DND / quiet
   hours / category disabled → row IS created with `delivery.alert=false` so
   history and counts stay correct. Suppression is enforced SERVER-side: muted
   rows emit badge `state` only, never a `notif` toast event and never FCM —
   clients must not be relied on to gate the alert.
3. **Anti-spam backlog cap** (`smartRules.pushBacklogCap`, default 5). Once
   that many notifications are unread, pushes AND toasts pause (badge/state
   still updates) until the user reads something. Urgent rows bypass.
4. **Open channel = read.** Opening a chat (beta SSE stream connect) marks the
   channel's rows read and registers it in the engine's open-channel registry;
   while open, new rows store read and push/toast suppress. Stream close
   unregisters. Urgent rows bypass.
3. **Ids are strings.** Discord snowflakes exceed 2^53; any comparison in JS
   must be length-then-lex (`snowLessEq` / `snowMax` in chat.js), never
   `Number()`. SQLite watermark column is TEXT; sqlite comparisons use
   `CAST(? AS INTEGER)` (int64) inside the engine only.
4. **Read state is server state.** Badges and mention boxes are derived from
   `user_notifications.is_read` + `beta_channel_reads.last_read_id`, both in
   `memory.db` (synced via `githubDbSync.TIER0_TABLES`). Nothing read-state
   related lives only in `localStorage`.

## Server pieces

| Piece | Location |
|---|---|
| Engine (resolveRecipients, onStoredMessage, getUnread, markRead, markChannelRead, mutes, **levels**, tokens, per-user SSE bus, `evaluateDelivery`) | `src/services/notificationEngine.js` |
| Settings defaults + merge (shared by server routes and client) | `src/services/notificationDefaults.js` |
| REST + SSE API | `src/dashboard/routes/notifications.js` |
| Engine created once, injected into beta + notification routes | `src/dashboard/server.js` (~L2556) |
| Message funnel hook | `src/dashboard/routes/beta.js` `storeDiscordMessage` |

### API surface

- `GET  /api/notifications/settings` / `POST` / `POST …/reset` — settings CRUD.
- `GET  /api/notifications/history?limit&category` — rows `{id, category, title, message, isRead, createdAt, …data_json}`.
- `POST /api/notifications/history/read` — body `{id | ids | all:true}` → `{marked, unread}`.
- `DELETE /api/notifications/history` — body `{id | all:true}`.
- `GET  /api/notifications/unread` — `{unread, notifications[]}` badge + drawer seed.
- `GET  /api/notifications/stream` — SSE. Events: `{type:'state', unread}`,
  `{type:'notif', notification}`, `{type:'ready'}`; `: ping` heartbeat/15s.
  Cookie auth (same-origin EventSource) — same pattern as `/api/beta/stream`.
- `GET/POST /api/notifications/channel-read?guild&channel` — snowflake watermark
  (string). POST is monotonic: server returns the **effective** stored value
  (read-back), never echoes a stale input; rows `≤ watermark` are marked read.
- `GET/POST/DELETE /api/notifications/mutes` — per-channel mute.
- `GET/POST/DELETE /api/notifications/levels` — per-user notification LEVEL
  (`all | mentions | none | default`). GET `?guild&channel` also returns
  `{effective:{level, scope}}`; POST body `{guildId, channelId, level}` where
  scope is encoded by the ids (see levels section below); `level:'default'`
  (or DELETE) removes the override row.
- `POST/DELETE /api/notifications/tokens` — device push-token registry
  (FCM delivery — see Mobile push below). `GET` returns the caller's rows
  (`{tokens[], count}`) — use it to confirm a device actually registered.
- `POST /api/notifications/send`, `POST /api/notifications/test` — manual rows.

## Client pieces

| Piece | Location |
|---|---|
| Settings, toasts, drawer, badge, SSE consumption, native dispatch | `beta/shared/notifications.js` |
| Watermark fetch/POST, mention boxes, `__moonstomperMarkChannelRead` hook | `beta/shared/chat.js` |
| Boot: `initNotificationService({site})` | `beta/shared/shell.js` |
| Settings UI (test button uses local `notify()`) | `beta/shared/notificationSettings.js` |
| Channel-level helpers (`fetchChannelLevels`, `setChannelNotifyLevel`, `CHANNEL_LEVEL_LABELS`) | `beta/shared/notifications.js` |
| Header bell + level menu (`refreshNotifBell`, `openNotifMenu`) | `beta/shared/chat.js` (button in `shell.html` `#chat-notif-btn`) |

### Channel notification levels (all | mentions | none)

Discord-style: every viewable member gets a row for **every message by
default** (product decision — default level is `all`), and users narrow from
there. One table `user_channel_levels (user_id, guild_id, channel_id, level,
updated_at, PK(user_id, guild_id, channel_id))` stores overrides at three
scopes — the ids encode the scope:

| Row | Scope |
|---|---|
| `(guild, channel)` | that channel only |
| `(guild, '*')` | every channel in the server |
| `('*','*')` | global default |

- **Effective level** = channel row → server row → global row → engine
  `defaultChannelLevel` (production `'all'`; tests inject `'mentions'`).
  Deleting a row (`level:'default'`) falls back to the next-wider scope.
- **Recipient fan-out** happens at the END of `resolveRecipients`, after
  explicit mention/reply/everyone adds: level `none` **drops** the user
  (even explicit mentions), level `all` adds `{subType:'message',
  priority:0}`. Mutes (`user_channel_mutes`) still remove the row entirely.
- `subType:'message'` → category `message` (default enabled) →
  `title: 'New message in #chan'`, `priority: 'normal'`.
- `user_channel_levels` is in `TIER0_TABLES` + `PROTECTED_SYNC_TABLES`.
- **Growth guard:** all-messages fills `user_notifications` fast, so the
  engine prunes hourly — rows older than 30 days and all but the newest 500
  per user are dropped (`pruneNotifications`).
- UI: header **bell** in `#chat-head` (chat.js — shows effective level,
  menu writes channel-scope rows) + Settings → **Levels** tab (global
  default select + override list with per-row "Use default").
- `GET` without `?channel` returns `effective: null` (listing only).

### Per-guild server preferences (`user_server_notification_settings`)

Per-user, per-guild toggles (the APK "Mute Entire Server" + events /
tournaments / mentions switches). Two writers store **different shapes** in
the same JSON column: the web dashboard writes `{muted, categories:{...}}`,
the APK writes flat `{isMuted, eventsEnabled, tournamentsEnabled,
mentionsEnabled}` — and the save route merges either onto the defaults, so
stored rows usually carry **both** key sets. All reads go through
`normalizeServerPreferences()` in `notificationEngine.js`, which accepts
both shapes; flat APK keys win over merged-in defaults (a default
`categories.events=true` must not override an explicit
`eventsEnabled=false`). Checking only `muted` silently ignored every
APK-saved guild mute — the original bug behind "I muted the server in the
APK but channel notifications kept coming".

- **Chat fan-out** (`onStoredMessage`): a muted guild drops the recipient
  entirely (no row, no badge, no push — same as a channel mute).
  Non-mute toggles are passed to `evaluateDelivery` as `serverPreferences`,
  so e.g. server-level mentions-off stores the row with `alert=false`.
- **Dispatched rows** (`dispatchNotification`): same normalization;
  muted/category-off yields `delivery.alert=false` (`server_muted` /
  `server_category_disabled`) and a `quiet_notif` instead of a push.
- APK side: the settings cache updates **optimistically** on toggle (the
  debounced POST no longer gates foreground display), a pending save is
  flushed on screen dispose, and turning master/push off cancels
  already-shown tray notifications (`NotificationDisplayService.cancelAll`).

### Delivery rules (per device, in `presentFromServer`)

1. Row recorded in drawer history always (refresh-proof, deduped by id).
2. `delivery.alert === false` → badge only (server `state` events set it).
3. User is viewing that channel (focused + visible + `#messages` on screen) →
   POST channel-read via hook, **no** toast/sound/native (they see it live).
4. Otherwise run client rules (dedupe window, rate limit, DND, categories),
   then: sound → toast → native **only when `document.hidden || !document.hasFocus()`**.

Local-only events (voice connect/disconnect, settings test toast) use
`notify()` — present locally, count in `localUnread`, never persisted to the
server. Badge = `serverUnread + localUnread` (local part is ephemeral by design).

### Read watermark semantics

- chat.js fetches `channel-read` in parallel with history load; `bubble()`
  adds the `.mentioned` box only for messages **newer** than the watermark.
- Viewing device POSTs the max seen message id (debounced 600ms, only when
  focused + chat view visible; flushed on channel switch; re-fired on focus /
  visibility resume). The local watermark is intentionally NOT advanced after
  posting — mention boxes stay visible for the whole viewing session and clear
  on the next channel visit (no flash-clear flicker).
- Opening the notification center marks **all** rows read (local + server).

## Private chats — app DM/group messages & calls (internal, not Discord)

App-internal conversations (`src/services/messaging.js`, routes in
`src/dashboard/routes/messaging.js`) notify through the same engine via
`dispatchNotification`, fire-and-forget after the message is stored:

- **DM/group message**: one row per other member — category/subType `dm`,
  priority `high`, deterministic id `dm_<conv>_<msg>_<uid>`, title = sender
  (DM) or group title, body = content preview (or `[Photo]` etc. for
  attachment-only). Forwards notify too. Wired in `server.js`
  (`registerMessagingRoutes(app, { requireAppAccount, engine })`).
- **Private-chat call**: client POSTs `/api/messages/conversations/:id/call`
  after joining the voice room; server rings other members with an urgent
  `vc_call` row (30s per-caller throttle) and emits hub event `call.started`.
- **Exemptions**: `dm`/`vc_call` rows carry no guild/channel and are exempt
  in `pushDeliver` from both the Discord-active gate and the backlog cap —
  pushing while the user is online in Discord is correct for internal chats.
  Master/category/DND/quiet-hours delivery rules still apply.
- **Read state**: `POST …/conversations/:id/read` also calls engine
  `markDirectRead(userId, conversationId)`, clearing that conversation's
  dm/vc_call rows (matched on `data_json.conversationId`).
- **Deep links**: `data.deepLink = {view:'messages', conversationId, messageId}`;
  FCM flat data carries `conversationId`. Flutter parses it in
  `push_payload.dart`, routes to `/community-chat?dm=1&conversationId=…`, and
  `ChatScreen(initialConversationId:)` opens that conversation. Web shell maps
  view `messages` → `main` (no DM surface in beta shell; avoids blank view).
  `NotificationDisplayService.show` suppresses display when that conversation
  is already open (`activeConversationIdProvider`, set in `main.dart`).

## Mobile push (FCM)

Server → FCM v1 → device, zero dependencies (no `firebase-admin`):

- **Prerequisite: a registered device token.** `user_push_tokens` empty ⇒
  `pushDeliver` warns `[FCM] no android push token …` (throttled 5 min) and
  sends nothing — this is the whole failure mode for "app closed, no push".
  Confirm with `GET /api/notifications/tokens` after opening the APK once
  (permission must be granted; registration failures now log to the WebView
  console instead of being swallowed).

- `src/services/fcmSender.js` — RS256 service-account JWT (cached, −60s skew)
  → oauth2 token exchange → `POST …/v1/projects/{id}/messages:send` with
  notification+data message (`notification` + `data.payload` JSON,
  `channel_id: messages`, HIGH priority, **no collapse_key** — collapsing
  per channel dropped all but the latest message while offline).
  The OS renders the tray notification when backgrounded/killed; Dart
  handlers still get the data payload (foreground `onMessage`, tap routing).
  `UNREGISTERED` / invalid-registration-token responses → `{invalid:true}`.
- Hook points in `notificationEngine.js`: `onStoredMessage` (insert success)
  and `announce()` → `pushDeliver(userId, row)` — skips
  `delivery.alert === false`, loads `user_push_tokens` rows (platform
  `android` only), unregisters dead tokens, swallows all errors
  (push must never break the funnel). `pushSend` is a factory dep → tests
  inject a spy.
- Client (`beta/shared/notifications.js`): `presentedIds` Set + helper
  `markPresented(id)` dedupes SSE vs FCM vs resume double-alerts;
  `pushNotificationReceived` → `presentFromServer` (full delivery rules);
  `pushNotificationActionPerformed` → marks presented + `handleDeepLink`;
  `visibilitychange` resume catch-up re-pulls `/unread` and alerts only rows
  created during the hidden gap (≤15 min), presented ones stay silent.
- Plugin: `@capacitor/push-notifications` (createChannel `messages` →
  permission → register → POST token). Real `google-services.json` at
  `beta/mobile/android/app/` (project `moonstep-c8169`, package
  `com.moonstomper.chat`).

Credentials (never commit — `.env` + `.secrets/` gitignored):

| Where | What |
|---|---|
| `.env` (server) | `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON` (inline JSON **or** file path) — `isFcmConfigured()` gates everything; unconfigured = warn once + silent no-op. |
| `.secrets/` | Service-account key files (`fcm-service-account.json`). |
| Render dashboard | Same two env vars — `.env` is not tracked, add them manually. |
| Android build | `google-services.json` (tracked — repo is private). |

## Flutter app (moonstomper_app)

Native client in `moonstomper_app/` — separate from the web/Capacitor paths
above, same server APIs. Files in `lib/core/notifications/`:

| Piece | Location |
|---|---|
| Firebase options (from `android/app/google-services.json`, project `moonstep-c8169`) | `firebase_options.dart` |
| FCM token/permission/tap handling (official `firebase_messaging`) | `push_notification_service.dart` |
| Background data-only handler (shows local notification) | `notification_background.dart` |
| OS display: `flutter_local_notifications` (Android/iOS), `local_notifier` (Windows toasts) | `notification_display_service.dart` |
| App-level SSE hub (always-on stream, unread count, dedupe vs FCM) | `notification_hub.dart` |
| Local settings gate cache (offline/cold-start, mirrors `evaluateDelivery`) | `notification_settings_cache.dart` |
| Payload parsing (nested `payload` JSON, snake_case rows, deep links) | `push_payload.dart` |

Behavior:

- **Android**: `POST_NOTIFICATIONS` is requested via FCM when not yet
  decided (after login). Token registered immediately on launch, on
  `onTokenRefresh`, and after login (`AuthController` hooks); server
  `mobilePushEnabled` gates FCM sends, registration stays in place.
  Foreground arrivals display via `flutter_local_notifications` on channel
  `messages` (icon `@drawable/ic_stat_moon`); background/killed arrivals
  are rendered by the OS. Taps route via `getInitialMessage` /
  `onMessageOpenedApp` / local-notification tap to chat/events/wiki.
  The old hand-written Java FCM service + MethodChannel bridge were
  removed (lost warm-tap payloads, never requested permission, raced
  token registration) — do not reintroduce a second `MESSAGING_EVENT`
  service; the plugin owns it.
- **Windows desktop**: no FCM (no token registered). The SSE hub is
  connected for the whole session (started in `main()` + auth hooks,
  stopped on logout/session-expire) and `notif` events become WinRT
  toasts via `local_notifier` — this requires the app process running
  (minimized/tray is fine; fully closed = no delivery until next launch,
  then unread/history sync catches up). Clicking a toast focuses/routes.
- **Settings UI** (Notification Center → Settings tab): auto-saves on
  toggle (debounced, with saved-time label), all 16 server categories,
  desktop-native/badge/preview toggles, sound volume, toast duration,
  quiet-hours start/end pickers, a This Device card (platform, OS
  permission, FCM token preview, server registration, FCM configured,
  device count — buttons: request permission, open system settings,
  re-register), plus Server Push Test (real round-trip) and Local
  Notification Test (display-only) buttons.
- **Dedupe**: FCM foreground and SSE can both deliver the same row; the
  display service keeps a bounded presented-id set. Android
  backgrounded/paused SSE display is suppressed (FCM owns the tray).
- `firebase_messaging` 17 deprecates `getToken`/`onTokenRefresh` in
  favor of `register()`/`onRegistered`, which emit **Installation IDs,
  not registration tokens** — our server sends to registration tokens,
  so the deprecated APIs stay (documented ignores in the service).

## Platform limitations (known, documented)

| Platform | Works | Limitation |
|---|---|---|
| Web (browser tab focused) | toast, sound, badge, drawer, SSE live | — |
| Web (tab hidden/unfocused) | OS notifications via Web Notifications API | **No background/killed-tab push.** Web Push needs VAPID + service-worker subscription; `src/dashboard/public/sw.js` handler exists but is dead code until VAPID keys are provisioned. |
| Windows desktop (WebView2 wrapper) | tray balloon, click → deep link (window focuses app) | Balloon only fires while wrapper runs; single pending deepLink (last notification wins). Notification is not a Windows toast-center entry. |
| Android (Capacitor) | local notifications (backgrounded), **FCM push (backgrounded + killed)**, tap → deep link, haptics, `POST_NOTIFICATIONS` | FCM push needs a real registered device token — test with the installed APK, not the web view. Foreground arrivals via `pushNotificationReceived` dedupe against SSE via `presentedIds`. |
| Android (Flutter) | **FCM push (foreground display, backgrounded + killed tray)**, runtime permission prompt, tap → route, token auto-refresh | Same registered-token requirement; verify on a real device (`GET /api/notifications/tokens` + Settings → This Device card). |
| Windows (Flutter) | WinRT toasts from the live SSE hub, click → route | Process must be running; no closed-app push (would need a background service/MSIX). |
| iOS | not targeted | No `ios/` Flutter target exists and APNs credentials are absent — `pushDeliver` only sends to `android` platform tokens. |

Other fixed constraints:

- Reply attribution: `storeDiscordMessage` must resolve `row.reply_to`
  (message id) to that message's **author id** before calling
  `onStoredMessage` — passing the message id creates rows under a snowflake
  that belongs to no user (silent, nobody notified).
- Mirror attach: `ensureMirror` retries every 5s until the Discord client is
  ready. Routes register before login (`index.js` boots the dashboard first);
  without the retry, messages were only ingested on the first beta API call —
  i.e. never while the app stayed closed after a server restart.

- Snowflake precision: never convert ids to JS `Number` (see principle 3).
- `libsql.run()` returns `{changes}` — **no** `rowsAffected`; always
  `Number(r?.changes ?? r?.rowsAffected ?? 0)`.
- `memory.db` (notification/read-state) and `beta-chat.db` (messages) are
  different connections — engine helpers passed via `ctx.engine`, never the
  sidecar `deps.memoryRun`.
- PowerShell 5.1 `Get-Content/Set-Content` corrupts UTF-8 files (mojibake).
  Edit files with the editor tool or Node scripts only.

## Data-sync incident (root-caused & fixed, 2026-09-26)

Live QA found `user_notifications`, `user_notification_settings` missing from
`memory.web.db` and `beta_discord_messages` dropped from the sidecar — every
notification API call failed with `no such table`. Chain:

1. GitHub git-cache clone failed → fresh init → empty worktree →
   `git reset --mixed origin/main` (index=remote, worktree stays empty) →
   `git.add(['schema.sql','tables'])` **staged deletions** for every table file
   the export never rewrote → remote lost the JSON files.
2. Pull (`applyIncrementalGitDiff`) treats a missing remote JSON as
   "table deleted in Git" → `DROP TABLE` on the live local DB.
3. `notificationEngine.ensureSchema` only ALTERed `user_notifications`
   (never CREATEd it) → no self-heal; sidecar `ensureBetaSchema` runs only on
   first open of the cached connection → same.

Fixes (all three layers):

- `githubDbSync` structured sync stages **only files it wrote** — unwritten
  remote files are never staged for deletion; commit gated on staged files.
- Pull refuses `DROP` for protected state tables
  (`user_notifications`, `user_notification_settings`, `beta_channel_reads`,
  `user_channel_mutes`, `user_channel_levels`, `user_push_tokens`) and for
  **any populated table** (missing remote JSON + local rows = sync artifact,
  not retirement). Only empty tables may be dropped.
- Engine `ensureSchema` CREATEs the notification tables (+ indexes, incl.
  `user_channel_levels`) and revalidates every 30s, so a mid-session drop
  heals on the next call.
- Sidecar: `syncBetaTable` re-runs `ensureBetaSchema` before merging;
  `betaGet/betaAll/betaRun` retry once after recreating on `no such table`.

Recovery: sidecar rows restored from `origin/main:tables/beta_discord_messages.json`
(207 rows). Symptom signature: `[NotificationEngine] markChannelRead failed:
no such table` / `no such table: user_notifications` in web logs.

## QA

- Backend: `npx vitest run src/services/notificationEngine.test.js src/dashboard/routes/notifications.test.js src/services/fcmSender.test.js`.
- Flutter: `flutter analyze` + `flutter test test/push_notification_service_test.dart test/notification_parity_test.dart` in `moonstomper_app/`; `flutter build apk --debug` and `flutter build windows --debug` must stay green.
- Regression: `npx vitest run src/dashboard/routes/beta.test.js src/database/githubDbSync.test.js src/database/memoryDb.schema.test.js src/database/memoryDb.recovery.test.js`.
- Full: `npm test` + `npm run lint`.
- Device: install APK → open chat → `GET /api/notifications/tokens` shows the
  android token → send test push from a mention while app is killed.
