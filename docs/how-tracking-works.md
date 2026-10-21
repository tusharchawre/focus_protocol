# How tracking works

How the app turns raw phone events into **First Junk**, **Earned / Slip**, **Tail**, **Downtime** and the Activity sheet. All of it is computed on read from raw events; nothing derived is stored.

## 1. The pipeline

```
 Android (UsageStats)          SQLite                     pure TS                     screens
┌──────────────────┐  sync  ┌──────────────┐  load  ┌──────────────────────┐   ┌──────────────────┐
│ app_fg / app_bg  │ ─────▶ │ device_event │ ─────▶ │ derive.ts            │──▶│ Today card       │
│ screen_on / off  │        │ (append-only)│        │  night, wake, junk   │   │ Activity sheet   │
│ unlock, startup  │        ├──────────────┤        │ report.ts            │   │ auto-checks      │
│ shutdown         │        │ app_rule     │        │  stats, bars, charts │   │ (habit marks)    │
│ call / hotspot   │        │ session      │        └──────────────────────┘   └──────────────────┘
└──────────────────┘        └──────────────┘
```

- **Sync** (`sync.ts`) runs on app open, on return to the foreground, and in the background every 3h.
- **Load** (`load.ts`) reads each day's events from about **20:00 the evening before** to the next morning, so a night that started before midnight is seen whole.
- **Derive / report** are pure functions of the events and `now`, so every rule below is covered by `bun test`.

## 2. Two different "starts" of a day

```
        20:00        00:00         04:00                 10:40                          04:00
          │            │             │                     │                              │
 events ──┼────────────┼─────────────┼─────────────────────┼──────────────────────────────┼──
          │◀── loaded for this day ──────────────────────────────────────────────────────▶│
                                     │◀──── logical day (dayOf, fixed 04:00 → 04:00) ────▶│
                                                           │◀── your real day (from wake) ▶│
```

| | What | Used for |
|---|---|---|
| **Logical day** | Fixed **04:00 → 04:00** (`dayOf`) | Which day a log, session or event belongs to; daily totals |
| **Wake** | The end of last night's idle stretch | When First Junk starts counting; the +2h limit; Retro Focus |

Junk between 04:00 and waking still belongs to today. It's called **Tail**.

## 3. Finding the night

First, real use is separated from noise:

```
 raw:      ▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇      ▏            ▇▇▇           ▇▇▇▇▇▇▇▇▇▇▇▇▇
           (evening use)     90s glance   5-min check    (morning use)
 in use:   ▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇                  ▇▇▇           ▇▇▇▇▇▇▇▇▇▇▇▇▇
                             ↑ under 2 min: ignored (only for finding the night)
 idle:                    └────── 3h10m ──┘   └────── 5h40m ──────┘
 sleep window:      [00:00 ════════════════════ 08:00]
 night = longest idle ≥ 3h that overlaps the window ───────▶ the 5h40m one
 wake  = its end
```

1. **In use** means screen on or an app in front. Bits under a minute apart are joined.
2. **Glances** (in use for less than 2 min) are dropped. This only affects finding the night: their minutes still count as Junk.
3. **Idle** is everything else. A phone switched off, with no events at all, is idle.
4. **The night** is the longest idle stretch of at least 3h that overlaps 00:00–08:00. "Overlaps" means a 23:30 bedtime counts, and a 14:00 nap doesn't.
5. **Wake** is the moment that stretch ends.

## 4. Wake has three states

```
            night still possible                 past 08:00 and up and about
 ┌──────────┐  idle stretch found  ┌───────────────────┐   ────────────────▶   ┌──────────────────┐
 │ pending  │ ───────────────────▶ │ awake (settling)  │                      │ awake (settled)  │
 └──────────┘                      └───────────────────┘                      │ locked in memory │
      │                              a longer sleep later can still move it   └──────────────────┘
      │ past 08:00, no idle stretch of 3h+ overlapped the window
      ▼
 ┌────────────┐
 │ sleepless  │  wake is assumed to be the wake target (11:00)
 └────────────┘
```

| State | When | First Junk |
|---|---|---|
| **pending** | Before or during the night: nothing qualifies yet | Not judged yet: verdict **Clean** |
| **awake, settling** | A night was found, but it's before 08:00 or you're idle across the window right now | After wake; can change (up at 05:00, asleep 06:30–11:00 moves wake to 11:00) |
| **awake, settled** | Past 08:00 and up | Fixed. Today's settled wake is kept in memory and never searched for again |
| **sleepless** | Past 08:00, no qualifying night | First Junk after 04:00; the +2h limit counts from the wake target |

## 5. First Junk and the verdict

```
 Junk apps are the ones tagged Junk in App tags.

 first Junk = the first Junk use that starts at or after wake
              (sleepless: at or after 04:00)

                        ┌───────────────────────────────┐
                        │ any Junk after wake yet?      │── no ──▶  CLEAN
                        └───────────────┬───────────────┘
                                        │ yes
                        ┌───────────────▼───────────────┐
                        │ any focus logged today?       │
                        └───────┬───────────────┬───────┘
                            yes │               │ no
          ┌─────────────────────▼──────┐  ┌─────▼─────────────────────────────┐
          │ focus that ended before it │  │ came 2h or more after waking?     │
          │ ≥ 60 min ?                 │  │ (sleepless: after wake target+2h) │
          └──────┬──────────────┬──────┘  └──────┬─────────────────┬──────────┘
             yes │              │ no         yes │                 │ no
              EARNED          SLIP            EARNED              SLIP
```

- **Focus** means timer sessions, Retro Focus logs, past logs and answered Unconfirmed windows (§6a). Never idle time on its own.
- **Calls and hotspot** show the phone was on, but they're never judged.
- **Tail Junk** (before wake) is never the first Junk, so it can't cause a Slip.

## 6. Where the minutes go

```
 04:00          wake 10:40        first Junk 10:45                          04:00
   │▒▒▒ Tail ▒▒▒│                  │▇▇▇ Junk ▇▇▇      ▇▇▇▇       ▇▇▇         │
   │  hatched   │ Downtime outline │  solid orange on the Timeline            │
   └────────────┴──────────────────┴──────────────────────────────────────────┘
   Junk total = Tail + everything after.  Chill Credit spends both.
```

- **Junk total, Screen time, Session profile, App usage** count every second of the logical day, Tail included.
- **Chill Credit:** +15 min per focus hour, minus Junk outside the Free block (00:00–02:00). It can go negative. It reads the same clipped minutes as the stats: a session or a Junk use across 04:00 is split between the two days, never counted whole on both (or on the day it started).
- **First-Junk Impact (14D):** each dot is one day. x = minutes from waking to the first Junk, y = that day's Junk total. Sleepless days are hollow and left out of the averages. The stat line appears once there are at least 5 days on each side of +2h.

## 6a. Focus needs evidence

```
 12:00 PriceLabs ─────────────────────── 18:00      19:00 Vessify ──────── 22:00
   │▒▒▒▒▒▒ phone idle (off / screen off) ▒▒▒▒▒▒│       │▒▒▒ idle ▒▒▒│▇▇ YouTube
   └─ Unconfirmed: hatched green outline ───────┘       └ Unconfirmed ┘
      UNCONFIRMED · 12:00–18:00 · 6h   [Focus] [Partial] [Not focus]
        Focus     → solid green, 6h counts everywhere
        Partial 2h→ 12:00–14:00 green, the rest Off (outline)
        Not focus → Off (outline)
        no answer → Off: counts toward nothing
```

- **Focus** comes only from the live timer, logged sessions (past, Retro Focus) and answered windows. Every number reads the same list (`DayInput.focus`, built in `load.ts`): Timeline, FOCUS, Chill Credit, the verdict, quotas, streaks.
- **Overlaps count once.** A timer and a logged session over the same hour, or a Retro Focus log inside a session, are merged (`unionFocus`) when the list is built, so a minute is never focus twice.
- **Invariants** (`src/tracking/invariants.test.ts`, 300 random days): focus ≤ the day so far and ≤ the focus intervals' union; the Timeline's hours add up to the stats (Junk wins a minute that is also focus); credit = earned − the Junk counted outside the Free block.
- A **timer session** counts its worked minutes, placed from its start. A timer left paused all afternoon is its few minutes, not the afternoon. This was the 15 Oct green Timeline: the bars used start→end, the stat used worked minutes.
- **Unconfirmed window** (derived, never stored): no phone use inside a work block (`priceLabsBlock`, `vessifyCap`), after waking, minus sessions, at least `unconfirmedMinMin` (20) long. Downtime (the night) is never a window.
  - Not phone use here: glances under `glanceMaxMinutes`, time in Focus Protocol itself, and the system shell on the way (launcher, status bar, permission prompts). A long look at the lock screen still counts.
  - Asked once, whole: a stretch still going isn't shown until it ends. Picking the phone up ends it, even to open this app (so it can be answered there); so does the block ending. In hand over 5 minutes with nothing but this app open means it was put down with the screen on (dev builds keep it awake): the stretch then runs to now.
  - Days before `unconfirmedFromDay` (set by v17 to the day it ran, or the install day) ask nothing: the usage history imported at setup doesn't come back as questions. Answers on those days still count.
  - Answered time splits a stretch: answered 12:24–12:51 and the phone stayed down until 14:07, only 12:51–14:07 is asked.
- **Answers** are rows in `focus_confirmation` (append-only; Undo appends a reversal). The latest standing answer per window wins. A window whose edges moved after a sync keeps its answer if they overlap by 80% or more.
- An answered window's minutes are reduced by any session logged inside it later, so nothing counts twice.

**Day type** (`day_mark`, append-only, set by swiping the verdict card at the top of the Activity sheet: Judged · Sick day · Day off; swiping back undoes it). Both have no verdict and no debt (Chill Credit floors at 0), no Unconfirmed rows, and are left out of averages, Impact and the heatmap peak. They differ on habits (`pausedOn` in `src/habits/progress.ts`):
- **Sick day:** every habit is paused: quotas show paused, streaks pass over it without using the freeze, the weekly success rate leaves it out, no protocol is auto-checked or offered for recovery.
- **Day off** (a weekend, a holiday): only work is paused, i.e. focus habits and "No Junk until work is done". Every other habit counts as on a normal day: its quota, streak, success rate, and the bedtime protocol's auto-check and recovery.

After `suggestRestAfter` (15:00), a day with no focus and `suggestRestIdleMin` (4h) idle shows "Mark day off" once. (Leave and rest days from before v18 became days off.)

## 6b. Junk, the nudge and the phone-on check (5A)

Only Junk is judged; the phone being on means nothing.

- **Browsers** (`app_rule.is_browser`, Brave by default) are Junk only after `junkGraceMin` (3) continuous minutes. Then the whole session counts, from its start. Shorter ones are Other apps. A session is one app's uses under a minute apart, even with a quick detour in between.
- **Not Junk** (`junk_override`, append-only, undo = reversal) marks one session Neutral. First Junk moves to the next qualifying open.
- One classifier, `junkTest(input)` in `derive.ts`, decides Junk for every number.

```
 phone (Kotlin, no JS needed)                       app (JS)
 FirstJunkService ── every 10s, screen on only ──▶  WatcherBridge / background sync push:
   app in front (ForegroundTracker)                   rules: Junk apps, browsers, grace,
   SlipRule.decide ◀── same rule, same cases ──▶      Free block, wake target, thresholds
     wait │ earned (silent) │ slip ─▶ nudge          today: wake, focus, day type, decided
   idles after deciding, until the next day          Not Junk taps ─▶ junk_override
```

- **Nudge:** once a day, only on a Slip. Never on Tail, in the Free block, during a call, or on a sick day or a day off. A browser nudges at the grace mark.
  - Text: "FIRST JUNK · Instagram · 13:40 · 20m focus", with Open and Not Junk.
  - If JS hasn't run since the day began, the watcher works out waking itself (`WakeRule.kt`, the same rule as §3: longest idle stretch, events from about 20:00 the evening before). It recomputes at most every 5 minutes until the wake settles. While the night isn't over (pending), it assumes the wake target and judges nothing before it.
- **Parity:** `src/tracking/slip-rule.ts` and `SlipRule.kt`, and `wakeFor` and `WakeRule.kt`, are checked against the same `modules/usage-tracker/slip-cases.json` (sections `wouldSlip`, `nudgeDecision`, `wake`).
- **Not Junk on the nudge** with the app closed waits in a list on the phone. JS reads it, saves each tap as a `junk_override`, then acknowledges what it saved. Taps that arrive meanwhile stay, and a failure halfway loses nothing.
- **Battery:** the watcher reuses one event object per poll, caches its config (refreshed when JS pushes a new one), and counts polls in memory (saved every 30, logged in debug builds).
- **Phone-on check** (`phone_on_check`, append-only) records:
  - the reason (or null, if skipped);
  - what was done: session, not_junk or continue;
  - focus before, and quotas done.
- **Protocol:** "No Junk until work is done" (auto_check `no_junk_until_work`) is kept on Earned or Clean, missed on a Slip, and skipped on marked days.

## 7. Auto-checked habits

| Habit | Kept | Missed | Decided |
|---|---|---|---|
| **Phone off by bedtime** (04:00) | The night (as found in §3) began by bedtime | The night began later, or the phone was really used (not glanced at) after bedtime | From bedtime on |
| **No Junk until work is done** | First Junk was Earned, or no Junk all day | First Junk was a Slip | As soon as it's known; a clean day at 04:00 |

Auto-marks only go on untouched days, on or after the habit's creation day. A manual mark always wins. The write is one statement (`INSERT … WHERE NOT EXISTS`), so even the background task's connection can't slip an auto-mark in next to a tap.

**Mess-up recovery** (5B): a missed protocol (an auto-marked Slip, past bedtime, or marked missed by hand) can be repaired from its Protocols row, or the day after from Today ("MISSED · <protocol>" + Repair). The damage line is derived (`src/journal/recovery.ts`):
- No Junk until work: the Slip's time and app, and that day's Junk.
- Phone off by bedtime: how long the phone stayed in use past bedtime (until the next night began, or the last use), and the Junk in it.
- Anything else: the day's Junk.

The saved Problem (`journal_entry`, source `recovery`) carries the causes and the fix. A missed protocol stops showing on Today once its Problem exists. Nothing is offered for a protocol the day paused (any on a sick day, the work one on a day off).

**Weekly review** (5D, `src/review/week.ts`):
- **Success rate:** growth quotas and protocols kept, of those scheduled. Days after today aren't judged, and today only once it's kept. A "3 times a week" habit counts its target once the week is over, and until then only what's done. A habit's paused days are left out (every habit on a sick day, work habits on a day off).
- **Quotas over time:** each day is judged by the quota in force that day. `habit_quota_change` (append-only) holds every change from its day on: editing a habit writes one from today, and the review's NEXT WEEK writes one from next week's first day.
- **Week stats** come from the same day stats as the Activity sheet.

**Retro Focus** ("Phone off until 13:40 · log focus before it") is offered at wake time. It isn't offered once First Junk is decided, once any focus overlaps the night, or after "Skip today".

## 8. Settings

All of these are in `settings` (shown on the Settings screen).

| Setting | Default | Meaning |
|---|---|---|
| `dayBoundaryHour` | 4 | Logical day starts at 04:00 |
| `overnightMinMinutes` | 180 | Idle this long (overlapping the window) = a night |
| `glanceMaxMinutes` | 2 | Use shorter than this doesn't end the night |
| `sleepWindow` | 00:00–08:00 | The night must overlap this window |
| `wakeTarget` | 11:00 | Assumed wake on a sleepless day |
| `earnedAfterWakeMin` | 120 | No focus logged: Junk is earned from wake + this |
| `focusMinutesBeforeChill` | 60 | Focus before first Junk needed to earn it |
| `chillCreditPerFocusHour` | 15 | Credit per focus hour |
| `freeBlock` | 00:00–02:00 | Junk here costs no credit |
| `bedtimeProtocol` | 04:00 | "Phone off by" time |
| `priceLabsBlock` · `vessifyCap` | 12:00–18:00 · 19:00–22:00 | Work blocks: idle time inside them is Unconfirmed |
| `unconfirmedMinMin` | 20 | Shortest Unconfirmed window |
| `unconfirmedFromDay` | install day | No Unconfirmed rows for days before it |
| `suggestRestAfter` · `suggestRestIdleMin` | 15:00 · 240 | When "Mark day off" is suggested |
| `junkGraceMin` | 3 | Browser minutes before a session is Junk |
| `firstJunkPollSec` | 10 | Watcher look interval, screen on only |
| `phoneOnCheckEnabled` | true | Nudge and phone-on check |
| `phoneOnReplacements` | groggy→wake routine, habit→walk, bored→session, real→Not Junk | What the check offers |

## 9. Worked cases

These are all in `src/tracking/derive.test.ts`.

| Night | Wake | First Junk | Verdict (no focus) |
|---|---|---|---|
| Use until 03:40, off 03:50 → on 11:20 | 11:20 | first Junk after 11:20 | Earned from 13:20 |
| Bed 23:30, up 09:00 | 09:00 | after 09:00 | Earned from 11:00 |
| Asleep 00:30, 5-min YouTube at 04:15, asleep again till 10:00 | 10:00 (longest) | 15:00; the 04:15 check is Tail | Earned |
| 90-second Instagram at 04:30 mid-night | unchanged | not it; it's Tail | – |
| Up 05:00–06:30, asleep till 11:00, Junk at 05:00 and 13:30 | 05:00 at 06:00 → **11:00** once settled | 05:00 → **13:30** | Slip → **Earned** |
| On the phone all night | sleepless (wake target 11:00) | first Junk after 04:00 | Slip if before 13:00 |
| Up at 14:00, Junk at 15:00 | 14:00 | 15:00 | **Slip** (+1h) |
| No events at all | – | – | No data |

## 9a. Day math

`timestampAt` (and so `dayWindow`) handles DST: a time that happens twice is its first occurrence, and a time the clocks skip is the moment just after the jump (like `java.time` on the watcher's side). `src/day-math.test.ts` checks a year in six zones, including 30- and 45-minute offsets and boundaries 04:00, 02:00 and 00:00: day windows tile with no gap or overlap, and `dayOf` agrees with them at every edge.

## 10. Why it's fast

```
 useDbQuery cache ──▶ same arrays for Today and the sheet (keyed by query + day)
       │                 reused until a write to their tables (topics) or app foreground
       ▼
 deriveHistory (WeakMap on those arrays) ──▶ 14 days of stats, averages, heatmap rows: once
 averageSoFar  ──▶ "vs avg" baselines: at most once a minute
 lockWake      ──▶ today's settled wake: found once
 useAppNames   ──▶ one icon-free name list shared by every screen
 charts        ──▶ start at a known width (no blank first frame); shapes of one colour
                   are one SVG path (heatmap: ~12 views instead of 192)
 deriveToday   ──▶ today's report once a minute, the same object for Today and the sheet
 snapshot      ──▶ Today's card data saved to a file; next launch draws it on frame one,
                   fresh numbers roll in when SQLite answers (src/tracking/snapshot.ts)
 sheet         ──▶ verdict, tiles, Timeline render at once; the rest after the sheet is up
                   (skeleton blocks until then, same positions, no layout shift)
 stable inputs ──▶ a reload hands back the same event arrays (and app tags) when nothing in
                   them changed, and a finished day's `now` stops at its end, so every cache
                   keyed on them hits; each earlier day's stats are memoised (deriveDay)
 answers       ──▶ shown at once from a shared store (stamp → fold → Undo), written in the
                   background; screens reload once, ~1s after the last answer
 settings      ──▶ one object until a setting really changes (sync bookkeeping doesn't count),
                   so every cache keyed on it survives checks, syncs and answers
 topics        ──▶ every query names what it reads; a write reloads only those. Back in the
                   app, everything reloads only if another connection wrote (data_version)
 taps          ──▶ habit checks / counts / protocol marks, Pause / Resume and app tags show
                   before the write returns (src/habits/optimistic.ts); the reload confirms
 sync          ──▶ auto-checks load only unmarked days; no re-sync within 60s of the last
 launch        ──▶ default settings and tags in one statement each; backup after launch
```

Dev builds warn in the console when a query takes over 150ms or a derivation over 30ms.

`bun scripts/bench.ts [--heavy]` seeds 90 days (about 25k phone events, or 87k with `--heavy`) and times every load and derivation the screens run against those budgets. `timestampAt` is memoised: it's pure and asked for the same day windows over and over.

**Code map**
- `src/tracking/derive.ts`: night, wake, First Junk, credit, auto-checks.
- `src/tracking/focus.ts`: Unconfirmed windows, answers, confirmed focus, day type.
- `src/tracking/slip-rule.ts`, `watcher*.ts`: the Slip rule shared with the native watcher, and the bridge.
- `modules/usage-tracker/android/…`: FirstJunkService, SlipRule.kt, the nudge.
- `src/tracking/report.ts`: day stats, hour bars, Impact, heatmap, apps.
- `src/tracking/use-day-report.ts`: wiring and caches.
- `src/tracking/load.ts`: which events each day reads, and the one focus list.
- `src/journal/`: journal entries and derived data drops; recovery damage.
- `src/review/week.ts`: success rate, week stats, the one change.
- `src/db/use-db-query.ts`: the shared query cache.
