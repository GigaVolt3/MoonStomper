# MoonStomper app: UI design

Names, grouping, colors and type come from the redesigned web dashboard. Layout follows phone and desktop patterns, not the web page.

## Most common tasks

| Task | Before (taps from Home) | Now |
|---|---|---|
| Copy a redeem code | 1 | 1 |
| Open signup for the next event | 2 | 1 |
| Open the weekly screenshot upload | 3 | 1 |
| Open a wiki guide | 2 (opens the wrong guide first) | 1 for a new guide, 2 from the list |
| Read messages | 2 | 2 |
| Manager: reach join requests | 4 | 2 on PC, 3 on phone |

## Navigation

**Phone, bottom bar:** Home, Events, Guild, Wiki, Chat.
**Phone, top bar:** page title, search, inbox with unread count, account picture (opens Me).
**PC, left side:** the same five, then Manage and Admin when allowed, then the account row (opens Me).
**Signed out:** Home, Codes, Wiki, Sign in.

| Section | Pages |
|---|---|
| Home | what needs attention, codes, guides |
| Events | Events, Tournaments |
| Guild | Weekly rewards (opens first), My guild, Players |
| Wiki | Guides, Builds |
| Chat | Servers, Messages, Assistant |
| Me | Profile, Inbox, Invitations, Settings, Redeem codes, Get the app, Manage, Admin, Sign out |

### Who sees what

The bot owner sees every option. Everyone else sees only what they can use: options they cannot use are left out, not greyed out.

| Role | Manage | Admin |
|---|---|---|
| Signed out, member | hidden | hidden |
| Server manager | shown, own servers | hidden |
| Bot owner | shown, all servers | shown |

The route guard and the server still check access. Hiding is only for clarity.

### Rules

- Android back: close sheet, then go up one page, then Home, then leave the app.
- The top bar always names the current page. Pages under a section have one back arrow.
- Every old address and notification link keeps working.
- Section pages use one tab row under the title, 48 dp high.

- Tasks that fail to load show an error with Retry, never invented data.
- A message with a button, such as Undo, goes away by itself.
- Signing out or switching account clears everything that belongs to the last person.
- The wiki shows the list first below 960 px wide, on phones and in narrow PC windows.
- Every page must fit a 320 dp phone with text at 1.6x (`test/large_text_layout_test.dart`).

## Theme

- One set of color tokens that resolves for dark or light. No page picks "dark" colors itself.
- Dark: page #0B0E14, surface #151922, card #1E2330, action #F59E0B. Light: page #F4F6F9, card white, action #B45309.
- Contrast at least 4.5:1 for text.
- Type: 12, 14, 16, 18, 20, 24, 32. Outfit for titles, Inter for text, JetBrains Mono for codes.
- Spacing: 4, 8, 12, 16, 24, 32, 48. Radius: 8 for controls, 12 for cards.
- Controls are at least 48 dp on phones and 36 on PC with a mouse.
- One gold button per view. Red only for deleting. Purple only for item rarity.
- No glow, no gradient behind text, no moving cards.
- PC pages are at most 1100 wide for lists and 760 for forms.

## Shared widgets

| Widget | Use |
|---|---|
| `AppShellScaffold` | bars, titles, back, role options |
| `AppSectionTabs` | tab row for Events and Guild |
| `AppPage` | page padding and maximum width |
| `AppButton`, `AppCard`, `AppBadge`, `AppTextField` | unchanged names, new sizes and colors |
| `EmptyState`, `AppErrorState`, `SkeletonLoader` | one design each for empty, error and loading |
| `showAppSheet` | sheets that move above the keyboard |
| `confirmDestructive` | before anything that deletes, closes or restarts |
