# MoonStomper Dashboard — Full Frontend Audit

**Audited:** 22 Jul 2026  
**Scope:** `src/dashboard/public/` (HTML, CSS, JS) and `src/dashboard/server.js` (frontend-serving aspects)  
**Total frontend surface:** 91 JS files, 1 CSS file (277 KB, ~8,600+ lines), 2 HTML files  
**Stack:** Vanilla JS (ES modules), Express-served static SPA, no framework

---

## Executive Summary

The dashboard has ambitious scope and a functional codebase, but it suffers from **severe architectural debt** across all dimensions. The most critical problems are a **277 KB monolithic CSS file with 100+ `!important` declarations**, **pervasive inline styles in JS template literals**, **no design system enforcement**, **no light mode**, and **no accessibility foundation**. The wiki subsystem alone accounts for ~50+ files with overlapping responsibilities. The UI is functional but falls far short of a polished SaaS experience.

---

# CRITICAL ISSUES (Must Fix)

## C1. Monolithic 277 KB CSS File — `style.css`

**Severity:** Performance, Maintainability  
**Files:** `src/dashboard/public/style.css` (~8,600+ lines, 277 KB)  
**Impact:** Every page load blocks on parsing/executing this entire stylesheet, even for views the user never visits (e.g., wiki blocks on non-wiki pages).  

**Problems:**
- Single file contains all styles for dashboard, wiki, editor, blocks, RPG, combat, shop, inventory, modals, toasts, etc.
- 100+ `!important` declarations indicate specificity wars and a broken cascade
- Heavy use of `will-change: transform` on 20+ selectors (`.wiki-content-area`, `.modal-overlay`, `.sidebar`, etc.) — this burns GPU memory for all elements, not just during animations
- Duplicate vendor prefixes (e.g., `-webkit-backdrop-filter`, `-webkit-overflow-scrolling`) should be via Autoprefixer
- ~30+ hardcoded color values like `rgba(255,255,255,0.03)` outside CSS variables
- No CSS module scoping — global namespace pollution with `.hidden`, `.card`, `.modal`, etc.

**Fix:** Split into logical files (design-tokens.css, layout.css, components.css, wiki.css, rpg.css, responsive.css). Remove `!important` by fixing specificity. Use a build step (PostCSS + Autoprefixer). Limit `will-change` to elements actively being animated.

---

## C2. Pervasive Inline Styles in JS Template Literals

**Severity:** Maintainability, Performance  
**Files:** `userProfile.js`, `userGame.js`, `userChat.js`, `userKeys.js`, `userMemory.js`, `guildManagement.js`, `ownerManagement.js` (all modules)  
**Impact:** Inline styles in JS strings create specificity conflicts with CSS, prevent caching, bloat bundle size, and make every visual tweak a code change.

**Examples (hundreds found):**
```js
// userProfile.js:290
style="max-width:230px"
// userGame.js:70
style="padding:1rem;font-size:1.1rem"
// userChat.js:43
style="display:flex;align-items:center;justify-content:center;width:48px;height:48px;background:var(--bg-surface);border-radius:50%;border:2px solid var(--border-light);box-shadow:var(--shadow-md);"
```

**Estimated impact:** ~40% of all visual styling is in JS strings rather than CSS classes.

**Fix:** Create reusable CSS class names for common patterns (`.flex-center`, `.gap-2`, `.w-full`, `.max-w-sm`, `.text-center`, `.p-2`, `.px-3`, etc.). Replace all `style="..."` with class composition.

---

## C3. No Light Mode / Theme Toggle

**Severity:** UX, Accessibility  
**Files:** `style.css` (all `--bg-*` variables hardcoded to dark), `theme.js` (exists in wiki but unused for dashboard)  
**Impact:** Users with visual sensitivities or in bright environments have no alternative. A SaaS dashboard in 2026 without light mode is a hard blocker for professional adoption.

**Fix:** Define a `[data-theme="light"]` override for all `--bg-*` / `--text-*` / `--border-*` variables. Add a persistent toggle in the sidebar footer or topbar. Use `prefers-color-scheme` as the default.

---

## C4. No Accessibility Foundation

**Severity:** Accessibility, Legal risk  
**Files:** All frontend files  
**Impact:** 
- **No ARIA landmarks** (no `<nav aria-label="...">`, no `<main>`, no `<aside>`)
- **No focus indicators** on most interactive elements (`.nav-item` has `outline: none` without fallback)
- **`confirm()` and `prompt()` dialogs** in `guildEvents.js:82`, `userKeys.js:170,184`, `userProfile.js:543` — blocking, non-skippable, inaccessible to screen readers
- **No skip-to-content link**
- **Color contrast** — `--text-secondary: #94a3b8` on `--bg-base: #05050a` is ~5.7:1 (borderline for WCAG AA at 14px); `--text-muted: #64748b` is ~4.2:1 (fails AA for body text)
- **No `role` attributes** on custom interactive elements (toggle switches, tab buttons, modals)
- **Keyboard navigation** — modals don't trap focus; sidebar navigation doesn't support arrow keys
- **No screen reader announcements** for toast notifications (`role="status"` / `aria-live="polite"` missing)

**Fix:** Add `aria-*` attributes. Replace `confirm()`/`prompt()` with modal-based confirmations. Add skip-to-content. Fix color contrast. Add focus trapping in modals. Add `role` attributes to all custom widgets.

---

## C5. Inline `onclick` Handlers in Template Literals

**Severity:** Maintainability, Security  
**Files:** `userGame.js` (extensively), `userKeys.js`, `guildManagement.js`, `ownerManagement.js`  
**Impact:** HTML string templates use `onclick="triggerExplore('Qinghe')"` which pollutes the global `window` namespace. Cannot be tree-shaken, creates global scope pollution, and is a XSS vector if any interpolated value is not escaped.

**Example (userGame.js:261):**
```js
onclick="triggerExplore('Qinghe')"
```

Combined with:
```js
// userGame.js:985
window.triggerExplore = async (region) => { ... }
```

**Fix:** Use event delegation or `addEventListener` in JS instead of `onclick` attributes. Remove all `window.*` global function assignments.

---

# HIGH-PRIORITY IMPROVEMENTS

## H1. Fragmented and Inconsistent Design System

**Severity:** Maintainability, UX  
**Files:** `style.css`  
**Problems:**
- 4+ parallel naming conventions: `.wuxia-*`, `.rpg-*`, `.dojo-*`, `.wiki-*`, plus generic `.card`, `.btn`, `.modal`
- `.wuxia-btn` re-declares button styles that already exist in `.btn`
- `.wuxia-form-group` is near-duplicate of `.form-group`
- `.wuxia-tab-btn` vs `.rpg-wood-tab-btn` — identical visual intent, different class names
- `.inventory-item-card` and `.shop-item-card` and `.guild-card` all share 80% identical styles
- `.combat-fighter-card` vs `.fighter-card` — same component, different naming

**Impact:** Every new feature requires copying and pasting CSS rather than composing from tokens. The CSS grows linearly with features rather than logarithmically.

**Fix:** Define a single set of primitive classes (`.btn`, `.btn--primary`, `.btn--sm`, `.card`, `.card--interactive`, `.badge`, `.badge--success`, etc.) using BEM or CUBE CSS. Convert all wuxia/rpg/dojo namespaces into semantic overrides.

---

## H2. Monolithic Module Files With Duplicate Patterns

**Severity:** Maintainability  
**Files:**
- `userGame.js` — 1,126 lines, 9 tabs (campaign, exploration, dojo, inventory, shop, skills, crafting, sect, leaderboard), each with its own render function and inline event handlers
- `guildManagement.js` — 443 lines, 6 sub-views  
- `ownerManagement.js` — 817 lines, 10 sub-views  
- `userProfile.js` — 604 lines, 2 distinct views + 3 modal states

**Problems:**
- Shop rendering in `userGame.js` (lines 431–482) is manually handwritten HTML for 3 items. Adding a new item requires duplicating ~15 lines of template.
- Inventory rendering (lines 384–428) duplicates shop item patterns.
- Same card/list layout pattern appears in guildManagement, ownerManagement, userActivity with slight variations.

**Fix:** Extract reusable rendering primitives — `renderCard()`, `renderGrid()`, `renderTable()`, `renderShopItem()`, `renderInventoryItem()` — that accept data objects and return DOM nodes. Split `userGame.js` into one file per tab.

---

## H3. Sidebar UI Auto-Hide Logic Is Over-Engineered and Bug-Prone

**Severity:** UX, Performance  
**File:** `app.js:71-147`  
**Problems:**
- 75 lines of scroll-based auto-hide logic with `WeakMap` scroll tracking, `touchstart`/`touchend`/`mouseenter`/`mouseleave` listeners, timers, resize checks
- `hideIdleUI()` triggers on ANY scroll event (captured globally) — on large pages this re-flows the sidebar every scroll frame
- Startup immediately starts `startUiHideTimer()` (line 147) — sidebar collapses after 5s of inactivity even if user is reading
- Mobile auto-hide transforms the nav bar causing layout shift
- `window.addEventListener('scroll', ..., { capture: true })` captures all scroll events including nested scroll containers

**Impact:** Sidebar collapses unexpectedly while user is reading, forcing an extra click. Scroll performance degraded by 20+ event listeners.

**Fix:** Remove auto-hide entirely. Let users collapse the sidebar explicitly via the toggle button (which already works perfectly). If auto-hide is desired, make it opt-in via a preferences toggle, and use `IntersectionObserver` + `requestAnimationFrame` instead of raw scroll events.

---

## H4. No Client-Side Caching Strategy

**Severity:** Performance, UX  
**Files:** `core.js:144-187` (`api()` function), all modules  
**Problems:**
- Every navigation triggers new `fetch()` calls with no caching
- `api()` has no deduplication — if two modules load simultaneously and call the same endpoint (e.g., `/api/user/profile`), both requests fire
- No stale-while-revalidate pattern — navigating back to a page shows a loading spinner before cached data
- Hard Reload button (index.html:99) clears ALL caches aggressively instead of using version-based cache invalidation

**Fix:** Add an in-memory request cache (Map with TTL). Implement deduplication (cache in-flight promises). Add `Cache-Control` headers on the server for static assets. Remove the nuclear "clear all caches" button — use version-based cache busting.

---

## H5. Dynamic Import Inconsistency

**Files:** `app.js:298-327`  
**Problems:**
- Most page modules use `import('./modules/userGame.js').then(m => m.renderUserGame())` (proper lazy loading)
- But `renderWiki` and `renderWikiAdmin` are imported statically at the top of app.js (line 3) — they're always loaded even if the user never visits the wiki
- The wiki subsystem is ~50+ files — all loaded eagerly on app init

**Impact:** Every non-wiki user downloads the entire wiki codebase on first page load.

**Fix:** Make `renderWiki` and `renderWikiAdmin` dynamic imports too. Lazy-load wiki editor files only when entering edit mode.

---

## H6. Toast System Uses Emoji Instead of SVG Icons

**File:** `core.js:136-142`  
**Problems:**
- `const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };` — emoji render differently across OS/browser, are not accessible, and look unprofessional
- Toast container fixed at `bottom: 2rem; right: 2rem` — overlaps with other UI elements
- No dismiss button — user must wait 4s for toast to disappear
- No action support (e.g., "Undo" button in toast like Linear/GitHub)

**Fix:** Replace emoji with Lucide icon variants. Add dismiss button. Support actions in toasts. Use `role="status"` and `aria-live="polite"`.

---

## H7. Monolithic Modal System in `core.js`

**File:** `core.js:92-134`  
**Problems:**
- `showModal()` creates DOM elements with inline styles (line 101) instead of using CSS classes
- References undefined `--font-cinzel` CSS variable (line 104)
- Modal backdrop has class `modal-overlay` but CSS defines `.modal-backdrop` — the overlay gets no styling from CSS
- No focus trapping, no Escape key handling, no `aria-modal="true"`, no `role="dialog"`
- `closeModal()` is a no-op if called twice (already removed from DOM)

**Fix:** Use the existing `.modal-backdrop`/`.modal` CSS classes. Implement focus trapping. Add keyboard handler for Escape. Add proper ARIA attributes.

---

# MEDIUM-PRIORITY IMPROVEMENTS

## M1. WebSocket Reconnection Storm

**File:** `app.js:344-363`  
**Problem:** On disconnect, `setTimeout(connectWS, 5000)` retries every 5s indefinitely with exponential duplicates. If `connectWS` fails, `onclose` triggers another `connectWS` — creating cascading reconnection attempts.

**Fix:** Add a connection state guard, exponential backoff (1s → 2s → 4s → 8s → max 30s), and a maximum retry count.

---

## M2. Version Poller Never Pauses

**File:** `app.js:482-506`  
**Problem:** `setInterval(checkVersion, 60_000)` runs every 60s even when the tab is backgrounded. Over 24h, that's 1,440 unnecessary HTTP requests.

**Fix:** Use `requestIdleCallback` or `Page Visibility API` to pause polling when the tab is hidden. Or use WebSocket push for version updates instead of polling.

---

## M3. Overuse of `lucide.createIcons()`

**Files:** All modules  
**Problem:** Every render function calls `lucide.createIcons()` to re-initialize icons. This walks the entire DOM subtree looking for `[data-lucide]` attributes. When called after inserting new content, it re-scans the whole document.

**Fix:** Create a helper `renderIcons(element)` that scopes icon creation to the new content container. Or batch icon creation after all rendering is complete using `MutationObserver`.

---

## M4. No Loading Skeleton Components

**Files:** All modules  
**Problems:**
- `setLoading()` shows a generic spinner + "Loading..." text — no skeleton layout
- Loading states for grids, tables, and cards all use the same spinner
- No content-aware loading (e.g., showing card outlines while data loads)

**Fix:** Create skeleton variants: `SkeletonCard()`, `SkeletonTable()`, `SkeletonGrid(n)` that match the layout of the expected content.

---

## M5. `confirm()` / `prompt()` Used Instead of Modals

**Files:** `userProfile.js:543`, `userKeys.js:170,184`, `guildEvents.js:82,95`, `userChat.js:80`  
**Problem:** Browser-native `confirm()` and `prompt()` are blocking, unstyled, inaccessible, and cannot be customized.

**Fix:** Replace all with the modal system. Add a `showConfirm(title, message, onConfirm)` helper to `core.js`.

---

## M6. No Empty State or Error Boundary System

**Files:** All modules  
**Problem:** Every module manually checks for empty data and renders an empty state inline. Error states are inconsistent — some show cards with error text, others show nothing. No global error boundary catches rendering errors.

**Fix:** Create reusable `EmptyState({icon, title, description, action})` and `ErrorState({message, retry})` components. Wrap page rendering in a try-catch that displays `ErrorState` on failure.

---

## M7. API Keys Page — Inconsistent Styling With Other Pages

**File:** `userKeys.js`  
**Problem:** Uses `.wuxia-form` / `.wuxia-input-text` / `.wuxia-form-group` classes mixed with `btn btn-primary` — inconsistent with the rest of the dashboard. The guide card uses `<ol>` lists with custom inline styles instead of a reusable list component.

---

## M8. Guild Events Page Has Different HTML Structure

**File:** `guildEvents.js`  
**Problem:** Uses `el('div', 'page-header')` and manual DOM construction instead of the string template pattern used everywhere else. Uses `<h2>`, `<h3>` tags directly instead of `.section-title`. Creates `dashboard-grid` class that doesn't exist in CSS.

---

## M9. Campaign Tab Uses `window` Global For Typewriter State

**Files:** `userChat.js:292-296,475-476`  
**Problem:** `window.activeTypingTimeout`, `window.skipStoryTypewriter` are global mutable state. If user navigates away and back, stale timeouts can fire.

**Fix:** Store state in module-level variables. Clear on navigation lifecycle.

---

## M10. No Font Subsetting

**File:** `index.html:11`  
**Problem:** Loads full Inter (6 weights), Outfit (6 weights), JetBrains Mono (2 weights) font families. Combined font download is ~300 KB+ uncompressed.

**Fix:** Subset fonts to Latin + weights actually used. Use `font-display: swap` (already partially done with `media="print"` trick). Consider loading only variable font versions.

---

# NICE-TO-HAVE IMPROVEMENTS



---

## N2. Duplicate Scrollbar Styling

**File:** `style.css`  
**Problem:** Custom scrollbar styles are defined in at least 3 places: lines 135-149 (global), lines 2215-2231 (wiki tables), and elsewhere for specific containers. Each re-defines the same pattern.

---

## N3. Hardcoded Breakpoints

**File:** `style.css`  
**Problem:** Breakpoints scattered as `@media (max-width: 1024px)`, `@media (max-width: 992px)`, `@media (max-width: 768px)`, `@media (max-width: 480px)` with no consistency. Some are redundant (1024px and 992px are nearly adjacent).

**Fix:** Define breakpoint variables: `--bp-md: 768px`, `--bp-lg: 1024px`, `--bp-xl: 1280px`.

---

## N4. Dev Login Buttons Use Inline Event Handlers

**File:** `index.html:49-51`  
**Problem:** `onclick="devLogin('member')"` and `onmouseover`/`onmouseout` event handlers in HTML. These also use inline `style` attributes.

**Fix:** Move to the inline `<script>` block or a separate dev-tools.js file loaded only in development.

---

## N5. No Animations / Transitions System

**File:** `style.css`  
**Problem:** Animations are defined ad-hoc (`@keyframes fadeUp`, `@keyframes modalSlide`, `@keyframes orbFloat`). No shared animation library or consistent timing. Page content fadeUp animates ALL direct children of `.page-content` on every navigation — including images, causing layout shift during the animation.

**Fix:** Define 3-4 shared animation tokens (`--anim-fast: 150ms`, `--anim-normal: 250ms`, `--anim-slow: 400ms`, `--ease-out: cubic-bezier(0.16, 1, 0.3, 1)`). Use them consistently.

---

## N6. Leaderboard Uses Inline HTML Instead of Table

**File:** `userGame.js:548-551`  
**Problem:** The leaderboard renders rows as `<div>` elements with flexbox instead of using a proper `<table>`. This breaks screen reader navigation and semantic structure.

---

## N7. Create Event Uses `prompt()` for Input

**File:** `guildEvents.js:82`  
**Problem:** `const title = prompt("Enter Event Title:");` — no validation, no character limit shown, no cancel handling. Looks unprofessional compared to a modal form.

---

## N8. No Keyboard Shortcuts

**Files:** All  
**Problem:** No keyboard shortcuts for common actions (`Ctrl+K` for search, `Ctrl+B` for sidebar toggle, `Escape` for closing modals). Modern SaaS like Linear, GitHub, and Notion all have comprehensive keyboard shortcut systems.

---

# PERFORMANCE AUDIT

| Issue | File | Severity |
|---|---|---|
| 277 KB CSS file blocks rendering | `style.css` | **Critical** |
| `will-change: transform` on 20+ selectors burns GPU memory | `style.css:20-31` | High |
| Wiki code (~50 files) loaded eagerly for all users | `app.js:3` | High |
| `lucide.createIcons()` called on every render, scans full DOM | All modules | Medium |
| No image optimization (avatars, wiki images, story images) | All | Medium |
| Version poller runs in background tabs | `app.js:505` | Low |
| Inline styles bloat JS bundles (~40% of styling in JS) | All modules | High |
| No tree-shaking possible with global `window.fn` patterns | `userGame.js` | Medium |
| No code-splitting for wiki edit view (editor, blocks) | `app.js` | Medium |
| Every navigation re-renders entire page content via `innerHTML` | All modules | Medium |
| No virtualization for long lists (inventory, leaderboard, logs) | `userGame.js`, `ownerManagement.js` | Medium |
| Campaign typewriter uses `setTimeout` chain — no `requestAnimationFrame` | `userChat.js:428-453` | Low |

---

# RESPONSIVE DESIGN ISSUES

| Issue | Size | File |
|---|---|---|
| Story grid only has 1 breakpoint (1024px) | Tablet | `style.css:1701` |
| RPG grid console collapses at 992px with single-column layout | Tablet | `style.css:1745` |
| Wiki shell 3-column layout collapses to stacked at mobile | Mobile | `style.css` (wiki-shell) |
| Login card fixed at 400px width — can be tight on mobile | Mobile (320px) | `style.css:183` |
| Sidebar auto-hide on mobile uses transform + translateY | Mobile | `app.js:101-110` |
| No ultrawide (1440px+) optimizations — content max is 1680px | Desktop | `style.css:87` |
| Mobile top nav items have no min touch target size (44px) | Mobile | `style.css` (mobile-top-nav) |

---

# CODE QUALITY

| Metric | Value |
|---|---|
| Total CSS | ~8,600+ lines, 1 file |
| Total JS (client-side) | 91 files |
| Largest JS modules | `style.css` (N/A), `userGame.js` (1,126 lines), `ownerManagement.js` (817 lines), `userProfile.js` (604 lines) |
| `!important` declarations | 100+ in CSS |
| Inline `onclick` handlers | 50+ across modules |
| Global `window.*` function assignments | 10+ in `userGame.js` alone |
| `confirm()`/`prompt()` calls (blocking) | 7+ in dashboard modules |
| Duplicate CSS naming systems | 4+ (wuxia, rpg, dojo, wiki) |
| CSS variable usage | Good foundation but inconsistently applied |

---

# DESIGN SYSTEM GAPS

The CSS variable system (`:root` in `style.css:33-99`) is a good start but:

1. **Missing:** `--font-body` (uses Inter directly), `--font-size-sm/md/lg/xl`, `--font-weight-*`, `--line-height-*`, `--opacity-*`, `--z-index-*` scale
2. **Color palette lacks:** hover/active variants for all status colors, surface elevations (1-5), overlay opacities
3. **Shadow scale is incomplete:** only `sm`, `default`, `lg`, `glow` — no `xs`, `xl`, `2xl`
4. **Spacing scale is incomplete:** only 4/8/16/24/32/48px — no 2/6/12/20/40/64px
5. **No component variant system:** every button, card, badge is essentially custom
6. **No light mode color tokens**
7. **Cinzel font from Google Fonts referenced but not imported in index.html** (`style.css:104` references `var(--font-cinzel)` but only Inter, Outfit, JetBrains Mono are imported)

---

# MODERNIZATION OPPORTUNITIES

1. **Command palette (⌘K)** — Global search for pages, servers, wiki articles. Core.js would store a registry of navigable items.
2. **Toast actions** — "Undo" button in toast notifications (e.g., after deleting a key). Requires toast callback support.
3. **Keyboard shortcut system** — `core.js` registry of shortcuts, displayed in tooltips.
4. **Persistent sidebar state** — Already done (collapse toggle), but no per-user server-side persistence.
5. **Animated page transitions** — Replace current `fadeUp` with a shared page transition using the View Transitions API (Chrome 111+).
6. **Real-time presence indicators** — Show when other admins are viewing the same guild page.
7. **Optimistic UI updates** — For toggle switches and simple actions, update UI immediately then confirm with server.
8. **User menu dropdown** — Replace the static sidebar user card with a dropdown menu (settings, profile, logout).
9. **Empty state illustrations** — Replace generic emoji/icon empty states with tasteful inline SVG illustrations.
10. **Drag-and-drop** — Not necessary for this dashboard; skip unless wiki editor requires it.

---

# PRIORITIZED IMPLEMENTATION ROADMAP

## Phase 1 — Foundation (Week 1-2, Highest ROI)

| # | Task | Impact |
|---|---|---|
| 1 | Split CSS into logical files (design-tokens, layout, components, wiki, responsive) | Performance, Maintainability |
| 2 | Replace all `!important` declarations with proper specificity | Maintainability |
| 3 | Remove excessive `will-change: transform` — limit to 3-4 active elements | Performance |
| 4 | Add light mode CSS variables + toggle | UX, Accessibility |
| 5 | Replace `confirm()`/`prompt()` with modal-based confirmations | UX, Accessibility |
| 6 | Fix core accessibility (ARIA landmarks, focus indicators, skip-to-content) | Accessibility |

## Phase 2 — Cleanup (Week 3-4)

| # | Task | Impact |
|---|---|---|
| 7 | Extract common CSS classes (`.flex-center`, `.gap-*`, `.p-*`, `.w-full`) | Maintainability |
| 8 | Replace inline `onclick` with `addEventListener` + event delegation | Maintainability, Security |
| 9 | Replace window globals with module exports | Maintainability |
| 10 | Add request deduplication + in-memory cache to `api()` | Performance |
| 11 | Lazy-load wiki code for non-wiki users | Performance, UX |
| 12 | Pause version poller when tab is backgrounded | Performance |

## Phase 3 — UX Polish (Week 5-6)

| # | Task | Impact |
|---|---|---|
| 13 | Replace emoji toasts with SVG icons + dismiss + actions | UX |
| 14 | Add skeleton loading components | UX, Performance |
| 15 | Create reusable `EmptyState` and `ErrorState` components | UX, Maintainability |
| 16 | Standardize breakpoints | Responsive, Maintainability |
| 17 | Fix `lucide.createIcons()` to scope to inserted content | Performance |
| 18 | Split `userGame.js` into one file per tab | Maintainability |

## Phase 4 — Modernization (Week 7-8)

| # | Task | Impact |
|---|---|---|
| 19 | Add keyboard shortcut system | UX |
| 20 | Add command palette (⌘K) | UX |
| 21 | Add View Transitions API for page navigation | UX |
| 22 | Optimize font loading (subset + variable fonts) | Performance |
| 23 | Add responsive touch targets (44px minimum) | Accessibility, UX |


---

# FILE-BY-FILE ACTION ITEMS SUMMARY

| File | Critical | High | Medium | Low |
|---|---|---|---|---|
| `style.css` | C1, C3, C4 | H1, H7 | M3 | N2, N3, N5 |
| `index.html` | C4 | H6 | | N4 |
| `app.js` | | H3, H5 | M1, M2 | |
| `core.js` | C4 | H6, H7 | | |
| `userGame.js` | C2, C5 | H2 | M4, M6 | N6 |
| `userProfile.js` | C2 | H2 | M5 | |
| `userChat.js` | C2 | | M4, M9 | |
| `userKeys.js` | C2 | | M5, M7 | |
| `userMemory.js` | C2 | | | |
| `userActivity.js` | C2 | | | |
| `guildManagement.js` | C2 | | M5, M8 | |
| `guildEvents.js` | | | M5, M8 | N7 |
| `ownerManagement.js` | C2 | H2 | | |
| `wiki/*` | | H5 | N1 | |
| `server.js` | | | H4 | |

---

*Audit performed on 22 Jul 2026. Estimated effort for full remediation: 6-8 weeks for a single developer.*
