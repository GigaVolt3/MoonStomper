# Release Notes Policy

MoonStomper keeps two separate kinds of release writing:

| Audience | Where | Style |
| --- | --- | --- |
| Maintainers | Git commits, pull requests, push notes | Technical and specific |
| Users | `CHANGELOG.md`, GitHub Releases, in-app update screens, website update panel | Plain language, benefit-first |

Push notes stay technical. User-facing release notes never expose implementation details.

## Source of truth

[CHANGELOG.md](../CHANGELOG.md) is the only place release notes are written by hand.

- `scripts/publish-release.mjs` reads the matching `## [version] - date` section and puts it at the top of the GitHub release body.
- GitHub release bodies are what the backend and Cloudflare Worker serve to the desktop and Android update screens.
- `/api/updates/manifest` also parses `CHANGELOG.md` directly for the release history shown in Settings.
- The website update panel uses the same manifest history.

Because all three surfaces read the same source, a single edit keeps versions and wording synchronized.

## Writing rules

Use only these categories, in this order when present:

- `### ✨ New Features` - new things a user can do.
- `### 🚀 Improvements` - existing behavior that works better.
- `### 🐛 Bug Fixes` - problems users may have hit, now fixed.
- `### 🎨 UI & Experience` - visual or navigation changes.
- `### ⚡ Performance` - faster loading, smoother operation, lower resource use.

For each release:

- Write one sentence per bullet, in plain language.
- Describe the user-visible effect, not the implementation.
- Merge duplicate or closely related entries.
- Keep the most important 3-8 changes; omit internal work with no visible effect.
- Preserve the version and date exactly.
- Keep releases newest-first.

Do not include:

- File names, function names, class names, routes, endpoints, SQL, schema changes.
- Framework, library, dependency, or build-tool names.
- Refactors, test counts, CI configuration, verification commands, commits, or PR numbers.
- SHA-256 checksums, package internals, architecture diagrams, or developer workflows.

Asset checksums still live in a collapsed **Download details** block in GitHub release bodies so update verification keeps working. They are not part of the release notes themselves.

## Workflow

1. Add the new section to `CHANGELOG.md` before tagging.
2. Run the checker:

   ```bash
   npm run check:notes
   ```

3. Publish with the normal release script. It builds the user-facing body and a collapsed download-details block:

   ```bash
   npm run release
   ```

4. To rewrite already published GitHub release bodies from the changelog:

   ```bash
   npm run release:notes            # preview
   npm run release:notes:publish    # write to GitHub
   ```

   The sync is idempotent, preserves the existing asset/checksum block, and never changes assets, tags, dates, or release order.

## Verification

`npm run check:notes` fails when a release:

- uses a category outside the five approved headings,
- is missing a version or `YYYY-MM-DD` date,
- is out of newest-first order,
- has a bullet that does not end with a period,
- exceeds 12 entries,
- contains developer-only wording such as API, SQLite, WebSocket, refactor, endpoint, SHA-256, file paths, or URLs.

The same checks run as part of `npm run verify` and in `src/dashboard/routes/release-notes.test.js`.

## Historical notes

Releases before this policy are rewritten in place. Versions, dates, ordering, and release contents are unchanged; only the wording and category headings are normalized. Git history and push notes remain technical on purpose.
