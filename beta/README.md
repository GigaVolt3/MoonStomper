# MoonStomper Chat — Beta apps (community chat, Discord-like)

Standalone wrappers around the main website, no browser needed. Both default
to the **Chat-only view**; the **top-right switch** flips between Chat and
Main Website. The main website itself is untouched — same chat works there too.

## Binaries (committed) + source (committed)

```
beta/
  shared/       shell.html + shell.js/css + chat.js/css + live.js + resolver.js
                + config.js + serve.cjs ............ SOURCE (single shell)
  pc/           wrapper.cs + build.bat + app.manifest ... SOURCE
                (app.manifest = PerMonitorV2 DPI awareness: crisp rendering
                on high-DPI displays instead of OS bitmap-stretch blur)
                installer.nsi + build-installer.bat .. SOURCE (NSIS setup)
                MoonStomperChat.exe + WebView2 DLLs  APP (10KB, system Chromium)
                MoonStomperChat-Setup.exe .......... INSTALLER (per-user, no admin,
                  Start Menu + Add/Remove Programs + Uninstall.exe)
                open.bat ........................... double-click to open
                src-tauri/ ......................... alt lite path (needs Rust)
  mobile/       package.json + sync.js + patch-manifest.cjs + build-apk.bat
                + capacitor.config.json + boot.html .... SOURCE
                MoonStomperChat-beta.apk ........... APP (3.8MB, System WebView)
                open.bat ........................... double-click to open/deploy
```
Bootstrap: the APK bundles only `boot.html` → finds a live host, then hands
the WebView to the remote `/beta/shell.html` (same-origin login + chat).
Bundling the full shell would trap API calls on a `localhost` origin where
third-party cookies die — login would never stick.

Ignored (regenerated): `mobile/www/`, `mobile/android/`, `pc/lib/`,
`*/node_modules/`, Tauri `target/`.

## Choice rationale (lite text chat)

- **PC → WebView2 wrapper (not Electron).** 10 KB exe on the inbox .NET
  Framework, renders with the system's Chromium (WebView2 Runtime). Electron
  would ship a second Chromium (~200 MB). Session persists in
  `%LocalAppData%\MoonStomperChat`. Start host failover baked in (walks the
  render chain).
- **Mobile → Capacitor 6 (not TWA).** Android System WebView = Chromium, plus
  native mention alerts + haptics, which a TWA cannot do.

## Same-origin design (no CORS, no token juggling)

The shell is served **from the main site** at `/beta/shell.html`
(`src/dashboard/server.js`), so the wrappers share the Discord session cookies
with the website. Login once, chat works.
OAuth `state` cookies are `SameSite=Lax`: login works top-level and in the
shell's **same-origin** iframe (PC exe, mobile bootstrap) but NOT from a
`localhost` page (browser preview) — third-party context drops the state
cookie and Discord bounces with 403. Preview is read-only; use exe/APK to
log in.
Backup renders bounce the `.html` to the live primary via the existing cluster
redirect; the exe also walks the chain if its start host is down.
Local `open.bat` browser previews are read-only for chat (GET preview CORS);
full chat needs the deployed site or `?site=` override.

## Run

```bat
beta\pc\open.bat        :: launches MoonStomperChat.exe (builds if missing)
beta\pc\build.bat       :: rebuild exe (needs network once for WebView2 pkg)

beta\mobile\open.bat    :: adb device? install+launch APK : browser preview
beta\mobile\build-apk.bat :: rebuild APK (needs Android SDK + JDK 17+)
```

## Auto-update (no links exposed)

Both apps check `GET /api/downloads/info` on every startup and silently
fetch + install a newer build. No download buttons or URLs anywhere in UI.

- **PC:** `version.txt` (shipped by installer) vs pinned `pc` version in
  `beta/version.json`. Newer remote → downloads Setup to `%TEMP%`, exits,
  installer runs `/S`. Any failure → app starts normally.
- **Mobile:** bootstrap compares `App.getInfo().version` (APK `versionName`)
  vs pinned `mobile` version. Newer remote → system installer via Browser
  plugin (OS confirmation prompt is mandatory on Android).

Release a new build: bump `beta/version.json` → rebuild that platform
(`beta/pc/build.bat` + `build-installer.bat`, or `beta/mobile/build-apk.bat`)
→ commit the version file + binary → push. `build-apk.bat` sets
`versionName` from `version.json` and auto-increments the committed
`.versioncode` counter (Android rejects updates without a rising versionCode).

## Login (split per platform)

One **Login with Discord** button everywhere, different path per shell:

- **PC exe / desktop:** direct Discord OAuth top-level in the same WebView
  (`/auth/login?next=/beta/shell.html`). Same cookie jar — one button, no
  code field ever shown.
- **APK:** `/auth/app-login` in a Custom Tab (Discord blocks OAuth inside
  embedded mobile WebViews). After Discord auth the browser page silently
  deep-links back (`moonstomper://auth`, redeemed by `MainActivity` at
  `/auth/device?code=`) and the app opens already signed in — nothing to
  type. Fallbacks, in order: clipboard watch (Capacitor Clipboard, polls
  while the gate is shown) and a manual 12-digit code field under the gate
  button (mobile only). The browser page shows the code small, only as a
  fallback reference.

Codes are `crypto.randomInt` 12-digit, single-use, 60 s TTL, redeem
rate-limited per IP (60/5 min), so online guessing is dead. Failures bounce
to the shell gate instead of a dead page.

Robustness: a stale or double-fired link lands on the shell gate with
"already used or expired — tap once more" instead of a dead page.
Already-logged-in users never see the gate. Platform detection is Capacitor
first, then OS UA tokens only — a custom app UA token must never route the
PC exe into the mobile path.

## Discord mirror (servers, channels, roles, texts)

The apps are a text-chat clone of Discord — nothing is hardcoded:

- **Servers:** every guild shared by the bot and the member (owner: all).
- **Channels:** text + announcement only (no voice/stage/forum/threads). A
  channel shows only when **both** the member and the bot have ViewChannel
  (+ history). `canSend` marks read-only ones.
- **Roles:** id/name/color/position per server; the member's top role color
  tints their name in both apps.
- **Texts:** every new Discord message is mirrored to sqlite in real time
  (plus history backfill on open). Media skipped — attachments, stickers
  and embeds never stored or shown, text only.
- **Send:** posts through a per-channel `MoonStomper Chat` webhook with the
  member's own name + avatar, so Discord shows the proper user profile
  (fallback: plain bot message when webhooks aren't allowed). The send is
  stored + broadcast, keeping app and Discord in sync both ways.
- **Retention:** 4h rolling window (`beta_discord_messages`), pruned hourly.

## Voice (vc(beta), Phase 0–6 scaffold)

Third tab `🔊 vc(beta)`: P2P-only voice, tree-routed, coordinator on the main
site. PC exe first (WebView2 mic grant baked in). Cap 32, fanout 3. Details,
tuning knobs, stress harness (`scripts/vc-stress.cjs`) and report template:
`beta/VOICE.md`.

## Notes

- 20 msgs/min/user send cap (beta).
- SSE is per-guild-channel; an 8 s poll safety net covers multi-render failover.
- PC exe minimizes to tray (close = hide); quit via tray menu.
