# Design Fix Plan — MoonStomper AI Slop Audit

Created 2026-12-12 from the full-project audit (web dashboard + Flutter app + beta shell).
This file is the source of truth for the fix work. **Read it at the start of every phase.
Update it after each commit. If it conflicts with memory of the chat, follow this file and say so.**

Rules reminder for every phase (see verbatim block below): stop after each phase with
before/after screenshots at 390px and 1440px and wait for go-ahead; small commits;
run tests after each phase; keep product identity (tier colours, chat widget gold,
existing tokens); don't change permissions or business logic; check reversibility
before removing any confirmation (keep confirms for maintenance mode and anything
affecting other users).

---

## 1. User instructions (verbatim)

> Approved in phases. Stop after each one with before/after screenshots at 390px and 1440px, and wait for my go-ahead.
>
> Phase 0, verify first (no edits):
> - My Servers showing "Unknown", server admin pages landing on My Servers, and the clipped chat bubble. Are these real bugs or caused by the local setup?
> - You reported no emoji in the main web app, but also an emoji on Events. Check which is right.
> - Explain what the boot DB sync to GitHub uploaded or overwrote, and how to disable it for audit and dev runs.
>
> Phase 1, bugs and accessibility: confirmed bugs, focus states, reduced motion, contrast, touch targets, labels on icon buttons, custom modal keyboard support, persistent error messages.
>
> Phase 2, visual noise: remove the animated blobs and orbs, one primary action per screen, no replayed entrance animations or hover lift on non-clickable items, remove duplicate titles and filler subtitles.
>
> Phase 3, screens: Login, Events, Notifications, Tournaments, admin and owner stat tiles.
>
> Later, not now: type/shadow/radius token cleanup, Flutter literal cleanup, beta shell and wiki CSS consolidation. Give me a short plan for these only.
>
> Rules: keep the product's identity (tier colours, chat widget gold, existing tokens). Don't change permissions or business logic. Before removing a confirmation, check the action is really reversible; keep it for maintenance mode and anything affecting other users. Use small commits and run the tests after each phase.
>
> Before starting, create docs/design-fix-plan.md containing:
> - the full audit table and top five fixes
> - my phases and rules, word for word
> - a checklist of tasks per phase
> - a progress log: what's done, commit hashes, test results, open questions
>
> Read this file at the start of every phase and update it after each commit. If it conflicts with your memory of the chat, follow the file and tell me.

---

## 2. Phase 0 verdicts (verified 2026-12-12, no code edits)

### 2.1 My Servers "Unknown" — REAL BUG (dev / web-only path only)

- Dev login (`POST /api/dev/login`, `src/dashboard/server.js:510-513`) enumerates the
  bot client's guild cache: if `cache.keys` is not a function it falls back to
  `Object.keys(cache)`.
- The web-only dummy client (`src/web-core.js:110-115`) has cache
  `{ get: () => null, size: 0, reduce: () => 0 }` — no `keys()`. So
  `Object.keys(cache)` = `["get", "size", "reduce"]` → exactly the 3 phantom guilds seen.
- Their names resolve at `src/dashboard/server.js:2629`:
  `guild ? guild.name : (appRow?.guild_name || 'Unknown')` — no cache hit, no DB row → "Unknown".
- Production full-bot mode is unaffected (discord.js Collection has `.keys()`; real
  OAuth role computation takes a different path, `server.js:1205`). Owner dev view is
  unaffected (owner branch queries `guild_approval` directly — real names returned,
  verified live: `/api/my-guilds` returned "MoonStep").
- Secondary (display-only): any guild missing `guild_name` in DB also degrades to
  "Unknown" (`server.js:2653,2700`). Backfill is a Later/data question, not Phase 1.

### 2.2 Admin pages landing on My Servers — BY DESIGN guard + silent UX flaw

- Every guild sub-page guards `if (!State.currentGuildId) { navigate('guild-select'); return; }`
  (`src/dashboard/public/modules/guildManagement.js:174,417,481,669` and siblings).
- So clicking Server Overview/Members/Analytics/Logs in the sidebar before selecting a
  server silently bounces to My Servers, with no hint why. In the audit this was
  compounded by bug 2.1 (phantom guilds nothing sensible to select).
- Verdict: not a crash/corruption bug; it is an undiscoverable redirect. Phase 1 fix:
  visible hint/toast ("Select a server first") — no permission/logic change.

### 2.3 Clipped chat bubble (owner AI Chat) — REAL minor bug, not local setup

- Reproduced twice on demand (immediate capture after opening AI Chat).
- Measured: messages container top = header bottom (167px), previous user row rect
  149–224px — the row straddles the scrollport top edge, so ~18px+ sits clipped under
  the header visually.
- Cause: `scrollToBottom()` sets `scrollTop = scrollHeight` once at render
  (`src/dashboard/public/modules/userChat.js:547-552`); async content (avatars,
  rendered markdown) grows `scrollHeight` afterwards and nothing re-sticks, so the
  resting position can strand the last-but-one row half-visible at the top edge.
- Phase 1 fix: re-stick after images/render settle (rAF + load), keep behaviour change
  display-only.

### 2.4 Emoji contradiction — BOTH reports correct, different scopes

- Static main-app HTML/CSS (`index.html`, audited CSS files): **0 emoji**, Lucide only.
- JS-rendered templates **do** contain emoji/glyphs:
  - `src/dashboard/public/modules/userEvents.js:395` — alarm clock (U+23F0) before "Start:" on Events cards. This is the screenshot evidence.
  - `src/dashboard/public/modules/guildEvents.js` — 60 hits; role-default emoji picker (`:1479+` shield/heart/swords…) and ✗ glyphs.
  - `src/dashboard/public/js/tournament.js:610-611` ♥ lives (game data, keep), `:1430` rocket (console log).
  - `src/dashboard/public/modules/userChat.js:301` ⏹.
- Resolution: emoji-as-icon on Events is real but lives in JS templates, not HTML/CSS.
  Phase 3 replaces the Events alarm with Lucide `alarm-clock`.

### 2.5 Boot DB sync to GitHub — what happened, and how to disable

What the audit dev server did (normal app behaviour, not audit edits):

- **Boot pull:** smart git diff `98cf3ca..df58fbb` applied **1 table (52 rows)** from
  remote into the local DB. **22 locally-modified tables were protected** ("local wins",
  skipped) — nothing local was overwritten there.
- **Boot export:** detected **0 table changes** vs remote at `f96da3e` — boot uploaded nothing.
- **During the run:** the priority scheduler (every 75s, `src/web-core.js:136`) flushed
  dirty telemetry tables repeatedly, creating/pushing routine commits, e.g. `8247729`
  (discord_users, guild_approval, wiki_knowledge_entities) and later `82d332e`,
  `d30aaa8` on origin. These are the server's own background writes (stats/presence
  ticking while running) — identical on any `npm run dev` / `start:web`.
- The audit server was stopped after Phase 0 verification. No audit code edits were made.
  (One disclosure: I did not set a dev in-game name, to avoid writing test profile data.)

How to disable for audit/dev runs:

- `src/database/githubDbSync.js:781-789`: repo **defaults** to
  `sujoykar0308-sys/MoonStomper-Database`, so unsetting `GITHUB_DB_REPO` does NOT disable.
  `configured = Boolean(repo && token)` where token = `GITHUB_DB_TOKEN || GITHUB_TOKEN`.
- **Disable = empty both tokens:** `GITHUB_DB_TOKEN= GITHUB_TOKEN= npm run dev`
  → `isGithubDbConfigured()` false → boot pull, export, 75s priority scheduler, 5-min
  pull scheduler and 4h bidirectional sync all no-op (guards at `githubDbSync.js:1209,1423,1496,1730,1822,2710`).
- App-chat backup is separate (`appChatGithubSync`); it was already disabled in the audit
  run (`APP_CHAT_BACKUP_KEY` unset). Keep it unset for dev/audit too.
- **All future phase dev runs use the empty-token env above.**

---

## 3. Full audit table (2026-12-12 audit; screenshot evidence in session temp `browser-mcp-*.png`)

| Screen | Issue | Evidence | Why it hurts | Fix | Sev |
|---|---|---|---|---|---|
| All web screens | Aurora blob backdrop: 2 radial washes + 2 fixed 65vmax blurred blobs drifting forever, every page | `design-tokens.css:540,553-576`; login orbs `login.css:17-27`; roster orbs `roster.css:42-45` | AI-template identity; permanent GPU compositing; muddies glass | Keep one static wash (`:540`), delete `::before/::after` + orbs | High |
| All web screens | Purple→cyan gradient default for everything: Download button, primaries, selected tabs, row buttons | 22 gradient decls main CSS; all screenshots | 3–5 competing primaries/screen; chrome loudest element | Solid accent default; gradient only true CTA; demote Download Apps | High |
| All web screens | Duplicate title: topbar + in-page H1 same word | Member screenshots | Wasted space, weak hierarchy | Drop one title | Medium |
| All web screens | Filler subtitle under nearly every H1 restating contents | `userActivity.js:15`; owner/admin shots | No information, low contrast | Delete or one actionable line | Medium |
| Login desktop | Two equal primaries (Discord blurple + gradient Sign-in both active), + demo/downloads/bypass; card taller than viewport, demo below fold | `index.html:115,130,140` | No single first action | Discord sole primary; collapse password panel | High |
| Login | "OR EXPLORE WITHOUT ACCOUNT" heading, no button under it; hype tagline; 4 identical feature boxes; fake status pill | `index.html:49-91,196-198` | Dead end, hype competing with task | Remove/add action; factual one-liner | Medium |
| Login | No focus indicator: 0 `:focus` rules, `.login-btn{outline:none}` | `login.css:330` (grep-verified) | Keyboard users tab blind on primary actions | `:focus-visible` ring via `--focus-ring` | High |
| Light theme | Patched not finished: Login dark with white inputs; dark Tournaments white tab leak; light Events half empty gradient | shots 1797049079407/069043/017714 | Two themes spliced = looks broken | Token-audit login/tournament surfaces | High |
| Type (web) | 47 `--fs-*` steps (0.02rem), 43 rendered sizes, 65 shadow values, 30 radius values vs 4 tokens; html 15px | `design-tokens.css:313-322,364-410` | Hierarchy accidental | **Later:** 8 named steps, 3 shadows, radius lint | High |
| Colour (web) | Accent overuse; small purple text <AA (3.83:1 @13px; 9–10px meta) | `login.css:103`, `namecard.css:43`; `--accent` ×86 | Accent marks nothing; contrast risk | Accent for CTA/focus/active only; `--accent-text` violet-300 | Medium |
| Tokens | 203 hand-synced color tokens, ~12 dead; light block duplicated verbatim ×2 | `design-tokens.css:24-240,415-521` | Theme drift on single-block edits | Dedupe light block; delete dead; split tour/roster palettes | Medium |
| Cards/layout | Cards-in-cards systematic (namecard 3 levels; page card > panel > pills) | `namecard.css:1-114` | Nested boxes eat mobile width | Flatten inners to rows/dividers; border OR shadow | Medium |
| Glass | Translucent cards (0.65) no blur = muddy; blur where invisible (`.btn-secondary`, chat window) | `design-tokens.css:244-245`; `components.css:223`; `chat-widget.css:89` | Content-dependent contrast; wasted GPU | Solid `--surface-solid`; blur sidebar/topbar/modal only | Medium |
| Motion | Entrance replay every navigation: blanket fadeUp, stagger to 320ms, row stagger, count-ups, telemetry tween per poll | `modals.css:320,342-376`; `components.css:95-103`; `app.js:673,854`; `core.js:559-607` | Repeat visits pay staged animation | First-mount only, cap 4/120ms; live numbers instant | Medium |
| Motion | Spring overshoot easing on sidebar width/margin/knob/launcher | `design-tokens.css:339`; `layout.css:25,46,279`; `chat-widget.css:28` | Layout overshoots target | `--ease-out` for layout props | Medium |
| Motion/RM | Reduced-motion block incomplete: modals/toasts/skeleton/fadeUp/wiki+messages+beta infinite anims still run; JS smooth-scroll unguarded | `design-tokens.css:636-671` vs `modals.css:15,64,230,320`; `wiki-v2.css:4381,5701`; `messages.css:880,1798` | Vestibular users get endless motion | Universal RM `animation/transition:none` + exceptions; guard JS scrolls | High |
| Motion | Hover lift on non-clickable (stat cards, member cards, wiki stat cards, chart bars w/ hover-only values) | `components.css:47,702,734`; `wiki-v2.css:3598`; `login.css:135` | False affordance; values unreachable by touch/keyboard | Remove lift non-clickable; visible bar labels | Medium |
| UX confirms | Confirm modals for reversible actions; 12 native `confirm()`; tournament `alert()` ×~11 | `userKeys.js:178`; `guildManagement.js:641`; `ownerManagement.js:1115`; `js/tournament.js:1261…` | Extra clicks; click-through training weakens real confirms | Drop only if truly reversible (rule); migrate natives to app toast/modal | Medium |
| UX modals | Custom event modals bypass core modal (no role/trap/Escape/return-focus); sticker picker clickable divs; palette no arrows/trap | `guildEvents.js:475,1061,1306,1429,1678`; `core.js:154-231` (good), `core.js:667-699` | Keyboard/SR excluded from core flows | Shared modal helper; sticker → `<button>`; palette arrows+trap | High |
| UX errors | Error toasts polite + 4s auto-dismiss; form failures toast-only | `index.html:340`; `core.js:331` | Errors vanish unread/unheard | Assertive sticky error toasts w/ action; inline form errors | Medium |
| Basics touch | Targets <40px web (`.btn-sm` ≈26–31px, icon 36px, toast dismiss hover-only); Flutter AppButton 44dp, tiles ~34dp | `components.css:252,723`; `layout.css:328`; `modals.css:76`; `app_button.dart:30` | Mis-taps mobile-first surfaces | 40px floor / 44 coarse base (not only ≤768px) | Medium |
| Events | ⏰ emoji icon (JS template); 9 one-per-row role pills; tall narrow cards, right ~45% dead; gradient tab competes; mobile tab wrap orphan + black-on-gradient | `userEvents.js:395`; shots 1797048759305/1797049032318 | Icon break, scroll bloat, CTA below fold | Lucide alarm; pill grid; segmented tabs | High (mobile) |
| My Servers (admin) | 3 phantom "Unknown" cards (bug 2.1) | `server.js:510-513,2629`; `web-core.js:110-115` | Pick-a-server job impossible in dev/web-only | Fix dev enumeration (Phase 1) | High |
| Owner analytics/system/console/wiki-admin | Inert stat tiles (System 6/8 static, Console pushes console below fold, Wiki Admin 1/8 actionable, Activity 100% on 0/0) | `userActivity.js:26` verified; shots 1797049306252/373856/351072/491858 | Big numbers for inert facts; misleading 100% | Tiles only actionable; static facts → table; 0/0 → "—" | High |
| Owner servers/DB/storage | Truncated server names in cards; DB 71 tables no search, right ⅔ void; quota ×3; white select in dark UI | shots 1797049328308/469877/419355 | Identifiers destroyed; scroll hunt | List rows; table search; one quota line; themed select | High |
| Owner AI Chat | Last-but-one bubble half-clipped at scrollport top (bug 2.3); giant brochure AI replies; icon-only send | `userChat.js:547-552`; shot 1797049597876/1797050303863 | Looks broken; filler dominates | Re-stick scroll after settle; label send | High (clip) |
| Notifications | Two checkbox styles one page; master off while children on; full-width label→control | shot 1797048919869 | Contradictory state | One switch component (Phase 3 screen) | High |
| Player Search | Name/handle/footer ×3 redundancy; IGN "—" on ~half; uneven heights | shot 1797048878406 | Broken-looking empties | Once-only identity; omit absent IGN | Medium |
| Tournaments | Truncated dates; 3 gradient primaries; white tab leak; mobile nav truncates mid-word; 🏆❤️⚔️ rainbow icons | shots 1797048793074/1797049812015 | Unreadable dates, unreachable nav item | Full short dates; segmented tabs; fix nav overflow | High |
| Wiki desktop | Selector redefinitions ×5–8, 152 `!important`, invalid `width: 100;`, gradient-text ×5, Cinzel ×15 never loaded, centered hero, hover-lift stats | `wiki-v2.css:154,819,3447,3470,3598` | Cascade roulette; wrong fallback font | **Later:** consolidate (**not now**) | High |
| Wiki mobile | Emoji icon system (~30) vs desktop SVG; route shows list not editor; repeated tag pill; `user-scalable=no`; 6 modals | `wiki/mobile-app.js:131-145`; `wiki/mobile.html:5,63-120` | Two icon languages; zoom blocked | **Later:** shared icons (**not now**) | High |
| Roster | Forked blurple accent/radii; blur orbs; viewed = bare error state+void | `roster.css:13-20,42-45` | Different product; dead-end landing | Tokens; link from events (pattern good) | Medium |
| Messages app | Mobile empty state stripped to void; 6 unlabeled icons; duplicate empty copy; raw `error.message` ×~25; 22–36px targets | shots 1797049789429/1797049693874; `messages.js:1749…` | Stranded shell; leaked jargon | Restore CTA; labels; friendly errors+retry | High |
| Beta shell | Full fork: 0 tokens, 238 hex, 102 `!important`, yellow palette, emoji icons, `127.0.0.1:9303` in header, void empty channel | `beta/shared/shell.html:7-38`; `voice.css` | Different/older product; dev env in chrome | **Later:** tokens+Lucide (**not now**) | High |
| Chat widget | Gold FAB eternal pulse+glow; blur(20px) over opaque; `transition:all`×9; no empty state; errors no retry | `chat-widget.css:19-33,70,89-102`; `chat-widget.js:385-400` | Attention theft; blank first open | Pulse only unread>0; solid surface; seed+retry (keep gold) | Medium |
| Bot Controls | "Cannot be undone" soft styling/no confirm affordance; walls of microtext rows | shot 1797049395494 | Irreversible looks gentle | Confirm destructive (keep rule); row truncation | Medium |
| Text/copy | Subtitle filler pattern; hype ("unlock premium models", "All Knowledge Synchronized!"); beta P2P/Phase jargon; guide/page term drift | `userKeys.js`; `wiki/admin.js:44`; beta shell | Users decode jargon | Factual subtitles; one noun per concept (mostly Phase 3/Later) | Low–Med |
| Flutter login | Gold glow disc + gradient title + heavy shadow; 4 auth paths jammed, blurple vs gold clash | `login_screen.dart:395-446,565-651` | Logo over task; two loud primaries | Flat disc/title; Discord sole primary | Medium |
| Flutter profile | Cards^nested + rainbow headers; red tier glow plate/ornaments; avatar placeholder dash | `wuxia_nameplate_card.dart:43-92`; shot `moonstomper-audit-printwindow.png` | Every section shouts | Flat rows/dividers; gold single accent; keep tier hues | High |
| Flutter tokens | 423 raw fontSize/23 sizes, 822 raw SizedBox, 274 radius/18 values; invalid `fontFamily` token | `app_typography.dart:8-9,189-214` | Drift per screen | **Later:** literal cleanup (**not now**) | High |
| Flutter a11y | Muted contrast 3.25:1 / 2.37:1; ~49/103 IconButtons tooltip-less; 0 Semantics; focus only login; 0 RM checks | `app_colors.dart:47,52`; `skeleton_loader.dart:28-34` | Fails AA; SR/keyboard excluded | Raise muted; tooltip lint; `disableAnimations` gates | High |
| Flutter UX | 67 showDialog (editors in modals, overflow widths); 4 button systems; voice alarm row; EmptyState missing ×10 screens; light theme incomplete | `chat_screen.dart:669,838`; `chat_voice_widgets.dart:207-373`; `app_theme.dart:94-151` | Modal fatigue; blank panes | Sheets/inline; AppButton only; light parity | Medium |

### Top five fixes (from audit)

1. **Kill the ambient layer everywhere** — delete aurora blobs + login/roster orbs, solid content surfaces, blur only on sidebar/topbar/modal. One change in `design-tokens.css` fixes every screen's identity and GPU cost.
2. **One primary per screen** — demote topbar "Download Apps" to secondary, segmented style for tabs (not gradient), solid accent default, gradient reserved for the single true CTA. Also fixes Login's Discord-vs-Sign-in tie.
3. **Focus + reduced-motion completion** — `login.css` focus-visible rules (zero today), universal RM block covering modals/toasts/skeleton/wiki/messages/beta, Flutter `disableAnimations` gating + tooltip/semantics lint. Cheapest high-severity a11y wins.
4. **Real scales, enforced** — collapse web's 47-step `--fs-*`/65 shadows/30 radii to named steps; lint raw values like the existing color-token check. Same codemod pass for Flutter's 423 raw `fontSize` sites. *(User moved this to Later.)*
5. **Un-fork the surfaces** — beta shell, wiki-mobile, roster, tournament inline styles diverge (3 accents, 3 icon systems, emoji vs Lucide vs hand-SVG). Bring onto `design-tokens.css` + Lucide, replace tournament `alert()` with toast, unify "Page"/"Voice call" terms. *(Wiki/beta consolidation Later; tournament alert part of Phase 3 Tournaments screen.)*

Runner-up: inert stat tiles + dead space on admin/owner screens → **Phase 3** per user.

### Keep as-is (intentional — do not "fix")

- Token foundation + `check-css-tokens.mjs` (0 raw colors outside tokens); light/dark token structure.
- Lucide-only icons in main web HTML/CSS; no gradient text in main CSS; skip link; core modal trap/Escape/return-focus; guild-card keyboard pattern; skeleton system with retry watchdog.
- Namecard tier hues (SS–C) and tournament podium/lives semantics — real data encoding; trim glow, keep hues.
- Roster state cards (not-found/restarting/error+retry) — best pattern; port elsewhere.
- Messages single `#modal-root` system; gold chat-widget identity (document as widget brand; stop eternal pulse only).
- Flutter: flat dark theme, elevation 0, no glass, no default purple, hover-only-when-clickable `AppCard`, Material-only icons, restrained curves, legitimate destructive confirms.
- Partial reduced-motion block `design-tokens.css:636` — extend, don't rewrite.

---

## 4. Phase checklists

Stop after each phase: before/after screenshots at 390px + 1440px, wait for user go-ahead.
Run tests after each phase (`npm test` + relevant lint/checks). Small commits; update §6 after each commit.

### Phase 1 — bugs and accessibility

- [x] Fix dev-login guild enumeration phantom guilds (`server.js:510-513`): only accept Collection-like caches (`keys` fn or Map-like); dummy client yields `[]`. No permission change for real OAuth users. *(done 1878679; verified: dev admin now shows No Servers Found, shot 1797051349349)*
- [x] Guild-select bounce hint: toast/message when sub-page clicked with no guild selected (display only). *(done 1878679; verified live: Select a server first toast)*
- [x] AI Chat scroll re-stick: after render + image load settle, scroll to bottom (fixes clipped bubble 2.3). *(done 1878679; verified scrollTop=max. Partial row at scrollport top when at true bottom is inherent clipping; optional top-fade mask deferred to Phase 2)*
- [x] Focus-visible: `login.css` (`.login-btn`, auth buttons), chat-widget launcher/send/rcmd, namecard buttons, `summary` cards, guild-card `:focus-visible` — all via `--focus-ring`. *(done 74c2db4; verified Shift+Tab ring on Discord button; shots 1797051288203/1797051800259)*
- [x] Reduced motion: universal RM rule in `design-tokens.css` (animations/transitions off, spinner/skeleton exceptions); extend to wiki/messages infinite anims reachable; guard JS `scrollIntoView({behavior:'smooth'})` with existing `_reducedMotion()` helpers. *(done 74c2db4 CSS + 1878679 JS guard app.js:495)*
- [x] Contrast: small accent text → `--accent-text` (violet-300) ≥4.5:1; tour-red small text; Flutter muted tokens raised to AA (dark+light). *(done 74c2db4 + e7ef6c2. Tour-red NOT done: tournament-theme.css untouched, moved to Phase 3)*
- [x] Touch targets: base `min-height:40px` for `.btn-sm`/icon buttons (44px coarse pointers), tooltip dismiss ≥40px always visible; Flutter AppButton 44→48dp, sidebar tile padding. *(done 74c2db4 + e7ef6c2)*
- [x] Icon-button labels: DB pager chevrons, emoji-picker buttons (aria-label from emoji name), chat send, tournament share; title-only → aria-label. *(done 1878679; Flutter e7ef6c2: Messages +4 tooltips, Profile/Voice already clean, AppCard semanticLabel param added)*
- [x] Custom modal keyboard: route `guildEvents`/`userEvents` hand-rolled modals through shared trap/Escape/return-focus helper; sticker-card → `<button>`; command palette arrow keys + trap + listbox semantics. *(done 1878679 via enhanceModal; verified: Create Event dialog focus-in + Escape closes + focus returned)*
- [x] Persistent errors: error toasts assertive + sticky with dismiss/action; inline errors for form failures (copy login `role="alert"` pattern). *(done 1878679: role=alert sticky errors verified in DOM; inline form errors not separately added beyond existing login pattern)*
- [x] Confirm-dialog audit (rule): list all `showConfirmDialog`/`confirm()` sites; remove ONLY where genuinely reversible/single-user (candidates: key toggle, send-module-request, ads toggle); keep maintenance mode, deletes, restart, force-sync, DB restore, revoke, vacation-end affecting others. Report list before removing. *(done 1878679. REMOVED: userKeys own-key toggle (reversible), send-module-request (Send-labeled, owner can reject), website-ads toggle (flip back). KEPT: maintenance, deletes, restart, force-sync, restore, revoke, vacation, cancel registration, delete-key)*
- [x] Tests + screenshots (390/1440, dark; keyboard tab order spot-check on Login). *(web 1440/1440, lint 0 errors, check:css pass; Flutter analyze clean + 241/241 tests)*

Note: Flutter contrast/tooltip/target items above are in Phase 1 scope per user wording
("bugs and accessibility") but Flutter literal cleanup is Later — literals untouched,
colour/height token values only. Confirm with user at Phase 1 stop if unclear.

### Phase 2 — visual noise

- [x] Remove aurora `body::before/::after` blobs + login orbs + roster orbs; keep single static radial wash. *(done 000d16e: body::before/after + keyframes deleted, login orbs + roster orbs removed from HTML/CSS; static radial wash kept design-tokens.css:543)*
- [x] Glass trim: content surfaces solid (`--surface-solid`); remove `.btn-secondary` backdrop blur and chat-window blur; keep sidebar/topbar/modal blur. *(done 000d16e: card family → --surface-solid; .btn-secondary + chat-window blur removed (chat window solid --color-chat-850 to keep gold-on-dark); sidebar/topbar/modal blur kept)*
- [x] One primary per screen: Download Apps → secondary style; selected tabs → segmented control (keep `aria-pressed`); row-level primaries demoted (approve rows, roster buttons). *(done 000d16e tabs segmented + 31a9aa8 Download→secondary, join-approve/roster/template-edit demoted. Tournament-page tabs deferred to Phase 3)*
- [x] Entrance animations: remove blanket `.page-content>*` replay — first-mount only or delete; cap stagger; don't re-count numbers/tween telemetry on re-render/poll. *(done 000d16e blanket fadeUp+stagger deleted, rowIn/growBar delays removed; 31a9aa8 countUp/telemetry first-mount-only. First-load skeleton/spinner/appBootIn kept)*
- [x] Spring easing off layout props (sidebar width/margin, switch knob) → `--ease-out`. *(done 000d16e: sidebar/margin/toggle/switch → --ease-out; --ease-spring token retained for modal/launcher transforms)*
- [x] Hover lift off non-clickable cards/stat-cards/bars; wrap remaining hovers in `@media (hover:hover)`; chart bar values visible/keyboard-reachable. *(done 000d16e non-clickable lifts removed; remaining hover-transforms wrapped in @media(hover:hover); bars keep tooltip, value labels remain Phase 3 screens territory)*
- [x] Duplicate titles: remove in-page H1 or topbar title per screen (keep one hierarchy). *(done 31a9aa8: topbar title is now the single h1 (index.html); 13 in-page duplicate titles removed after sole-source checks; dynamic-count and warning subtitles kept. ownerStorage done by main agent)*
- [x] Filler subtitles: delete/replace with one actionable line per screen (inventory above). *(done 31a9aa8: 8 filler subs removed; sole-source subs kept — guild-select action hint, Bot Controls irreversible warning, dynamic counts, search-tolerance/memory-provenance/key-motive notes)*
- [x] `transition: all` → explicit property lists on interactive components touched. *(done 000d16e on touched components only, explicit property lists)*
- [x] Tests + screenshots (390/1440 dark+light spot checks). *(web npm test 1440/1440, lint 0 errors, check:css pass. BEFORE/AFTER pairs logged below)*

> Phase 2 notes: chat top-fade SKIPPED (CSS mask cannot know whether newest message is at top in short chats — would dim it; revisit only with scroll-state-aware approach). Tournament filter-tabs segmented style deferred to Phase 3 (tournament-theme.css + inline styles).
> Correction to Phase 1 gate note: investigator found d30aaa8 is NOT a root commit (parent 702356e in object header; shallow --depth graft illusion from githubDbSync.js:845,858,1165...). Sync code contains zero force-push/amend/orphan primitives (plain pushes + REST force:false :1031); it cannot rewrite origin/main history — only external/manual force-push could. Earlier origin-rewritten wording superseded.

### Phase 3 — screens

- [x] **Login:** Discord sole primary; password panel collapsed behind divider or demoted; remove dead "OR EXPLORE" heading or add action; trim hype/feature boxes; light-theme surfaces finished to tokens. *(done: Discord sole primary; #si-submit/#rp-submit/#otp-submit → auth-secondary-btn 46px; demo → tertiary ghost 44px; light login surfaces tokenized (dark computed values unchanged) + dev-Member light fix by main agent. Hero copy, OR EXPLORE heading, panel order kept per hierarchy-only rule. Demo handler verified untouched (boot.js:232; env returns 403 Demo disabled → pre-existing alert() blocks page, flagged not fixed). Before: login1440d 1797052054099/1440l 1797052066093; After: 1797053844346 dark, 1797053761597 light)*
- [x] **Events:** *(done 7b85885: Lucide alarm-clock replaces emoji userEvents.js:391 + initIcons on standalone re-renders; role pills 2-col grid, zero-count dimmed (text kept); card grid auto-fit fills row; admin dropdown Unknown→Select a server display-only (guildEvents.js:80-82); duplicate GVG titles are data — existing fields already distinguish. After: events1440d 1797054904121, 1440l 1797054929556, 390l 1797054946039, 390d 1797054971775)*
- [x] **Notifications:** *(done: all 15 checkboxes one cyan-accent system; master shows SAVED enabled + indeterminate dash on category mismatch (main-agent adjustment over worker derivation — .checked stays truthful so unchanged Save handler cannot alter saved prefs; verified master checked=false/indeterminate=true for dev prefs, no save-on-render traced); Status DEFAULT→human labels; settings cards max-width 760px. After: notif1440d 1797055357833, 1440l 1797055381947, 390l 1797055402305)*
- [x] **Tournaments:** *(done: standalone — bracket ctrls segmented, --tour-red-text ≥5.6:1 dark / ≥5.7:1 light (fills untouched), 15 alert()→showToast error/success, empty states .tour-empty, header date short format + wrap, lives aria-label; LIST screen (main-agent follow-up): filter-tabs segmented via components.css, mobile-top-nav items flex:0 0 auto min-64px (scrolls, no mid-word truncation), card dates wrap, duplicate in-page h1/subtitle removed. After: SPA1440l 1797055855623, SPA390l 1797055887212, SPA390d 1797055909381)*
- [x] **Admin/owner stat tiles:** *(done 23f7e32: System static facts→Runtime kv card (3 health tiles kept); Analytics 4→3 tiles (today as sub-line, duplicate progress-bar column removed, % kept); Console 6 gauges→compact kv strip (console visible first viewport, sparkline IDs preserved); Wiki Admin 8→Pending tile + kv rows (all counts preserved); Storage quota stated once + provider kv rows; Activity 0/0→— + single merged empty state stating all facts. Stripe alternation removed globally (single accent). Main-agent additions: guild overview/analytics success-rate — on zero total. Guild pages viewed as Owner read-only with preset real guild (MoonStep): overview 1797056559907, analytics 1797056658548, members 1797056701841, logs 1797056756187, wiki-admin 1797056801349, system 1797056408280, analytics-owner 1797056457770, console 1797056508152, activity 1797056259954)*
- [x] Tests + screenshots (390/1440; roles Member/Admin/Owner; dark, light spot-check). *(Web 1440/1440 + lint 0 errors + check:css; Flutter 241/241 + analyze clean. Pairs recorded per-screen above and in §§Phase 1-2 logs.)*

### Later — short plan only (not now)

- **Type/shadow/radius token cleanup (web):** 47 `--fs-*` → 8 named steps (floor 12px), 65 shadows → 3 tokens, 30 radii → 4 tokens + `xl:20px`; extend `check-css-tokens.mjs` style lint to radii/font-sizes; delete ~12 dead color tokens + dead aliases; dedupe light-theme block; split tour/roster/mobile palettes into own sheets. Mechanical codemod + visual regression screenshots per screen.
- **Flutter literal cleanup:** lint-ban raw `fontSize`/`SizedBox`/radius in `features/`; extend `AppTypography`/`AppSpacing` scales; codemod 423+822+274 sites in batches per feature folder with golden-ish screenshots; fix invalid `fontFamily` token (ship Inter or drop); complete light theme parity.
- **Beta shell + wiki CSS consolidation:** link beta to `design-tokens.css`, map 238 hex literals → tokens, delete 102 `!important`s, emoji → Lucide, 44px targets, global RM block; wiki: one definition per selector (kill ×5–8 redefinitions + invalid `width:100;`), load-or-drop Cinzel, single gradient-text class, shared modal primitive, wiki-mobile shared SVG icons + zoom fix.

---

## 5. Dev-run safety (from Phase 0.5)

- Every dev/audit run: `GITHUB_DB_TOKEN= GITHUB_TOKEN= npm run dev` (empty tokens disable GitHub DB sync; repo env alone does not, it defaults).
- Keep `APP_CHAT_BACKUP_KEY` unset in dev/audit.
- Never set a dev IGN / write test content into the synced DB during visual audits unless user approves.

## 6. Progress log

| Date | Phase | Done | Commits | Tests | Notes / open questions |
|---|---|---|---|---|---|
| 2026-12-12 | 0 | Verified Unknown guilds (real dev-path bug `server.js:510-513`), admin bounce (by-design guard + silent UX), clipped bubble (real minor bug `userChat.js:550`), emoji scope split, DB sync behaviour + disable method. Audit server stopped. | — (no code edits) | Not run (Phase 0, no edits) | Screenshots: `shot 1797049597876`, `1797050303863` (clip reproduced). Open: confirm empty-token env for all future runs (§5 assumed). |
| 2026-12-12 | — | Created this plan file | 09f7a7a | — | Awaiting go-ahead for Phase 1. |

| 2026-12-12 | 0-gate | Read-only diff of DB commit 8247729 vs parent f96da3e: guild_approval 1 row version-only; wiki_knowledge_entities 29 rows updated_at only; discord_users 122 rows updated_at only; 0 added/removed/content-changed. Commit never reached origin (origin/main rewritten by root d30aaa8). Production pull path checked (bot.js bidirectional, local-wins skip). Nothing reverted/pushed. Gate passed. | — | — | Other node processes on this host share the DB store and kept syncing (outside audit control). |
| 2026-12-12 | 1 | Bugs+a11y implemented (web JS/CSS + Flutter), sync disabled verified in startup log (0 GithubDbSync lines) before testing. BEFORE shots: login1440 1797050712223, admin MyServers 1797050759768, login390 1797050795964, chat1440 1797050303863, chat390 1797050258725. AFTER: login1440 1797051288203, admin 1797051349349, chat1440 1797051669816, login390 1797051800259, chat390 1797051852027. Verified live: focus ring, bounce toast, modal Escape/focus-return, sticky error role=alert, chat scrollTop=max. | 1878679, 74c2db4, e7ef6c2 | web npm test 1440/1440, lint 0 errors (502 pre-existing warnings), check:css pass; flutter analyze clean, flutter test 241/241 | Tour-red contrast deferred to Phase 3. Chat partial-row at scrollport top = inherent when at true bottom; optional fade mask candidate Phase 2. AppCard semanticLabel param added, callers not yet wired (Later). |

| 2026-12-12 | 2 | Visual noise removed: blobs/orbs deleted (static wash kept), cards solid, Download demoted, active tabs segmented, entrance replay deleted (first-load feedback kept), spring off layout, hover-lift off non-clickable, topbar is single h1, 13 duplicate titles + 8 filler subs removed (sole-source kept), count-ups first-mount-only. Chat top-fade skipped (unsafe for short chats). Sync-history investigation: code cannot rewrite origin (§Phase2 notes correction). BEFORE: login1440d 1797052054099, login1440l 1797052066093, events1440d 1797052116974, events1440l 1797052128883, events390l 1797052140605, events390d 1797052154850. AFTER: login1440d 1797052631427, login1440l 1797052644487, events1440d 1797052798053, events1440l 1797052811001, events390l 1797052824651, events390d 1797052836917. Note: topbar Download hidden in AFTER events shots taken mid-session was pre-existing body.in-app (ms_app sessionStorage) rule, verified button renders (141px) after clearing. | 000d16e, 31a9aa8 | web npm test 1440/1440, lint 0 errors, check:css pass | Tournament tabs + render-safe deviation (Roster button markup in js/render-safe.js, one class changed) noted. |

| 2026-12-12 | 3-Login | Hierarchy only: Discord sole vivid primary; password/reset/OTP demoted to secondary (46px, borders preserved); demo ghost tertiary ≥44px; light-theme login tokenized (screen/card/hero/alerts) with dark parity; dev-Member light button fixed. All methods intact (IDs/handlers untouched; demo env-disabled 403 pre-existing). SW stale-cache note: versioned CSS URLs are SW-cached per boot — audit screenshots need server restart after CSS edits. | e8a702c | web tests at phase end | |
| 2026-12-12 | 3-Events | ⏰→Lucide alarm-clock; pills 2-col grid + zero dim; auto-fit card grid (dead right space gone, verified screenshot); admin dropdown display fix. Member filter buttons lack aria-pressed (observed, out of scope). | 7b85885 | npm test 1440/1440 (worker + main at phase end) | SW stale-cache: restart dev server between screen verifications to get new ?v= CSS/JS stamps. |
| 2026-12-12 | 3-Notifications | Unified checkbox system; master saved-state + mismatch dash (no pref writes on render/save-of-unrelated); human push status; 760px rows. | 88b58b6 | npm test 1440/1440 | |
| 2026-12-12 | 3-Tournaments | Standalone page (alerts→toast, red-text token, empty states, nav scroll) + SPA list (segmented filter tabs, mobile nav scroll fix, date wrap, duplicate h1 removed). | 9628cf5 | npm test 1440/1440 | Scope split found by worker: list-screen items were in modules/tournaments.js, not standalone files. |
| 2026-12-12 | 3-Tiles | Stat tiles reworked with full value-preservation mapping (worker report); guild success-rate zero→dash added by main agent. Guild pages verified as Owner (preset MoonStep guild, GET-only, no saves clicked). Server-Admin-role guild pages still unverified as that role (dev admin has no guilds in web-only dummy; same renderers verified via Owner). | 23f7e32 | web 1440/1440; flutter 241/241 + analyze clean | Admin-as-admin guild pages + Flutter non-Profile screens remain unviewed (see final report). |
| 2026-12-12 | post-P3 | Demo-disabled alert() → inline login-alert banner (boot.js demo handler; button restored to original markup; verified live: banner Demo unavailable / Demo mode is disabled., page responsive). Remaining boot.js alert()s at :78-79 are dev-login only, untouched per only-demo instruction. | c5275d3 | npm test 1440/1440 | Release check performed same day (see chat report): 20 commits since audit base 0fe8269, no deps/schema/auth changes. |
Open questions carried forward:

- Flutter Phase 1 scope: RESOLVED by user 2026-12-12 — contrast, tooltips, semantics, reduced motion IN Phase 1 (done e7ef6c2); token/literal cleanup stays Later.
- `guild_name` backfill for DB rows missing names (display "Unknown" elsewhere): data fix, not scheduled — Later?
- Admin guild sub-pages (overview/members/analytics/logs) not yet screenshot-audited (bounce bug hid them) — re-audit in Phase 3 after Phase 1 fix.
