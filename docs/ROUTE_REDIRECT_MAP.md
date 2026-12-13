# Web route redirect map (SH2/SH3)

Canonical map lives in `src/dashboard/public/js/route-redirects.js`, shared by
the SPA router (`app.js`) and the server (`server.js`). Old URLs redirect,
never 404. Query strings are preserved across every redirect.

## Shell destinations

| Destination | Route today | Notes |
|---|---|---|
| Home | `codes` | Public landing; HOME-W replaces with the hub |
| Events | `user-events` | `tournaments` keeps its own route, grouped under Events |
| Wiki | `wiki` | — |
| Chat | `user-chat` | Assistant today; C1–C4 expand into Servers/Messages |
| Me | `user-profile` | M1 expands into the Me hub |

Role entries (not primary destinations): **Manage** (`guild-select`, server
admins + owner) and **Admin** (`owner-overview`, owner only). On phones both
stay reachable through the Menu sheet; on the rail and sidebar they are
visible entries.

## Old URL -> new home

| Old URL | Redirects to | Kind |
|---|---|---|
| `/wiki-mobile?page=...` | `/wiki?page=...` | Server 301 |
| `/home` | `/codes` | Server 301 / SPA alias |
| `/events` | `/user-events` | Server 301 / SPA alias |
| `/chat` | `/user-chat` | Server 301 / SPA alias |
| `/me` | `/user-profile` | Server 301 / SPA alias |
| `/codes.html` | `/codes` | Server 301 (pre-existing) |
| `/tournaments` | stays; Events destination lights up | SPA route, unchanged |
| `/messages` | stays (standalone page); Chat destination | SPA special-case, unchanged |
| `/user-notifications`, `/user-memory`, `/user-activity`, `/user-keys`, `/downloads`, `/guild-rewards`, `/guild-public` | stay; Me destination lights up | SPA routes, unchanged |
| `/guild-*` (management), `/wiki-admin` | stay; Manage entry lights up | SPA routes, unchanged |
| `/owner-*` | stay; Admin entry lights up | SPA routes, unchanged |

Unmapped SPA routes log `[routes] unmapped route: <path>` and render the
existing Page-not-found state. `/api/beta/*` (including voice) is untouched.
