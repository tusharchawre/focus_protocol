# Bug hunt: 2026-10-14

Severity: **H** = data wrong or lost, **M** = clearly broken, **L** = rough edge.

| # | Screen | Steps | Expected | Actual | Sev | Status |
|---|---|---|---|---|---|---|
| 1 | Edit habit → Archive / Delete | Habits → Edit → habit → Archive, then Back | Back goes to Habits | A second Manage habits was pushed on top of Edit, so Back went to the archived habit's Edit | M | Fixed (`dismissTo`) |
| 2 | Any pushed screen | Double-tap +, Edit, a timed row, Start, Lv chip, Protocols card | One screen opens | The same screen is pushed twice, so it takes two Backs | M | Fixed |
| 3 | Protocols (iOS) | Swipe a row right to mark kept | Row marks kept | Full-screen swipe-back competes with the row swipe | M | Fixed (edge swipe only there) |
| 4 | Add/Edit habit | Schedule | Clear control | "switch to X times a week" tappable text | L | Fixed (segmented control + stepper) |
| 5 | Live session | Add a tag, press return | One tag | Saved on return and again on blur: two tags | H | Fixed; existing duplicates merged (migration v6) |
| 6 | Habits | Double-tap a check habit | Checked once | Logged twice; then one tap didn't uncheck | H | Fixed + test |
| 7 | Protocols | Two fast marks | Day total ±1 | Interleaved undo/insert could leave a wrong total | H | Fixed + test |
| 8 | Live session | Timer screen mounted twice quickly | One session | Two open sessions possible | M | Fixed + test |
| 9 | Count sheet | Double-tap Add/Set during the close animation | Logged once | Logged twice | H | Fixed |
| 10 | Count sheet | Set total while the count changed elsewhere | Total = typed number | Delta computed from the value when the sheet opened | L | Fixed (set in the database) |
| 11 | End session | `endSession` called twice | Minutes logged once | No guard; second call logs again | M | Fixed + test |
| 12 | Add/Edit, Log past, Archive, Delete, starters, Export/Restore | Double-tap the action | Runs once | Ran twice (state guard too slow) | H | Fixed |
| 13 | Daily backup | Provider re-mounts on launch | One snapshot | Two snapshots race; second errors | L | Fixed |
| 14 | Any screen with a changing query key | Switch activity / day rolls over | New data or loading | Previous key's rows shown briefly | L | Fixed |
| 15 | Protocols | Mark at 3:59 AM, Undo at 4:00 AM | Undo hits the marked day | Undo applied to the new day | L | Fixed |
| 16 | Live session | Timer running | Only the clock re-renders | Whole screen (tags, sheets) re-rendered every second | L (perf) | Fixed |
| 17 | Live session | Pause then resume | Same second, then +1 | Showed stale time, then jumped 2 | M | Fixed earlier (second-aligned clock) |
| 18 | Today | Open any day other than 12 Oct, or not in the afternoon | Real date and greeting | "Mon, 12 Oct · Day 14" and "Afternoon" hard-coded | M | Fixed (date, day count, greeting are real; First chill stays sample until tracking) |
| 19 | All | Android font scale 1.3 | Layout holds | Timer digits overflow their fixed cells; big numbers swell cards | M | Fixed (display serif doesn't scale, body text capped at 1.5×) |
| 20 | Habits, Today, Protocols | Very long habit/routine name | Truncates | Titles and chips wrap without limit; quota chips can overflow the card | L | Fixed |
| 21 | Habits | Tap a row edge | ≥ 44 pt target | Rows are about 20 pt tall | L | Fixed (vertical hit slop) |
| 22 | Checkbox | Dev build mount | Still | Pops on mount (effects run twice in dev) | L | Fixed |
| 23 | Add/Edit, Log past, timer, sheets (Android) | Focus a low input | Input stays visible | Keyboard avoidance was off on Android | M | Fixed (react-native-keyboard-controller); check on device |
| 24 | Today / Habits | App killed mid-session, reopened | Some sign a session is running | Nothing until you open the timer (it does resume correctly) | L | **Not fixed**: that's a feature (running-session banner), not a bug |
| 25 | Console | Open Today or Habits | No warnings | Reanimated "using shared value's .value inside inline style" on every render: its Babel plugin flags any `x.value` in an inline style (here `segment.value` in the timeline bar) | L | Fixed |
| 26 | Manage habits | Drag rows | No warnings | Each row read a shared value during render (Reanimated strict-mode warning) | L | Fixed |
| 27 | Habits | Wake-up / Night routine card | Real info | "after waking" / "before bed" was a hard-coded label | L | Removed |
| 28 | Console (rest) | Run on device | Zero warnings | I can't see your Metro console; a static review found nothing else | ? | **Check by hand** |

## Checked and fine
- Day boundary: `dayOf` puts 3:59 on the previous day and 4:00 on the new one (tests). Screens roll over within a minute of 4 AM (`useNow`), and immediately on returning to the app.
- Timezone comes from settings (IANA), not the device, so travelling doesn't shift days by itself.
- Undo twice: protocol Undo and archive Undo are idempotent.
- Session: background/foreground catches up, a killed app resumes the open session, pause across 4 AM counts to the start day, 0-minute sessions log nothing, and Discard deletes the session row with no log.
- Count input: keypad only (no paste/decimals), max 4 digits, 0 can't be added, and Set total below the current value logs a correction.
- Android back: sheets close first (Modal `onRequestClose`), and every pushed screen has the tabs under it (`anchor: '(tabs)'`).
- Empty states: Habits (starters), Protocols, the Today quota and wake-up cards, and the timer with no timed habit.
