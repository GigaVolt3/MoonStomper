# MoonStomper app: UI audit

Date: 2026-12-22. Branch: `redesign/flutter-app`. Commit audited: `9f383cb6`.

## How it was checked

The real app was run against a copy of the database.

| Device | Settings | Screens |
|---|---|---|
| Android phone, 393 dp wide | dark and light | 46 |
| Small Android phone, 320 dp wide | text size 1.6x, dark | 46 |
| Windows build, 1440x900 | dark and light | 43 |
| Windows build, 820x760 | dark | 38 |

Roles used: signed out, new member, member, server manager, bot owner. Each screen was photographed and its accessibility tree was read for tap size and missing labels. Starting state of the code: 473 tests pass, 25 analyzer notes.

## Screens

| Area | Screens |
|---|---|
| Home | Home, Redeem codes, Search |
| Events | Events (Upcoming, My signups, History), sign-up sheet, details, roster, Tournaments, bracket, event editor, Event administration |
| Guild tasks (spread over Events and Me) | Weekly rewards, Upload screenshot, My guild, Players |
| Wiki | Guide list, guide, history, suggest an edit, block editor, media library, Wiki moderation |
| Chat | Servers, Messages, AI assistant, voice room, voice overlay |
| Me | Me, Profile, Inbox, Invitations, Settings, Link this device, Advanced, Get the app, Where Winds Meet |
| Manage | Manage (10 tabs), Rewards this week, Event administration, Wiki moderation |
| Admin | Owner portal (5 tabs), Owner tools (3 tabs) |
| Sign in | Sign in, password sheet, reset password |

About 60 dialogs and sheets open from these screens.

## Problems

Severity: **A** blocks a task or misleads, **B** slows people down, **C** polish.

### Finding things

1. **A** Back on any tab closes the Android app instead of going up or to Home.
2. **A** Weekly rewards sits under Me, shows the Events tabs, and has a second copy inside "My guild and rewards". Neither place has all of it.
3. **A** Players has no way in. Link this device opens a web page instead of the app's own screen.
4. **A** "Upload screenshot" in My guild opens the rewards page, not the upload page.
5. **B** Every page under Me is titled "Me", so people cannot tell where they are. Many have no back arrow.
6. **B** Me lists the same six pages twice: once as tabs, once as rows.
7. **B** The unread count is only visible after opening Me.
8. **B** Manage and Admin are behind an unlabelled three-dot menu on phones.
9. **B** Signed-out people have no link to Redeem codes in the bar, although codes are public.
10. **B** The Wiki tab opens the first guide instead of the list of guides on phones.
11. **B** Wiki links on Home, and wiki, channel and event alerts, open a general page instead of the exact item.
12. **B** Admin has two screens that repeat Console and Data.

### Wrong or misleading information

13. **A** Notifications says "You are completely caught up!" when loading failed.
14. **A** Profile shows an invented level-60 character when loading failed.
15. **A** Server insights shows invented numbers (42 users, 8 events) when data is missing.
16. **A** Home says all four reward steps are done when a claim is "not eligible".
17. **A** A tournament without a reward shows an invented "50,000 Coins".
18. **A** An unknown wiki address shows a made-up guide.
19. **A** Settings prints `Closure: () => String from Function` instead of the storage size. Wiki moderation prints `tota$1 $2ages`. Admin prints a raw `{hash: null, ...}` object.
20. **B** Load errors are hidden on Me, My guild, Rewards, Manage, Tournaments, Players and server search, so failure looks like "nothing here".

### Losing work

21. **A** A failed chat message or direct message is not put back in the text box.
22. **A** "Create schedule" closes before checking the form, so one mistake loses everything.
23. **A** The keyboard covers fields in bottom sheets, including the password "Sign in" button.
24. **A** The event editor cannot save an event with all roles removed.
25. **B** Restart bot, Close week, Clear AI chat, Remove member, Delete message, Delete comment and Declare winner act on one tap.
26. **B** Handing out rewards closes the dialog after each person.
27. **A** Reward week keys are computed one month off (`DateTime.utc(year, 0, 4)`).

### Reading and tapping

28. **A** In the light theme, page titles on Rewards, Tournaments, Inbox and Admin are invisible, chat and events stay dark, and the AI chat cannot be read. About 1,000 places use dark-only colors.
29. **A** With large text: the Inbox title breaks into one letter per line, chat tabs read "Ser… Mes… Assi…", and Wiki moderation, Event administration and the account link screen overflow.
30. **B** Up to 25 controls per screen are under 48 dp: section tabs 36, event edit and delete 28, compact buttons 32, chat mute and deafen 28.
31. **B** Checkboxes, switches, the event carousel dots and icon buttons have no screen reader label.
32. **B** 26 font sizes between 8.5 and 44. Much text is 9 to 11.5.
33. **B** The top bar turns brown when a page scrolls.

### Decoration that does not help

34. **C** Events and tournaments show a 90 dp empty gradient banner when no picture was set. On a phone that is a fifth of the screen.
35. **C** The Home events card moves on its own every 4 seconds.
36. **C** Red glow and corner marks around the profile card; cards inside cards inside cards.
37. **C** Two gold buttons side by side on tournaments; purple chips in Messages.
38. **C** Vague or internal words: "Wanderer Register", "Discussions & Scholar Notes", "Cluster superuser", "4-Hour GitHub Database Sync Active", "Event Announcement Dispatcher".

### PC only

39. **B** Lists and forms stretch across the full window, so a label and its switch are 1,000 pixels apart.
40. **B** "Clear client cache" uses the refresh icon and does not refresh the page.
41. **B** On pages with their own title bar there are two back arrows.
42. **C** The account name at the top left is not clickable.
