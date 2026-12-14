# Web -> Flutter Parity Tracker

Persistent memory for the MoonStomper web-to-Flutter port. Web repo (`C:/discordbot`) and backend contracts are READ-ONLY. Flutter target: `C:/discordbot/moonstomper_app`.

Legend: `[x] Working` (do not alter unless required) / `[ ] Partial` (exact gap) / `[ ] Missing` (build bottom-up: data -> state -> shared UI -> screen -> route -> tests).

## Baseline (do not regress)

- `flutter analyze`: **36 pre-existing info lints**, 0 errors/warnings (captured in `baseline_analyze.txt`). 0 NEW issues allowed.
- `flutter test`: **108 tests passed** (captured in `baseline_test.txt`).
- Web surface: 247 Express endpoints + 4 worker routes + 3 WS upgrade paths. Flutter: 17 routes (`lib/core/router/app_router.dart`), 95 distinct endpoints called, 0 TODO/stub/UnimplementedError in `lib/`.
- Existing architecture: `go_router`, `ChangeNotifier` controllers, `ApiClient` singleton, `LocalStorage`, `ThemeData` in `core/theme`, adaptive `ResponsiveScaffold` + `Responsive` breakpoints 600/1024. No new state library or redundant package.

## Working - verified, do NOT alter unless required

- [x] Auth: Discord OAuth loopback + clipboard, 12-digit device code, demo login, session persist/logout (`lib/features/auth/login_screen.dart`, `lib/state/auth_controller.dart`).
- [x] Profile: nameplate display/edit, vacation start/extend/end (`lib/features/profile/*`).
- [x] AI chat: history, SSE stream + stop, model badge, clear (`lib/features/ai_chat/ai_chat_screen.dart`).
- [x] Community chat: server/channel rail, history, send, delete, SSE + poll fallback, translate (`lib/features/chat/chat_screen.dart`).
- [x] Events: browse, register, cancel, roster, create/edit/roles, tabs (`lib/features/events/*`).
- [x] Tournaments: list, detail, bracket, generate/restart/declare winner (`lib/features/tournaments/tournament_screen.dart`).
- [x] Wiki: categories, reader, article CRUD, versions, rollback, comments, reactions, moderation flags, media library (`lib/features/wiki/*`).
- [x] Player search: debounced search + nameplate detail (`lib/features/search/player_search_screen.dart`).
- [x] Notifications: inbox, history read, settings, per-guild preferences, test toast, deep links (`lib/features/notifications/notifications_screen.dart`).
- [x] Guild admin: overview, members, commands, settings/modules, analytics, joining policy, join requests (`lib/features/guild_admin/guild_admin_screen.dart`).
- [x] Server discovery + join request/cancel (`lib/features/guilds/server_discovery_dialog.dart`).
- [x] Owner: cluster overview, servers approve/block, DB stats, storage overview/files/delete/reconcile, bot controls (`lib/features/owner/owner_screen.dart`).
- [x] Settings: theme, notification settings, updates manifest + SHA-256 verify, cache/bandwidth, owner storage tab (`lib/features/settings/settings_screen.dart`, `lib/core/updates/*`).
- [x] Voice: WebRTC mesh, signaling SSE/inbox, Discord bridge, ICE, metrics, parent, mute/deafen/forward (`lib/core/services/*`), platform-gated.
- [x] Push notifications (Android) + desktop native toasts (`lib/core/notifications/push_notification_service.dart`, notifications screen).
- [x] Sync/cache/offline outbox + LRU (`lib/core/cache/*`).
- [x] Adaptive shell: nav rail/sidebar desktop, bottom nav/drawer mobile, role-gated destinations (`lib/widgets/responsive_scaffold.dart`).

## Partial - exact gap

- [x] Community chat: member autocomplete (`GET /api/beta/servers/:guildId/members`), edit own message (`PATCH .../messages/:messageId`), translate language list (`GET /api/beta/translate/langs`). Web: `beta/shared/chat.js:395-500,1193-1244`; `translate.js:34-117`. Done in slice 2.
- [x] Community chat: mark channel read watermark (`GET/POST /api/notifications/channel-read`) — debounced write on channel open/send. Web: `beta/shared/chat.js:92-108`. Done in slice 2.
- [x] Notifications: unread badge (`GET /api/notifications/unread`), delete history (`DELETE /api/notifications/history`), levels (`GET/POST /api/notifications/levels`), mutes (`GET/POST/DELETE /api/notifications/mutes`), reset (`POST /api/notifications/settings/reset`), diag (`GET /api/notifications/diag`). Web: `beta/shared/notificationSettings.js:381-447,762-785`; `notifications.js:1203-1232,1393-1412`. Done in slice 4.
- [x] Notifications: live SSE stream (`GET /api/notifications/stream`) with badge state/notif events, reconnect, dispose. Web: `notifications.js:1012-1050`. Done in slice 16.
- [x] Events admin: templates CRUD, participant approve/check-in, judges, pause/resume, roster export. Web: `guildEvents.js:206-218,1108-1203,1246-1391`; server `S:6313-6470`. Done in slice 11 (`/event-admin`). Event roles endpoint already wired in existing event editor.
- [x] Guild admin: module request/resolve, clear stored Groq key, clear away member (`POST /api/guild/:id/vacation/clear`). Web: `guildManagement.js:568-591,593-660`; `ownerManagement.js:959-968`. Done in slice 6.
- [x] Tournaments: 3v3 role confirm/team generation, cancel match, reopen match, end, skip cooldown, judges. Web: `tournaments.js` + `S:6783-7120`. Done in slice 5 (admin-only popup, confirms, force prompt).
- [x] Wiki: advanced search (`GET /api/wiki/search`), suggest-edit request (`POST .../edit-request`), bookmarks/related pages (local). Web: `wiki/{search,comments,bookmarks,related}.js`. Done in slice 7.
- [x] Wiki admin: version detail (`GET /api/wiki/versions/:id`), edit-request queue + AI proposals + stats + category/page reorder (moderator/admin). Web: `wiki/{history,admin}.js`. Done in slice 8.
- [x] Wiki sync: incremental `GET /api/wiki/sync?since=` now used with persisted cursor; full refresh on cold cache. Web: `S:4981`. Done in slice 13.
- [x] Owner: bot status/analytics/system stats, contributed keys revoke/restore, cache bump, sync status. Web: `ownerManagement.js:6-8,909-980`. Done in slice 9 (new Insights tab).
- [x] Owner: console exec, DB table browser/export, GitHub sync/restore, cluster node power. Web: `ownerManagement.js:334-375,445-504,792,1026-1131`. Done in slice 10 (`/owner-tools`).
- [x] Voice: bot status (`GET /api/beta/voice/discord/status?guildId=`) now surfaced in community chat via GuildController + status dialog. Done in slice 14.
- [x] Update/downloads page: `GET /api/downloads/info` + platform download links. Web: `modules/downloads.js:10-77`. Done in slice 3 (in-app updater preserved).

## Missing - bottom-up build order

- [x] Personal: contributed API keys (`GET /api/user/keys`, POST submit/toggle, DELETE). Web `userKeys.js:8-219`. Done in slice 1.
- [x] Personal: AI memory viewer (`GET /api/user/memory`). Web `userMemory.js:4-45`. Done in slice 1.
- [x] Personal: command activity/history (`GET /api/user/commands`). Web `userActivity.js:4-68`; added `userCommands` constant without changing legacy `userActivity`. Done in slice 1.
- [x] Guild events admin: emoji/sticker picker + upload (`GET /api/stickers`, `/api/emoji/list`, `/api/emoji/upload`, DELETE both). Web `guildEvents.js:1604-1729`. Done in slice 12 (event admin "Emoji & Stickers" tab).
- [x] Owner: storage bulk delete (`POST /api/owner/storage/bulk-delete`) with selection checkboxes + confirm. Done in slice 9.
- [x] Platform: desktop Ctrl+1..Ctrl+0 nav shortcuts + Escape home; mobile chat swipe-to-reply/delete with haptics; image uploads gated by type/size (wiki media + emoji). Done in slice 15.

## Platform gaps and Flutter equivalents

| Web capability | Flutter equivalent / status |
|---|---|
| Browser OAuth redirect / cookies | Loopback + clipboard device code, Bearer token persistence (working) |
| Web Push API + Notification permission | `permission_handler` + FCM Android; desktop `local_notifier` (working) |
| Service worker cache + localStorage | `CacheDatabase` JSON buckets + `LruCache` + `LocalStorage` (working) |
| File input / drag-drop upload | `file_picker` not yet needed; wiki media uses byte upload in dialog; emoji upload needs image picker |
| Browser clipboard | `Clipboard` via `flutter/services` (used in login/search) |
| Native download (DownloadManager / .exe installer) | `/downloads` screen lists PC/mobile builds from `/api/downloads/info` and opens installer URLs via `url_launcher` (clipboard fallback); in-app APK/PC updates remain `UpdateService` |
| Keyboard shortcuts (desktop) | `CallbackShortcuts` + `Focus` in `ResponsiveScaffold` (Ctrl+1..0, Escape) - working |
| Lifecycle / visibility | SSE/poll cancel, timers/controllers disposed and `mounted` guards in voice, chat and all new screens - verified |

## Final audit evidence (slice 15)

- All tracker items `[x]`; no TODO/FIXME/UnimplementedError/empty handlers introduced in any new file.
- Files added: `PARITY_TRACKER.md`, `personal_repository.dart`, `personal_screen.dart`, `chat_parsers.dart`, `downloads_repository.dart`, `downloads_screen.dart`, `notification_parsers.dart`, `tournament_admin` methods (inline), `guild_admin_parsers.dart`, `wiki_discovery.dart`, `wiki_admin_screen.dart`, `wiki_admin_parsers.dart`, `wiki_sync_parser.dart`, `owner_parsers.dart`, `owner_tools_screen.dart`, `owner_tools_parsers.dart`, `event_admin_screen.dart`, `event_admin_parsers.dart`, `owner_insights` methods (inline).
- Packages added only for native gaps: `url_launcher` (external downloads), `image_picker` (emoji image selection).
- `flutter analyze`: 35 infos (baseline 36; one pre-existing lint fixed, 0 new errors/warnings/infos). Verified with diff against `baseline_analyze.txt`.
- `flutter test`: 148 passed (108 baseline + 40 new).

## Build / release status (post-parity)

- Android: `flutter build apk --release` EXIT=0 -> `build/app/outputs/flutter-apk/app-release.apk` (96.3 MB, built Nov 27). Local release-mode build; store signing config not verified.
- Windows: initially EXIT=1 (symlink privilege error 1314, Developer Mode off). After user enabled Developer Mode (`AllowDevelopmentWithoutDevLicense=0x1`), `flutter build windows --release` EXIT=0 -> `build/windows/x64/runner/Release/moonstomper_app.exe` (log `build_windows5.txt`).
- Windows installer: `makensis //DAPPVER=1.0.23 installer.nsi` EXIT=0 -> `dist/MoonStomper-Setup.exe` (25.47 MB, Nov 27; log `nsis_build2.txt`). Not copied to `beta/pc` (web repo stays read-only).
- Release: pushed commit `e8c8a54d` to `origin/main`; `npm run release` EXIT=0. GitHub Release `v1.0.23` updated with fresh `MoonStomper-Setup.exe` (25,472,808 bytes) and `MoonStomper.apk` (100,998,708 bytes) plus legacy shells (log `release_run.txt`). Verified via `gh release view v1.0.23`.

## Slice log

1. **Personal data (keys / memories / activity)** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (`userCommands`), `lib/features/personal/personal_repository.dart` (transport seam, defensive parsing, validation, backend error surfacing).
   - State/UI: `lib/features/personal/personal_screen.dart` (3 tabs, per-tab loading/error/retry/empty, adaptive 900px breakpoint, confirm dialogs, haptics, mounted guards, controller dispose).
   - Route/DI: `lib/core/router/app_router.dart` (`/personal`), `lib/widgets/responsive_scaffold.dart` (nav item).
   - Tests: `test/personal_feature_test.dart` (6 tests: parsing, validation, error propagation, widget smoke).
   - Verify: `flutter analyze` 36 baseline infos (0 new); `flutter test` 114 passed (108 baseline + 6 new).

2. **Community chat fetch/edit/read-watermark gaps** - DONE.
   - Data: `lib/core/api/api_client.dart` (`patch`), `lib/features/chat/chat_parsers.dart` (language/member payload parsers), `lib/models/chat_message_model.dart` (`copyWith`).
   - State/UI: `lib/features/chat/chat_screen.dart` - member picker (bottom sheet mobile / dialog desktop), edit dialog with 2000-char guard + optimistic local update, translation target picker, 600ms debounced read watermark, timers/controllers disposed.
   - Route/DI: unchanged (existing `/community-chat`).
   - Tests: `test/chat_parity_test.dart` (4 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 118 passed (114 + 4 new).

3. **Downloads / Apps page** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (`downloadsInfo`, `downloadDirect`, `webAppShell`), `lib/features/downloads/downloads_repository.dart` (defensive build parsing).
   - State/UI: `lib/features/downloads/downloads_screen.dart` - adaptive card grid, native/web badges, version + size, download actions via `url_launcher` with clipboard fallback + mounted guards.
   - Route/DI: `lib/core/router/app_router.dart` (`/downloads`), `lib/widgets/responsive_scaffold.dart` (nav item).
   - Package: added `url_launcher ^6.3.1` (no existing dep covered external URL launching; supports Android/Windows).
   - Tests: `test/downloads_feature_test.dart` (3 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 121 passed (118 + 3 new).

4. **Advanced notification controls** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (6 additions), `lib/features/notifications/notification_parsers.dart` (defensive unread/level/mute/diag parsing).
   - State/UI: `lib/features/notifications/notifications_screen.dart` - third "Advanced" tab with unread count, clear-history confirm, per-channel level dropdowns, mute switches, diagnostics, reset confirm; mounted guards + snackbars.
   - Route/DI: unchanged (existing `/notifications`).
   - Tests: `test/notification_parity_test.dart` (3 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 124 passed (121 + 3 new).

5. **Tournament host/admin controls** - DONE.
   - UI: `lib/features/tournaments/tournament_screen.dart` - "More admin tools" menu: 3v3 role confirm (healer checkboxes), generate teams (force preview), skip cooldown, cancel match, change winner, end tournament, judge add/remove; guards by `canManage`/admin, confirmations, snackbars, mounted checks.
   - Route/DI: unchanged (existing `/tournaments`).
   - Tests: `test/tournament_admin_test.dart` (2 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 126 passed (124 + 2 new).

6. **Guild admin module/key/away actions** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (3 routes), `lib/features/guild_admin/guild_admin_parsers.dart` (ID + masked-key helpers).
   - State/UI: `lib/features/guild_admin/guild_admin_screen.dart` - clear-away button, server Groq key save/remove with masked hint, module request + owner resolve dialogs; confirmations, controller dispose, mounted guards.
   - Route/DI: unchanged (existing `/guild-admin`).
   - Tests: `test/guild_admin_parity_test.dart` (3 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 129 passed (126 + 3 new).

7. **Wiki discovery** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (`wikiSearch`), `lib/features/wiki/wiki_discovery.dart` (payload parser + related-page scoring).
   - State/UI: `lib/features/wiki/wiki_screen.dart` - debounced server search with local fallback + spinner, suggest-edit dialog with validation, persisted bookmarks via `LocalStorage`, related-pages cards; timers/controllers disposed.
   - Route/DI: unchanged (existing `/wiki`).
   - Tests: `test/wiki_discovery_test.dart` (3 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 132 passed (129 + 3 new).

8. **Wiki moderation console** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (12 routes), `lib/features/wiki/wiki_admin_parsers.dart` (defensive stats/rows/confidence).
   - State/UI: `lib/features/wiki/wiki_admin_screen.dart` - 5 tabs (stats, pending changes approve/reject, AI proposals approve/reject + reindex, category/page bulk reorder, version detail); retry/error, mounted guards.
   - Route/DI: `lib/core/router/app_router.dart` (`/wiki-admin`), `lib/widgets/responsive_scaffold.dart` (admin-gated nav item).
   - Tests: `test/wiki_admin_test.dart` (2 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 134 passed (132 + 2 new).

9. **Owner insights + storage bulk delete** - DONE.
   - Data: `lib/core/api/api_endpoints.dart` (7 routes), `lib/features/owner/owner_parsers.dart` (defensive map/row/text helpers).
   - State/UI: `lib/features/owner/owner_screen.dart` - 6th "Insights" tab (bot/system status, sync, analytics, cache bump, key revoke/restore), storage selection checkboxes + bulk-delete confirm; resilient parallel loads (`catchError` per request), mounted guards.
   - Route/DI: unchanged (existing `/owner`).
   - Tests: `test/owner_insights_test.dart` (2 tests).
   - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 136 passed (134 + 2 new).

10. **Owner console / DB browser / cluster** - DONE.
    - Data: `lib/core/api/api_endpoints.dart` (7 routes), `lib/features/owner/owner_tools_parsers.dart` (table/node/log parsers).
    - State/UI: `lib/features/owner/owner_tools_screen.dart` - 3 tabs: allowlisted console + GitHub sync/restore confirms, paginated DB browser with authenticated JSON/CSV export dialog + clipboard, cluster node details/logs + power actions.
    - Route/DI: `lib/core/router/app_router.dart` (`/owner-tools`), `lib/widgets/responsive_scaffold.dart` (owner-gated nav item).
    - Tests: `test/owner_tools_test.dart` (3 tests).
    - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 139 passed (136 + 3 new).

11. **Event administration** - DONE.
    - Data: `lib/core/api/api_endpoints.dart` (8 routes), `lib/features/events/event_admin_parsers.dart` (templates/participants/judges).
    - State/UI: `lib/features/events/event_admin_screen.dart` - guild selector, event pause/resume, participant approve/check-in, judge add/remove, authenticated roster export (JSON/CSV) with clipboard, templates CRUD; lazy detail loads, mounted guards.
    - Route/DI: `lib/core/router/app_router.dart` (`/event-admin`), `lib/widgets/responsive_scaffold.dart` (admin-gated nav item).
    - Tests: `test/event_admin_test.dart` (2 tests).
    - Verify: `flutter analyze` 36 infos (0 new); `flutter test` 141 passed (139 + 2 new).

12. **Emoji / sticker picker** - DONE.
    - Data: `lib/core/api/api_endpoints.dart` (6 routes), reused existing `ApiClient.uploadMultipart`.
    - State/UI: `lib/features/events/event_admin_screen.dart` - third tab listing server emoji + custom stickers, image picker with 8 MB guard, name sanitization, multipart upload, guarded deletes.
    - Package: added `image_picker` (native image selection on mobile/desktop; no existing dep covered it).
    - Route/DI: unchanged (`/event-admin`).
    - Tests: extended `test/event_admin_test.dart` endpoint assertions.
    - Verify: `flutter analyze` 35 infos (0 new; one pre-existing wiki lint fixed in passing); `flutter test` 141 passed.

13. **Incremental wiki sync** - DONE.
    - Data: `lib/features/wiki/wiki_sync_parser.dart` (response/cursor/merge helpers).
    - State: `lib/core/cache/sync_service.dart` - `wiki_cursor` watermark, delta fetch via `ApiEndpoints.wikiSync(since)`, full refresh at cursor 0, offline cache fallback.
    - Route/DI: unchanged (background sync service).
    - Tests: `test/wiki_sync_test.dart` (3 tests).
    - Verify: `flutter analyze` 35 infos (0 new); `flutter test` 144 passed (141 + 3 new).

14. **Discord bot voice status** - DONE.
    - Data: `lib/state/guild_controller.dart` (`fetchVoiceBotStatus` using existing constant).
    - UI: `lib/features/chat/chat_screen.dart` - status button in voice channel section with connected/channel dialog; mounted guards.
    - Route/DI: unchanged (`/community-chat`).
    - Tests: extended `test/chat_parity_test.dart` endpoint assertion.
    - Verify: `flutter analyze` 35 infos (0 new); `flutter test` 145 passed (144 + 1 new).

15. **Platform interactions** - DONE.
    - UI: `lib/widgets/responsive_scaffold.dart` - `CallbackShortcuts` + `Focus` with Ctrl+1..Ctrl+0 and Escape; `lib/features/chat/chat_screen.dart` - `Dismissible` on mobile messages (swipe reply / swipe delete for own messages) with haptics; desktop disables swipe.
    - Route/DI: unchanged.
    - Tests: `test/platform_interaction_test.dart` (2 tests).
    - Verify: `flutter analyze` 35 infos (0 new); `flutter test` 147 passed (145 + 2 new).

16. **Live notification stream** - DONE.
    - Data: `lib/core/api/api_endpoints.dart` (`notificationsStream`).
    - State/UI: `lib/features/notifications/notifications_screen.dart` - authenticated SSE client with `state`/`notif` handling, unread badge in header, 5s reconnect, stream/client/timer disposal and mounted guards.
    - Route/DI: unchanged (`/notifications`).
    - Tests: extended `test/notification_parity_test.dart` endpoint assertions.
    - Verify: `flutter analyze` 35 infos (0 new); `flutter test` 148 passed (147 + 1 new).

17. **Post-release website rewards UI + Home events carousel** - DONE.
    - Manage rewards tabs now mirror the website: All players, This week, Repeating, History.
    - This week: Show registered popup with points/status, Mark as given, Undo given, Release, Publish hidden draft, Delete with named losses, points/left counts.
    - All players: week selector, search, All/Left/Given/Unverified chips (default Left), ranked points, per-reward given/not-given toggles, player detail with 12-week history, chosen rewards and screenshot.
    - Repeating: list/create/pause/resume/generate/delete schedules; a repeated reward is also added to the current week.
    - History: one card per finished week with every registered player and give/undo actions.
    - Service: schedules list/toggle/generate/delete, claim undistribute, player detail/history, report withdraw.
    - Home: `pickHomeEvents` orders signed-up events first then upcoming; card rotates every 4s with dots/arrows and Sign up for unjoined events.
    - Score card prefers the live `current` row over the frozen weekly snapshot.
    - Public roster copy/count now reflects everyone read from screenshots, with a verified check mark.
    - Tests: extended `test/home_logic_test.dart`; `flutter test` 347 passed; `flutter analyze` 35 infos (0 new).
