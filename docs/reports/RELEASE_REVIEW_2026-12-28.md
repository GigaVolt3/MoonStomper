# Release review, 28 December 2026

The changes are part of v1.0.84. "Before" always means v1.0.83.

The review covered the bot, the website and its API, the databases and their GitHub backup, the Android and Windows app, the Cloudflare download worker, the release scripts and the documentation. Each reported defect was checked in the code before it was fixed. Reports that turned out to be wrong are listed at the end.

## Critical: broken in the released version

| Problem | Effect | Fix |
|---|---|---|
| Saving a server approval wrote 4 values into 6 columns (`src/database/db.js`), since v1.0.82 | A new server joining, `/register`, and the owner's approve, block and module buttons all failed | Corrected. A new test compiles every fixed SQL statement in the code, so this kind of mistake now fails the build |
| The tournament page sent its saves without a content type (`js/tournament.js`) | 3v3 roles, check-ins, teams, disqualify and reinstate said "saved" and saved nothing | Header added. The server now also refuses a save without a player list. Confirmed in a browser before and after |
| Private uploads could be read without a token (`cloudflare-worker/worker.js`) | The worker that was online did not check at all, and the newer code could be passed by adding `__private` to the address | The stored file name decides, not the address. **Needs a worker deployment** |
| The app sent event times without a time zone (`event_editor_dialog.dart`) | An event set to 18:00 in India was stored as 18:00 UTC and shown at 23:30. Every later edit moved it again | Times are sent in UTC. **Needs an app release** |

## High priority

**Sign-in and permissions**
- A signed-out session still worked in four places: it could link a new device (and so get a new 7-day session), use the AI chat, open the owner's live log and join the voice bridge.
- Saving an event template with another server's id overwrote that server's template.
- Any signed-in person could leave files in the public upload folder through the emoji upload.
- The owner's voice session lost its role, and a sign-out did not end open calls.
- Any member could move the bot out of a call that others were using.
- Removing a tournament judge said it worked and removed nobody, on the website and in the app. The server now also understands the released app versions.

**Data**
- Columns added to an old migration never reached databases that had already run it. Wiki edit requests failed on such databases. Missing columns are now added at every start.
- Two wiki edits at the same moment both "succeeded" and one was lost. The second person now gets a message. Restoring an old version is one step.
- Cancelling, reopening or restarting a match at the same moment as another result could overwrite the next round.
- At every start the server deleted upload files its database did not know, without checking their age. A wrong or empty database would have removed all of them. Only files older than a day are removed now.
- The server's last backup started while requests could still be writing. It now waits for them (3 seconds at most).

**Rewards**
- Servers with a deadline before Monday could not upload between the deadline and Monday. Time zones ahead of UTC had the same gap for some hours.
- Every active schedule was written and uploaded to GitHub every minute, even when nothing had changed.

**Bot**
- The player list in Discord stopped updating at about 80 players, because it passed Discord's size limit. It now continues in a second message.
- Entering a game name during sign-up could pass Discord's 3-second limit.
- `/giveaway create` and `/tournament create` left an open event on the website when the bot could not post.

**App**
- A slow server signed people out. Only a real refusal does so now.
- Alerts and voice signals stopped for good after a short server problem.
- Private messages showed "Live" before they were connected and retried every second without end.
- Changing accounts kept the previous person's block list, alert settings and saved data.
- Windows updates without a checksum were run unchecked. They are refused now.
- A queued rewards screenshot could be sent twice. Leaders could not reach more than 8 screenshots that needed a check. Leaving the page before confirming lost the result.
- Approve, reject and "given" buttons could be tapped twice and then showed an error for something that had worked.
- Unlinking a game account said "unlinked" when the server had not removed it.
- New guides said "published" when the server had saved them as a draft. Deleted guides stayed in the list.
- The code list stopped at 1,000 codes. There are 916 now.

## Website fixes

- Profile always said "UID needs fixing", also for correct ids.
- "Oldest", "Smallest" and "Name A-Z" in Storage did not sort.
- Some links reloaded the whole page.
- A new version reloaded the page by itself and discarded what was being typed. It now shows a message with a Reload button.
- A failed message is put back into the box, with its files.
- Fast switching between chats or guides could show the wrong one.
- AI recommendation cards opened the wiki's first page instead of the guide.
- Authors did not see Delete on their own wiki comments.
- Imported wiki pages were lost when the first save failed.
- Tournament, build and owner pages said "nothing here" or loaded forever when the server did not answer. They now offer Retry.
- Saved guides and the Home page are removed when another account uses the same device.
- Undo and save keys were taken over on every page after the wiki editor had been open once.
- Labels, keyboard focus after dialogs, and the sort box on phones.

## Speed and size

Measured on the same computer, signed in, opening Home:

| | Before | After |
|---|---|---|
| Script files loaded | 110 | 28 |
| Script size, unpacked | 1,832 KB | 766 KB |
| Data transferred on a repeat visit | every file checked again | 34 KB in total |

- Files now carry the deployed commit as their version, so the daily restart no longer makes every browser download everything again.
- Changing pages no longer freezes the screen until the data has arrived.
- Large camera photos skip one extra image check that needed about 280 MB.
- The weekly overview reads each week's reports once instead of twice.

## Cleanup

- Removed about 35 unused functions, 93 unused imports and 7 leftover files.
- Building the old web-based apps no longer publishes them.
- Release checks now compare the checksums inside the update files with the real files.
- `render.yaml` and `.env.example` list all settings the code needs. The README has steps for a first start.
- Line endings are the same on every computer. Three tests that failed on Windows or on Mondays are fixed, and so is the one that failed the last CI run at random.

## Tests

| Check | Before | Now |
|---|---|---|
| Server, bot and website tests | 2,427 of 2,430 passed on this computer | 2,465 of 2,465 passed |
| App tests | 587 passed | 604 passed |
| Download worker tests | 27 passed | 29 passed |
| Lint, version, colour and release note checks | passed | passed |
| Known vulnerable packages | 0 | 0 |
| Windows app, release build | not run | built |
| Android app, release build | not run | built, signed with the same key as the published app |

- 16 of the new tests were also run against the old code, where they fail as expected.
- The website ran on a copy of the database, without any keys: about 50 pages at computer and phone width, plus tournament saves, storage sorting, fast page changes and links.
- The real start file (`src/index.js`) was started and stopped twice on an empty database. It answers after 1.4 seconds, uses 147 MB and closes cleanly.
- The checks ran on Node 26. The server uses Node 22.12, which CI will test when the branch is pushed.
- Three independent reviews looked for mistakes in these changes. They found ten, and all of them are fixed.

## Release steps

1. Deploy the Cloudflare worker (`cloudflare-worker/`). The private file fix only works after that.
2. Release a new app version. Until people update, events they create or edit in the app get the wrong hour.
3. Merge and let Render deploy. Then approve a test server once and check that the approval stays.
4. Servers that joined or were approved since 22 December may be missing or have an old status. Look through the list once.
5. Check that `ENCRYPTION_SECRET` is set on Render. It is now listed in `render.yaml`. If `scripts/syncRenderServices.mjs` is used, make sure the local value is the same one: stored keys cannot be read with another value.

## Known limits

- Events that were already created in the app may have the wrong hour. The server cannot tell which ones, so organizers have to check them.
- The new app builds were not opened on a phone or installed on Windows.
- The Android app is signed with a key named "Android Debug", like every published version. It has to stay that way for updates to install, but Google Play would not accept it.
- The bot was not connected to Discord during these tests, and voice with two real people was not tried.
- If uploads to GitHub fail and a table then shrinks twice in a row, the protection against accidental shrinking compares with the wrong size. This needs three rare events together. The backup code was left alone on purpose.
- The app's screens for gear advice, guide administration and the bracket drawing were only partly reviewed.
- Moving away from a page that is still loading waits for its answer (10 seconds at most).
- `cbm-web/server.cjs` and `to do.txt` are not used by the project. They stay on the computer but are no longer in git.
- The test event "Cascade Delete Test Event" and the page "Editor Test Page - DO NOT KEEP" are in the local database copy. If they are also on the live site, delete them there.

## Reports that were wrong

- "The AI stops after the first failed model": the code does continue with the next one.
- "The demo button on the sign-in page does nothing": it is hidden unless the demo is on.
