# MoonStomper Changelog

User-facing release notes. Every entry describes what changed for you, not how it was built.

## [1.0.87] - 2026-12-28

### 🚀 Improvements
- Weeks are shown as dates, like "7–13 Dec", so you can see which week a score or a reward belongs to.
- The guild roster opens on this week. If nobody has uploaded yet, one button shows the last saved week.
- Rewards say what is missing: whether points are still being collected, a leader has to check screenshots, or nobody uploaded.
- Used redeem codes move to the end of the list.
- Discord: giveaways and tournaments made with a command stay open for 24 hours, or for the number of hours you choose.

### 🐛 Bug Fixes
- Rewards: old points are no longer shown as this week's, and each reward is listed only once.
- Rewards: screenshots sent after a leader added a reward count again, and a screenshot accepted late still counts.
- Tournaments no longer end by themselves while matches are being played.
- Giveaways can be drawn after the entry time is over.
- Events: free places go to the waitlist, and leaders cannot approve more people than fit.
- Daily events repeat every day, and events around midnight repeat on the right day.
- 3v3 champions are shown with all three names.

## [1.0.86] - 2026-12-28

### 🚀 Improvements
- App updates now have their own page under Me, also when you are not signed in.
- PC app: old update files are deleted by themselves. They could take up more than 1 GB.
- Settings show how much the app stores. You can set a limit and clear it with one button; anything not sent yet is kept.

### 🐛 Bug Fixes
- What you enter is saved reliably again. After a restart of the server, the latest entries could be missing, for example codes marked as used.

## [1.0.85] - 2026-12-28

### ✨ New Features
- PC app: "Auto claim" on the redeem codes page enters all your open codes in Where Winds Meet and marks them as used. Start the game first; Windows asks for permission once.
- Auto claim pauses when you switch to another window and goes on when you return to the game. The game's rules may not allow automatic input, so use it at your own risk.

## [1.0.84] - 2026-12-28

### 🚀 Improvements
- The website opens faster and uses much less data when you come back.
- When a new version is out, the website asks you to reload instead of doing it while you type.
- A message that could not be sent goes back into the box, with its files.
- Rewards: leaders can open every screenshot that needs a check, not only the first eight.

### 🐛 Bug Fixes
- Events created in the app keep the hour you picked. If you made events in the app before, check their time once.
- The app no longer signs you out when the server is slow to answer.
- Alerts, private messages and voice come back by themselves after a short interruption.
- Tournaments: 3v3 roles, check-ins and teams are saved again, and judges can be removed.
- Servers can be added and approved again.
- Rewards: you can upload right after the weekly change, whatever day your server uses.

## [1.0.83] - 2026-12-22

### ✨ New Features
- Tournaments have a Players tab that lists everyone taking part.
- Private messages: you can block and unblock people. Blocked people cannot message, call or find you.
- Guild leaders can check and accept screenshots that could not be read clearly.

### 🚀 Improvements
- The bracket map, rounds and standings appear once a tournament starts.
- The bracket map sits in its own frame, so scrolling the page no longer zooms it.
- Quiet hours now follow the time zone of your phone or PC.
- Rewards tell you when a leader still has to confirm them.

### 🐛 Bug Fixes
- Voice calls connect more reliably and recover after a short interruption.
- Messages are no longer sent twice when the connection is slow.
- Rewards that are paused can no longer be ticked by mistake.

## [1.0.82] - 2026-12-22

### ✨ New Features
- Private messages: you can block and unblock people. Blocked people cannot message, call or find you.
- Guild leaders can check and accept screenshots that could not be read clearly.

### 🚀 Improvements
- Quiet hours now follow the time zone of your phone or PC.
- Rewards tell you when a leader still has to confirm them.

### 🐛 Bug Fixes
- Voice calls connect more reliably and recover after a short interruption.
- Messages are no longer sent twice when the connection is slow.
- Rewards that are paused can no longer be ticked by mistake.

## [1.0.81] - 2026-12-22

### ✨ New Features
- Guild leaders can hand out a reward to several members at once.
- Chat: messages that fail to send can be sent again, and assistant replies can be stopped or retried.

### 🚀 Improvements
- Weekly rewards: tick everything you want in one list, then save once.
- Signing up for the next event and uploading your weekly screenshot are now one tap from Home.

### 🎨 UI & Experience
- New layout for the phone and PC apps with five clear sections: Home, Events, Guild, Wiki and Chat. Search, your inbox and your account are at the top.
- The light theme now covers the whole app, and pages fit small phones and large text.

### 🐛 Bug Fixes
- Switching accounts now clears the previous account's servers, private chats and alerts from the app.
- The Back button closes an open chat, guide or window first, the wiki opens on the guide list on phones, and unsent chat text is kept.

## [1.0.80] - 2026-12-20

### 🐛 Bug Fixes
- Discord tournament announcements: removed the organizer-only buttons (Generate Matches, Assign Judge, Declare Match Winner and Set Podium) from the public embed. Only Register Tournament, Leave Tournament and Match History / Bracket remain; organizer actions stay in the dashboard and app.

## [1.0.79] - 2026-12-20

### ✨ New Features
- Events & tournaments: "Edit event" is now available on every event in Manage > Events in the app, and in a tournament's Organizer tools. It loads the current title, description, dates, end time, roles, channel and tournament settings so you can change them instead of recreating the event.
- Discord announcements: each event menu now has "Announce in Discord" / "Announce again in Discord" to post a fresh embed with signup buttons to the event's channel. The app also has an Announce in Discord button in event management.

### 🐛 Bug Fixes
- Website event editor: editing an event now opens on its current details (Basics) instead of the empty event-type step, so the existing information is visible immediately.

## [1.0.78] - 2026-12-20

### ⚡ Performance
- Where Winds Meet: "Test upgrades" is much faster on phones - the hidden calculator page no longer renders at an oversized phone-scaled resolution, sharply cutting memory and CPU use.

## [1.0.77] - 2026-12-20

### ⚡ Performance
- Where Winds Meet: "Test upgrades" is much faster - each calculator page is reused between checks, waiting polls run quicker, and faster Speed settings no longer use more parallel checks than the device has CPU cores.

### 🐛 Bug Fixes
- Where Winds Meet: parallel upgrade testing now keeps each calculator's saved build data separate, so every tested change gets a clean result and combined upgrades pick the real best option.

## [1.0.76] - 2026-12-20

### ⚡ Performance
- Where Winds Meet: "Test upgrades" now checks several upgrades at the same time, so results arrive faster. A new Speed option next to the button lets you choose Normal, Fast or Max - faster modes run more checks at once and use more CPU and memory. Your choice is saved.

### 🐛 Bug Fixes
- Events: registration role choices now match on the website and the app, with Tank, Healer and DPS available for every event and the Substitute option removed.
- Tournament bracket: random 3v3 teams no longer show a Team name column.

## [1.0.75] - 2026-12-20

### ✨ New Features
- Tournaments: registration is now one click away from the Home tournament card, the tournaments list and the bracket page, on both the website and the app.
- 3v3 tournaments: signups now mark you as a healer automatically when you pick the Healer role, and the app lets you set your team name and healer status during signup.

### 🐛 Bug Fixes
- Tournaments: events taking registrations now show "Registration Open" instead of "Live".
- 3v3 role panel: removed the confusing Role Status column; the Healer checkbox is the single role control, with Disqualify/Reinstate actions kept separately.
- Tournament bracket page: Organizer tools now uses the proper dark overlay and button styling.

## [1.0.74] - 2026-12-20

### 🐛 Bug Fixes
- Where Winds Meet: "Test upgrades" now tries every useful legal replacement for Affinity, Precision and capped stats - including Max Physical Attack, Power, Momentum, Agility, Critical Rate and the active path's attribute attack - and lets the calculator pick the real winner instead of guessing Momentum only.
- Where Winds Meet: tested upgrades with the exact same DPS are grouped into one result instead of appearing as repeated #1/#2/#3 entries. Equivalent pieces show as "Same result".

## [1.0.73] - 2026-12-20

### ✨ New Features
- Profile picture: choose Discord picture or linked Where Winds Meet in-game picture in Edit profile (app and website). Automatic default uses your Discord picture when available, otherwise your linked in-game picture.

## [1.0.72] - 2026-12-20

### ✨ New Features
- Where Winds Meet: when Precision, Critical Rate or Affinity is at or over its cap, upgrade testing now also tests replacing those stats with legal alternatives like Momentum, Power, Agility, Critical Rate or Max Physical Attack. Only changes that raise real DPS in the calculator are shown.

## [1.0.71] - 2026-12-20

### 🐛 Bug Fixes
- Where Winds Meet: "Test upgrades" now shows only changes that actually increased DPS in the calculator. Lower or same-DPS changes are hidden.
- Where Winds Meet: removed untested stat recommendations from the suggestions panel and gear cards. Real calculator testing is now the only source of upgrade suggestions.

## [1.0.70] - 2026-12-20

### ✨ New Features
- Where Winds Meet: upgrade testing now looks beyond low rolls. It also tests swapping Affinity or Precision into Momentum-style conversion stats and tries a sideways stat change on every piece, using only legal gear pools. It tests up to 16 single changes before testing combined upgrades.

## [1.0.69] - 2026-12-20

### 🐛 Bug Fixes
- Where Winds Meet: upgrade suggestions now sit below the gear cards, with tight spacing and no giant gaps.
- Where Winds Meet: gear suggestion wording is simpler - Keep as is, Change stat, Roll higher, Not counted - and a slot is no longer listed as both "keep" and "roll higher" at the same time.

## [1.0.68] - 2026-12-20

### 🐛 Bug Fixes
- Where Winds Meet: gear suggestions now only offer legal swaps for each gear slot. Base affixes stay inside their base pool, and additional affixes follow the slot pool (Boss DMG and PvP only on Greaves and Bracer, All Martial Arts only on Disc and Pendant, All Mystic only on Helmet and Chestpiece).
- Where Winds Meet: Ring and Bow stats now show as not counted instead of suggesting invalid swaps.
- Where Winds Meet: gear cards label fixed base stats and mark the base affix so suggestions are clear.
- Where Winds Meet: the upgrade suggestions panel is more compact and shows a clearer message when the server is still updating.

## [1.0.67] - 2026-12-20

### ✨ New Features
- Where Winds Meet: build details now show gear suggestions for every piece - keep, raise value, swap affix or not counted - plus a clear good / replace / raise summary.
- Where Winds Meet: "Test best changes" runs gear upgrades in a background calculator, then shows the best tested combinations with real DPS and gear perfection changes. Results are cached per build.

### 🚀 Improvements
- Where Winds Meet: older saved builds rebuild their gear stats automatically, so suggestions work without recalculating.

## [1.0.66] - 2026-12-19

### 🐛 Bug Fixes
- Where Winds Meet: breakthrough now keeps the calculator site's live level instead of always showing the maximum. Pick a different level in DPS options only if you want to override it.
- Where Winds Meet: weapon set and armor set options are now clean 0/2/4 piece pickers. Only sets you pick are shown, and several sets can be set at the same time, just like on the calculator site.
- Messages: pressing Enter now sends the message (Shift+Enter still adds a new line).
- Voice calls: audio in private (DM) calls now plays correctly — calls could connect but stay silent.
- Messages & friends: new messages and chats are backed up much more quickly, so a server restart is less likely to lose them.

## [1.0.65] - 2026-12-19

### 🐛 Bug Fixes
- Where Winds Meet: build DPS now loads reliably on newly installed apps and slower devices. Fetching could fail with a "calculator site changed" message even though the calculator site had not changed.
- Downloads: the installer downloaded from the website now always matches the latest release, instead of possibly re-serving an older cached copy.

## [1.0.64] - 2026-12-19

### ✨ New Features
- Where Winds Meet: DPS options you use (food, script, divinecraft, arsenal, bow/ring set, weapon and armor sets, breakthrough) can now be set in the app, once per martial art combination. They are remembered and applied automatically every time that combination is fetched. Breakthrough defaults to the highest level.
- Where Winds Meet: each build's detail now shows the setup that was used for its DPS calculation.

## [1.0.63] - 2026-12-19

### ✨ New Features
- Website: a new WWM Builds page (Home → WWM Builds) shows the builds you calculate in the app, with DPS, build details, effective stats, damage breakdown and gear.
- Where Winds Meet: tap a gear piece to see its stats, with proper stat names, tiers and roll quality. Rates show as percentages.

### 🐛 Bug Fixes
- Where Winds Meet: gear shows real slot names (Left Weapon, Helmet, Bracer…) instead of "Slot 1", and the rarity star displays correctly.
- Where Winds Meet: the Inner ways row no longer squeezes its label into a thin column, and the build card drops the confusing initials circles and rarity strip.
- Where Winds Meet: "graduation" is now called gear perfection ("53.2% perfect").

## [1.0.62] - 2026-12-19

### 🐛 Bug Fixes
- Where Winds Meet: fetching on mobile no longer gets stuck on loading. If the calculation cannot finish, the app now stops and shows a message instead of loading forever.
- Where Winds Meet: phones now load the full desktop version of the DPS calculator, so it works the same as on PC.

## [1.0.61] - 2026-12-19

### ✨ New Features
- Where Winds Meet build DPS: link your Where Winds Meet account on the Me page and see the DPS of your current gear on Home and Me. Every gear and martial art combination you use is kept as its own card, ranked from highest to lowest DPS.
- DPS is calculated by the where-builds-meet website itself, so you get its exact rotation and numbers, and you get its updates automatically when it changes.
- Each build shows its combat path, rotation, graduation rate, martial arts, Inner Ways with tiers, effective stats, and notices for any gear stats the website does not support yet.
- Builds refresh automatically every 3 hours while the app is open, or right away with Fetch now.

## [1.0.60] - 2026-12-19

### 🐛 Bug Fixes
- Tournaments no longer appear inside the Home events card, since they already have their own tournament section.
- Events and tournaments now only show for the guild selected on your profile, so another guild's events and tournaments no longer mix into your lists.

## [1.0.59] - 2026-12-18

### 🚀 Improvements
- Every list with dates now sorts the way you expect: History, completed tournaments, notifications, inbox, invitations, logs, wiki updates, rewards and codes show the newest first.
- Upcoming events and tournaments show the next one first; lists that mix both show upcoming first, then past events newest first.
- Waitlists and comment replies keep first-come order.

## [1.0.58] - 2026-12-18

### ✨ New Features
- **+ Create tournament** on the Tournaments page and in Manage → Events opens the editor already set to a tournament, and the editor heading follows the type you pick.

### 🎨 UI & Experience
- Chat looks and works like a native chat app: server icons on the left, then channels, then the conversation, filling the whole screen. Search sits behind a 🔍 button and translation settings behind ⚙; the message box stays at the bottom with Send beside it, and phones show one pane at a time.
- Events is more compact: the server picker and Create button share one row, the status tabs and type filters share another, and cards sit two or three per row on bigger screens.
- Manage has a slim header with section tabs and a home page of section cards; no more empty left column.
- Me pages share one tab row (Overview, Profile, My guild, Inbox, Invitations, Settings) instead of "Back to Me" buttons.
- Tab rows stay in the same place on every page and scroll to the selected tab on phones; no stray back arrows on pages you reach through tabs.

### 🚀 Improvements
- Events and tournaments no longer have drafts: everything you create goes live right away.

### 🐛 Bug Fixes
- Old events and tournament history were missing on the website after a database reload. They are back, and a reload can no longer empty the events list.
- The History tab on Events no longer slides off-screen on phones.
- Past paused events show under History, and tournaments left "active" after they started show under Completed.

## [1.0.57] - 2026-12-18

### ✨ New Features
- Chat now has separate **incoming** and **outgoing** translation languages right in the text bar (app and website): incoming messages translate into your reading language, and your own messages are sent translated into the language you pick.
- New **Auto** option next to them: tick it once and incoming messages translate automatically — no need to tap the translate button on every message. Your own messages still show their original text; tapping the translate button still shows or hides a single translation.

## [1.0.56] - 2026-12-15

### 🎨 UI & Experience
- Wiki articles are now easy to read in the light theme, including summaries, callouts, tables, code blocks, and notes.
- The wiki list, category filters, and article pages now follow the active light or dark theme, and signed-out visitors no longer see authoring or edit controls.
- Narrow desktop windows and landscape phones now use a comfortable single-pane wiki view, with category filters that wrap instead of clipping.

### 🐛 Bug Fixes
- Fixed wiki comment headers overflowing in narrow panes.
- The Windows window title and app details now show MoonStomper instead of the internal project name.

## [1.0.55] - 2026-12-15

### ✨ New Features
- Server voice channels are back on the website: open **Chat → Servers**, pick a voice channel, and join, leave, mute, or deafen without opening a separate app.
- The **Discord Voice Bridge** is available from the same voice channel panel, so the bot can be connected to or disconnected from a server voice channel on the web.
- Voice rooms on the website now include microphone and speaker selection, volume controls, a microphone test meter, a speaker test, live connection details, and a room log.
- Added a draggable floating **voice overlay** on the website and in the desktop/mobile app that shows who is in the room and highlights who is speaking, with quick mute, deafen, and leave controls.
- Live notifications are back on the website: in-app banners, an alert sound, browser notifications, and an unread count, with an **Enable browser notifications** button in notification settings.
- Added in-channel message search, per-channel notification levels, saved message drafts, and a new-message jump button to server chat.
- Guild Rewards player filters now keep Left, Given, and Unverified counts consistent with verified submissions.

### 🐛 Bug Fixes
- Fixed the Updates dialog freezing mid-download so progress, phase status, and the Install button appear live without closing or restarting the app.
- Sped up update checks with edge caching and automatic backup manifest fallback when the main service wakes up slowly.
- Reused already-verified downloaded update files and prevented duplicate update checks from interrupting an active download or ready update.

## [1.0.54] - 2026-12-14

### ✨ New Features
- Leaders can now press **Release** directly on a player row (or individual reward in player details) in Guild Rewards on both web and mobile/desktop apps when a player already received their reward automatically in-game, clearing them from monitoring and promoting the next player in line.

## [1.0.53] - 2026-12-14

### 🐛 Bug Fixes
- Fixed clicking **Upload screenshot** and re-pick buttons on Guild Rewards so the file chooser opens reliably across desktop, mobile, and in-app browsers.
- Refreshing Manage sections and hidden pages now keeps you on the same page instead of returning to Home.
- Guild Rewards now asks for your in-game name and 10-digit UID first inline before guild selection or rewards, and clearly shows when guild approval is needed before uploading.
- On Monday before the 15:00 UTC weekly cutoff, uploading today's reset Weekly Activity screenshot is rejected with instructions to switch to Last Week's Activity; Tuesday through Sunday continues using Weekly Activity.

## [1.0.52] - 2026-12-14

### 🐛 Bug Fixes
- Guild Rewards screenshot reading on the website now loads all reader files directly from MoonStomper instead of third-party CDNs, so it works out of the box on new devices and strict networks.
- Cropped, tight, or resized Guild Members screenshots are now accepted whenever your name and activity numbers are readable, without blocking confirmation when the bottom UID is cut off or faint.
- Fixed "Choose a different one" file selection after picking a Guild Rewards screenshot.

## [1.0.51] - 2026-12-14

### 🐛 Bug Fixes
- Weekly activity, weekly tokens, weekly clears and realm clears now keep the highest number read that week, so earlier screenshots or a Monday screenshot after the in-game reset no longer lower a player's week.

### ✨ New Features
- Guild Overview on the website and in the app has a week picker, so you can look back at earlier weeks. On the website the chosen week stays in the link for sharing.

## [1.0.50] - 2026-12-14

### 🐛 Bug Fixes
- Guild Members screenshots are no longer rejected as missing the table header or member count when the activity column title is small or wraps over three lines.
- Cropped Guild Roster screenshots are accepted when names, levels, activity points and realm clears can be read.
- Discord reward announcements now show live counts, list every reward for the week in one message, and name only standby players.

### 🎨 UI & Experience
- Upload tips and the wrong-tab message now explain that Last Week's Activity screenshots are accepted only on Monday before 15:00 UTC.

## [1.0.49] - 2026-12-14

### ✨ New Features
- Guild leaders can now see everyone registered for each reward in one pop-up, mark a reward as given, undo that mark, and release it to the next player in line.
- The rewards manager has four clear tabs: All players, This week, Repeating and History.
- Repeating rewards can be paused, resumed, generated right away or deleted, and a repeating reward now also appears in the current week.
- Finished weeks stay in History with every registered player, so leaders can look back and correct a handed-out reward.
- The Home event card now rotates through all upcoming events, with the ones you joined first and a Sign up button for the rest.

### 🎨 UI & Experience
- In All players, search and filter by uploaded screenshot, rewards wanted, or rewards still to hand out, then open a player for their weekly history.
- Your rewards score now updates as soon as your newest screenshot is read.
- The public guild roster now lists everyone seen in the latest screenshots, with a check mark for verified players.

## [1.0.48] - 2026-12-14

### ✨ New Features
- My guild and rewards is now one page: your guild at the top with an Edit guild button to switch guilds or ask to join another, and this week's rewards right below it.
- Tick the rewards you want. A reward you leave unticked is not given to you, even if you qualify, and you can change your mind until it is handed out.
- Guild leaders can now manage rewards for each of their own servers.

### 🚀 Improvements
- You need to be accepted into a guild to take part in its rewards, and you are asked to complete your profile (game name and UID) first.
- The new week of rewards opens one hour after the previous one closes.
- Players seen in any uploaded screenshot now appear on that guild's roster, even before the screenshot is confirmed.
- The Manage area has a back button and follows the server you are managing.

### 🎨 UI & Experience
- Chat in the app now uses the same colours as the rest of MoonStomper.
- Moved settings that were in the wrong place between Me and Manage.

## [1.0.47] - 2026-12-13

### 🐛 Bug Fixes
- The rewards page in the app now opens the guild you were accepted into instead of showing a permission error.
- If you are not accepted yet, the app lists your guilds with a button to ask to join.

## [1.0.46] - 2026-12-13

### ✨ New Features
- Weekly guild rewards: upload your guild members screenshot, see your points, and reserve rewards you qualify for, with how many are left shown on each one.
- Your screenshot is now read on your own phone or PC, so it works fast and nothing heavy runs on our servers.
- Guild leaders get a Players page with each player's weekly history, even for players who did not upload their own screenshot.
- Join a guild straight from the rewards page: you see the guilds you are in and can ask to join the ones that have not accepted you yet.

### 🚀 Improvements
- Screenshots from different screen sizes, including phones, are now accepted as long as the member list and your ID at the bottom left are readable.
- Saved screenshots keep only the parts needed to check your score, so they are tiny and light on data.

### 🐛 Bug Fixes
- Last week's tab and screenshots that were already submitted are now rejected with a clear message.

## [1.0.45] - 2026-12-12

### 🐛 Bug Fixes
- Signing in with a password now keeps your correct role every time, including bot owner and server owner roles.
- Your account, saved password, profile, messages and chat files are now saved safely and are still there after the service restarts.
- Direct message alerts now reach your phone properly, even when the app is closed.
- In the phone app, tapping Direct Messages now shows your people list first, and both the back button and your phone back gesture return to that list so you can switch between people and servers freely.

## [1.0.44] - 2026-12-12

### 🐛 Bug Fixes
- The demo button now shows a clear message on the page when demo mode is turned off, instead of a pop-up window blocking the page.
- Server admins no longer see phantom "Unknown" servers, and the server pages now tell you to pick a server first instead of silently sending you back.
- The AI chat no longer leaves the previous message half-cut at the top after loading.
- Keyboard users can now see where they are on the sign-in form and in pop-up windows, and pop-up windows close with the Escape key.

### 🎨 UI & Experience
- Sign-in now has one clear main button; password sign-in and the demo option sit below it. The light theme on the sign-in page now matches the rest of the light theme.
- Event cards are easier to scan: clearer icons, fuller rows, and empty roles shown faded.
- Notification settings use one consistent checkbox style, and the main switch shows a dash when your category choices differ from it. Nothing is saved until you press save.
- Tournament lists have clearer tabs and full dates, and the top menu scrolls sideways on phones instead of cutting labels off.
- Dashboard pages no longer repeat the page name twice or list what the page contains under the heading. Owner and admin overviews put everyday facts in simple rows instead of large empty tiles.
- Moving around the website no longer replays entrance animations on every page.

## [1.0.43] - 2026-12-12

### 🐛 Bug Fixes
- The /set voice command now only works for server leaders and administrators, as intended.
- The /admin database commands now only work for the bot owner, and database sync and restore ask you to confirm first. Nothing changes until you confirm.
- Error messages across the bot, website, and apps now say what went wrong and what to do next, instead of showing technical details.

### 🎨 UI & Experience
- Wording across the bot commands, website, and apps is now shorter and plainer, and the same words are used for the same things everywhere. For example, time away is now called leave, and your player card is called your profile.
- Setup and error screens in the apps use clearer icons and messages.

## [1.0.42] - 2026-12-11

### 🐛 Bug Fixes
- Android updates now apply the downloaded small patch and install without downloading the whole application again.

## [1.0.41] - 2026-12-11

### 🐛 Bug Fixes
- PC updates now apply the downloaded small update and restart into the new version without downloading the whole application again.

## [1.0.40] - 2026-12-11

### 🐛 Bug Fixes
- PC updates now finish installing the small downloaded update instead of downloading the whole application again.

## [1.0.39] - 2026-12-11

### 🐛 Bug Fixes
- PC updates now install the small downloaded update directly instead of discarding it and downloading the whole application again.

## [1.0.38] - 2026-12-11

### 🐛 Bug Fixes
- Turning notifications off now reliably stops them. Muting a whole server, muting a single channel, or switching notifications off in settings is respected right away — including in the background and with the app closed.
- Notification choices save the moment you change them, so leaving the settings screen quickly no longer loses the change.
- Alerts already showing clear themselves when you turn notifications off.

## [1.0.37] - 2026-12-11

### ✨ New Features
- Private messages now send proper notifications on phone and desktop, just like server mentions. Tapping one opens the conversation right away.
- Starting a private voice call now rings the other person with an urgent alert, so they can join you straight away.

### 🚀 Improvements
- Private messages and calls always alert you, even while you are online in Discord. They belong to this app, so Discord activity no longer holds them back.
- Private chat alerts follow your existing notification choices, including previews and sounds, and clear themselves once you have read the conversation.

### 🐛 Bug Fixes
- Fixed a case where phone notifications could be missed on a fresh install while the app was closed.

## [1.0.36] - 2026-12-10

### ✨ New Features
- Phone push notifications now use proper background delivery, so mentions and alerts reach your notification shade even when the app is closed. Tapping one opens the right place.
- Desktop (Windows) now shows real system toast notifications for mentions and alerts while the app is running — no need to keep the notification screen open.

### 🚀 Improvements
- Notification settings save themselves as you change them, and now cover every category (channel messages, replies, reactions, voice activity and more).
- New "This Device" section shows your notification permission, push registration, and server status, with one-tap fixes when something is off.
- Quiet hours can now be set to your own start and end times, and message previews in notifications can be turned off for privacy.

## [1.0.35] - 2026-12-10

### ✨ New Features
- Push notifications have been rebuilt so alerts arrive more reliably on phone and desktop, including when the app is closed, with richer previews and clearer controls.

### 🚀 Improvements
- Audio device settings are now available everywhere you are in a voice call, on phone and computer — switch microphone or speaker without leaving the call, in server voice channels and private calls alike.

## [1.0.34] - 2026-12-10

### 🎨 UI & Experience
- Private voice calls are easier to use: bigger call buttons, a clear connecting spinner, and the call bar now shows who is in the call and only appears in the right conversation.
- Voice channel join button now shows progress while connecting instead of looking unresponsive.

### 🐛 Bug Fixes
- Voice call error messages are now plain language instead of technical details.

## [1.0.33] - 2026-12-10

### 🚀 Improvements
- Updates now download automatically in the background when they are available, so the small patch is ready when you are. You can turn this off anytime in Settings.
- Desktop installs that are switching to the faster update system now explain clearly that this one download is larger than usual, and that future updates will be small patches.

## [1.0.32] - 2026-12-10

### 🎨 UI & Experience
- Signing in is now one tap everywhere: after approving in Discord, the app returns automatically — nothing to copy or type.
- If the automatic return ever fails, a code field on the login screen lets you finish signing in manually.
- Login buttons and messages now use the same wording across the app and website, so signing in feels the same everywhere.

### 🐛 Bug Fixes
- Fixed a case where the sign-in screen could hang silently after timing out instead of telling you to try again.

## [1.0.31] - 2026-12-05

### ✨ New Features
- Updates now download only the parts that changed, so most updates are up to 94% smaller than a full download.
- The update screen shows download progress and preparation progress separately, and you can cancel safely before installation starts.
- Important releases can be marked as required and are clearly highlighted before you update.

### 🚀 Improvements
- Interrupted downloads can resume, and a failed or incompatible update automatically switches to the full download instead of leaving you stuck.
- Existing installations keep their settings, accounts, and local data through the update.
- Older versions get one full download to move onto the new update system, then receive smaller updates from the next release onward.

### 🐛 Bug Fixes
- Fixed update checks and downloads that could stall or fail without a clear message on slow or unstable connections.

## [1.0.30] - 2026-12-04

### ✨ New Features
- You can now start private voice calls in direct messages and group chats, with mute, deafen, participant indicators, and a leave button.
- Group chats now have shareable invite links, so you can invite people with a link or code and rotate the link whenever you need to.

### 🐛 Bug Fixes
- Fixed an issue that could stop private voice calls in group chats from connecting.

## [1.0.29] - 2026-12-04

### 🚀 Improvements
- Creating, changing, or resetting your password now requires a short verification code sent to your Discord direct messages.
- Password recovery now works with your Discord username, so you no longer need to remember a separate ID.

### 🎨 UI & Experience
- Password screens now show the code entry, a resend timer, and clear help if your Discord direct messages are closed.

## [1.0.28] - 2026-12-04

### ✨ New Features
- You can now sign up and sign in with Discord, and your messaging account is linked to your player card automatically.
- You can add a password in Settings and then sign in with your Discord username and password whenever you prefer.
- Direct messages and group chats now live inside the Discord-style home view, with unread badges and one-click switching between servers and messages.

### 🎨 UI & Experience
- Login is simpler: the separate code entry form is gone, and all sign-in options are on one screen.

## [1.0.27] - 2026-12-04

### ✨ New Features
- You can now create an account without being in a Discord server.
- Sign up, sign in, and password reset use a six-digit code sent to your Discord direct messages.
- Direct messages and group chats now support replies, editing, deleting, forwarding, pinning, reactions, search, file sharing, voice notes, read receipts, and group admin tools.

### 🎨 UI & Experience
- Code entry screens now focus automatically, accept pasted codes, show a resend timer, and explain what to do if your direct messages are closed.

## [1.0.26] - 2026-12-02

### ✨ New Features
- You can now switch your audio output during a call right from the call bar.
- New headsets and Bluetooth devices appear in the output picker as soon as you connect them, without rejoining the call.

### 🐛 Bug Fixes
- If an audio output cannot be used, the app now tells you instead of silently staying on the old device.
- The website now defaults to dark mode, and the roster page is readable in light mode.

## [1.0.25] - 2026-12-02

### 🐛 Bug Fixes
- Fixed leftover voice call activity after leaving a call that could cause errors or an unstable app.
- Fixed mobile caching and session issues that could show outdated data or sign you out unexpectedly.
- Improved mobile security for sign-in, updates, links, and locally stored data.

## [1.0.24] - 2026-11-27

### 🐛 Bug Fixes
- Fixed the Windows speaking indicator staying dark even while you were talking.
- Fixed your saved speaker not being used at the start of a call, which could send call audio to the wrong device.

## [1.0.23] - 2026-11-26

### 🐛 Bug Fixes
- Fixed Windows microphones sending silence to other participants.
- The app now uses the microphone you selected, and falls back to your system default if that device is unplugged or unavailable.

## [1.0.22] - 2026-11-25

### 🐛 Bug Fixes
- Fixed a desktop crash that could happen when joining a voice channel while Discord audio bridging was active.

## [1.0.21] - 2026-11-25

### 🐛 Bug Fixes
- Fixed another cause of desktop crashes when joining a voice channel with Discord audio bridging enabled.

## [1.0.20] - 2026-11-25

### 🚀 Improvements
- Voice calls are now more reliable, recover faster after connection problems, and show the correct person speaking.
- Calls reconnect automatically after brief network interruptions instead of dropping you out.

### 🐛 Bug Fixes
- Fixed rare errors when leaving and quickly rejoining a call.

## [1.0.19] - 2026-11-24

### 🐛 Bug Fixes
- Everyone in a call can now hear the Discord bot, not only the person whose app is relaying it.
- Deafening now silences both direct and relayed bot audio.

## [1.0.18] - 2026-11-24

### 🐛 Bug Fixes
- Choosing a microphone now actually changes what other people hear, and an unavailable device falls back to your system default instead of producing a silent call.
- Your saved speaker is restored when you join a call.
- Deafen now truly mutes incoming audio.
- Changing audio settings no longer breaks audio for other participants.
- Discord audio bridging and call reconnection are more reliable.

## [1.0.17] - 2026-11-24

### ✨ New Features
- Added an optional setting to bridge app audio to the Discord bot, so Discord users can hear the call.

### 🐛 Bug Fixes
- The microphone you select is now used for what others hear.
- Mute, deafen, and leaving a call now control the bridge correctly.

## [1.0.16] - 2026-11-24

### 🐛 Bug Fixes
- Fixed calls that showed as connected but had no audio.
- Reconnecting now returns you to the same channel with your mute and deafen settings intact.
- Speaking indicators now light up for the correct participant.
- Mute and deafen now stop audio as expected.
- Calls now recover more reliably from connection problems.

## [1.0.15] - 2026-11-24

### ✨ New Features
- Voice calls are now separate for each channel, and joining another channel moves you there instead of adding you to two calls.

### 🐛 Bug Fixes
- Fixed PC microphones being silent in calls.
- Switching channels no longer leaves ghost participants behind.
- Other users can no longer view a channel's participant list by guessing its room name.

## [1.0.14] - 2026-11-24

### 🐛 Bug Fixes
- Fixed a desktop crash that could happen when joining a voice channel.

## [1.0.13] - 2026-11-24

### 🐛 Bug Fixes
- Fixed crashes when joining a voice channel or when the Discord audio bridge reconnected.

## [1.0.12] - 2026-11-24

### ✨ New Features
- Voice calls now work across the website, desktop app, and Android app, with mute, deafen, push-to-talk, device switching, and call quality indicators.
- Android now pauses and restores your microphone automatically when a phone call or another app takes over audio.

### 🐛 Bug Fixes
- Fixed calls failing between different devices, Windows audio crashes, mobile voice screen overflow, and Android crashes when joining a call.

## [1.0.11] - 2026-11-23

### ✨ New Features
- App users can now talk with Discord users in voice channels through the Discord audio bridge.

### 🚀 Improvements
- The Android app now supports a wider range of devices.

## [1.0.10] - 2026-11-23

### ✨ New Features
- Voice chat on phone and desktop now uses real audio connections and shows the people who are actually in the channel.
- Android shows an optional floating voice badge and keeps calls running in the background, while Windows keeps the app above other windows during a call.
- Windows now shows native desktop notifications.

### 🚀 Improvements
- Microphone and notification permissions are requested when needed instead of failing silently.

### 🐛 Bug Fixes
- Fixed Android updates that downloaded but would not open the installer.
- Removed fake participant cards and decorative voice indicators.

## [1.0.9] - 2026-11-23

### ✨ New Features
- Signing in on a phone now returns you to the app automatically, with no code to copy.

### 🚀 Improvements
- Every sign-in method now takes you to the server view.
- "Check for Updates" now finds new releases faster.

### 🐛 Bug Fixes
- Newly published updates are no longer hidden by old cached data.
- The login screen no longer clips on narrow phones.

## [1.0.8] - 2026-11-23

### ✨ New Features
- Android updates can now be installed directly from the app.

### 🚀 Improvements
- Switching servers and channels on a phone is now a single tap.
- Storage settings are only shown to server owners.

### 🐛 Bug Fixes
- Install problems now show clear, actionable messages instead of doing nothing.

## [1.0.7] - 2026-11-23

### ✨ New Features
- The app now has layouts designed for phones while keeping the same messages, permissions, and features as desktop.

### 🚀 Improvements
- Headers, buttons, dialogs, and editors now fit small screens and stay usable with the keyboard open.
- Non-working controls were removed or connected to real actions.

### 🐛 Bug Fixes
- Failed saves now show an error instead of a false "saved" confirmation.
- Save buttons disable while a request is in progress, preventing duplicate submissions.
- Fixed layout overflow and clipped content across phones, tablets, and desktop windows.

## [1.0.6] - 2026-11-23

### ✨ New Features
- Android push notifications now alert you about mentions, events, and tournament matches even when the app is closed.
- The login page has a fresh design with a live feature showcase, instant demo access, and download links for Windows and Android.

### 🚀 Improvements
- Pages now adapt cleanly to phones, tablets, and split-screen windows.
- The top navigation bar compacts automatically on smaller screens.
- Tournament brackets and tabs scroll smoothly on mobile.

### 🐛 Bug Fixes
- Fixed player cards, profile stats, and badges turning into vertical text on small screens.
- Fixed touchscreen laptops hiding the sidebar and top bar at high resolutions.
- Profile and nameplate editors now fit small phone and landscape screens.

## [1.0.5] - 2026-11-23

### ✨ New Features
- You can now discover and browse public servers running MoonStomper.
- Server owners can choose how people join, review requests, and approve members with a one-click invite.
- You can now set notification preferences for individual servers or mute a server without changing your global settings.

### 🚀 Improvements
- Notification settings now stay in sync across desktop, mobile, and web.
- Clicking a server header opens a menu for server management, notifications, and copying the server ID.
- Release history is now available inside the app, with the latest release expanded and older ones easy to browse.

### 🐛 Bug Fixes
- Fixed notification settings getting stuck on the same tab.
- Removed non-working buttons from the chat sidebar and replaced them with working shortcuts.

## [1.0.4] - 2026-11-23

### ✨ New Features
- Added a Wuxia-style player nameplate with cultivation tier, biography, equipped weapons, inner ways, and affiliations.
- First-time users are asked for their in-game name, and the nameplate can be edited at any time.
- Added vacation management so you can start, extend, or end a leave with an optional private reason.
- Added a player directory with search and quick weapon filters, plus full profile previews.
- Tournaments now open in a browse-first list with All, Active, and Completed views.

### 🎨 UI & Experience
- Player profiles and the player directory now look and behave the same on the website and the desktop app.

## [1.0.3] - 2026-11-22

### ✨ New Features
- Added a block-based wiki editor with headings, quotes, code, checklists, tables, spoilers, game-specific cards, templates, revision history, and media uploads.
- Added an event wizard for standard events, raids, giveaways, and tournaments, including Discord announcements, signup roles, waitlists, and cancellation.
- Added a tournament browser with search and All, Active, and Completed filters.

### 🚀 Improvements
- Downloads now start faster and can resume if your connection drops.
- Updates are verified before installation, and the desktop app can replace itself cleanly during an update.
