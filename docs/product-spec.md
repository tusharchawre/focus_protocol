# Focus Protocol — Product Spec

Oct 12, 2026 · @Tushar Vijay Chawre

## Overview

Focus Protocol is a personal, local-first app that tracks how I actually spend my day across phone and Mac, checks it against my plan, and helps the system improve week by week. It is built for one user (me), runs on Android first, and keeps all data and AI on my own devices.

**The problem it solves:** content consumption (mostly YouTube in Brave) eats work time and pushes work to late nights. Habits like reading, music and the AI course get skipped on random days. Mornings are the weakest point: grogginess leads to grabbing the phone.

**What it does, in one line each:**

- Tracks phone-off time automatically, and when the phone first comes on each day
- Tracks app and site usage on phone and Mac, and judges it against the plan
- Runs timed sessions (reading, music, AI course, think hour) with my own activities and tags
- Holds all habits: growth habits, care routines (multivitamin, skin and hair care), and auto-checked protocols
- Plans the week into a dedicated Google Calendar, then compares plan vs reality
- Keeps an Attack Mode-style journal, with a local LLM spotting patterns
- Runs a weekly review that suggests one change to the system

**Principles** (from Attack Mode and my own protocol notes):

1. **System over motivation.** Show up under a system, then evolve it with data. Early systems fail around 80% of the time, and that is expected.
2. **Repeatable, not heroic.** Daily quotas have a cap. Consistency means doing what the system asks, not binging.
3. **Score inputs, not outcomes.** Sessions done and protocols kept count; results are not scored.
4. **Repair, it's okay, fix.** A miss triggers a recovery flow, not shame. Streaks survive with freeze days.
5. **Awareness before blocking.** Ask what I'm feeling at the moment of the urge, log it, offer a replacement.
6. **Light gamification.** XP and levels show competence. They are never the reason to show up.
7. **Private by default.** No backend, no cloud AI, no API costs.

## Core loop

The app runs one weekly loop: plan on Sunday, act and get tracked through the week, review, then change one thing in the system.

&#91;embedded content: core loop · 5 steps + recovery\]

A missed protocol never breaks the loop: it sends me through recovery and straight back into acting. Each Evolve step feeds the next Sunday's plan.

## Daily rhythm and free time

The app runs on my real day: awake 11 AM to 4 AM, with a protected two-hour free block every night. Pleasure is planned into the system rather than squeezed out.

| Time | Block | Tag |
| --- | --- | --- |
| 11 AM–12 PM | Wake-up routine, no phone | Routine |
| 12–6 PM | PriceLabs | Focus |
| 6–7 PM | Break, food, gym | Body |
| 7–10 PM | Vessify, capped | Focus |
| 10 PM–12 AM | Music or AI course | Growth |
| 12–2 AM | Free: games, YouTube, anything | Free |
| 2–4 AM | Wind down, read, night routine, phone off by 4 | Routine |

**How the system treats it**

- **The day boundary is 4 AM, not midnight.** A day runs 11 AM to 4 AM, so late-night time counts toward the right day and streaks don't break at 12.
- **Free is a real block type** on the Protocol calendar. Entertainment inside it is never off-task, never spends chill credit, and never triggers a check.
- **Free has an end.** A gentle nudge 10 minutes before 2 AM; time past it is logged as overrun, not a slip.
- **Chill credit only applies outside Free blocks**, for breaks during the work day.
- **Bedtime protocol = phone off by 4 AM.** It replaces "phone off by 12 AM" everywhere in this spec.
- **Vessify gets a hard cap** (7–10 PM by default); a session past the cap shows as overtime in the weekly review.
- **One off day a week:** nothing is tracked or scored; streaks pause.
- **Weekly review adds two stats:** free time actually taken (target \~14h) and sleep-time consistency (phone-off time spread across the week).

## Screens

The app has 10 screens; five sit in the bottom tab bar (Today, Habits, Plan, Journal, Review) and five open from flows. Mockups live on the Focus Protocol screens canvas.

### 1. Today (tab)

The home screen answers "how is today going?" in one glance.

- **Header:** date, day count of the system ("Day 14"), greeting, anchor statement, level badge.
- **First chill:** the time of the first entertainment use today (e.g. 1:40 PM); phone-on for calls, deliveries or hotspot is shown but not judged and how many focus blocks came before it. Marked *Earned* if work came first, *Slip* if not.
- **Day timeline bar:** phone off overnight, work, phone time, rest of day.
- **Chill credit widget:** minutes earned from focus (+15m per focus hour), spent by entertainment.
- **Wake-up routine widget:** progress through the morning stack (3/4).
- **Today's quotas:** pills per habit, green when done (Reading, Gym, Multivitamin) and grey with progress when not (Focus 2/3, AI course 30/60m).
- **Next block card:** next event from the Protocol calendar with a Start button that opens a session.

### 2. Habits (tab)

Every habit, grouped by how it runs.

- Filter chips: All, Growth, Maintenance.
- **Wake-up routine:** a checklist (water, multivitamin, face wash + skin care, 10-min walk without phone).
- **Growth:** reading, AI course, music, gym, each with streak or weekly count.
- **Protocols:** auto-checked rules such as "phone stays off until work is done" and "phone off by 12 AM", shown as kept or missed.
- **Night routine:** hair care, skin care, phone off.
- Plus button opens Add habit.

### 3. Add habit

Creates any habit in under 30 seconds.

- Name.
- Type: Check, Timed, Count, Avoid.
- Counts as: Growth (adds to score and pillar) or Maintenance (streak only).
- Routine: Wake-up, Night, None, or a new routine.
- When / then line (implementation intention), e.g. "After my glass of water, I take the multivitamin".
- Schedule: days of the week, or X times a week.

### 4. Live session

Opens from Start or a quick-start button.

- Activity chips (Reading, Music, AI course, Think hour), all user-defined.
- Tags per activity, user-defined (Music: Write raps, Make a beat, Theory, + Add tag).
- Optional one-line goal ("finish the second verse").
- Big timer, quota progress, minutes left.
- **Staying on it:** phone state, Mac on-task apps (e.g. FL Studio 94%), and off-task time (Brave YouTube 2m).
- Pause, or End + rate (energy 1 to 5 and one line on what got done).

### 5. Phone-on check

Fires when the phone turns on before the day's work quotas are done. Android cannot open a full screen on boot, so it arrives as a notification that opens this screen.

- Shows time, quotas done, chill credit left.
- One-tap reason: Groggy/tired, Just habit, Bored, Something real. Saved as a data drop.
- A replacement matched to the reason. Groggy points to the wake-up routine.
- How often early phone-on happened this week and what it cost in Brave time.
- Actions: Start wake-up routine, or One real thing (5 min, then off).

### 6. Week planner (tab: Plan)

Sunday ritual that plans only the next week.

- **Deadlines first:** this week's deadlines, colour-coded by urgency.
- Day strip (Mon to Sun).
- Blocks for the chosen day, written to the Protocol calendar. Events from other calendars show dashed as "busy, not logged".
- Tray of quotas still to place (Reading 30m ×4, Music ×3, Think hour ×2), dragged onto days.

### 7. Plan vs reality

How planned blocks actually went.

- Today / Yesterday toggle.
- Headline: % of planned time on task, with change vs the same day last week.
- One bar per block: on task, off task, idle. Plus the block's rating or goal result.
- Off-task detail per block (e.g. Brave YouTube 26m on Mac).
- Time outside any block, especially after 11 PM.

### 8. Journal (tab)

The Attack Mode journal.

- Five types: Rules, Learnings, Data drops, Problems, Purpose.
- Data drops come in automatically from phone-on checks and session notes, or typed by hand.
- **Pattern spotted:** the local model proposes a learning from recent data drops. I save it as a Learning or mark it Not true.

### 9. Mess-up recovery

Opens when a protocol is missed.

- Shows what was missed and the damage ("phone on until 12:40 AM, 40m in Brave").
- My own script, written once and shown every time.
- Three steps: Accept the damage, Repair (what caused it), Fix (one change, checked against: long-term, doable tomorrow, satisfying).
- Freeze day keeps the streak; hitting it the next day earns comeback XP.
- Saves to the Problems journal.

### 10. Weekly review (tab: Review)

Sunday, before planning.

- System success rate per week, as a line from week 1.
- Key weekly stats: phone off before work, wake-up routine, music hours, Brave on phone.
- **One change for next week:** a suggestion from the local model based on the week's data, with Apply to plan or Skip.

## Habit engine

Every trackable thing is a habit with a type, a category, an optional routine and a schedule. Sessions, care routines and protocols all run on this one model.

**Types**

| Type | How it's completed | Examples |
| --- | --- | --- |
| Check | One tap | Multivitamin, skin care, hair care, water |
| Timed | A session reaches its quota | Reading 30m, AI course 60m, Music 45m |
| Count | A number reaches its target | Pages read, beats made, verses written |
| Avoid | Auto-checked from tracking data | Phone off until work is done, phone off by 12 AM |

**Categories**

- **Growth:** counts toward the daily score, XP and a pillar (Intelligent, Muscular, Rich, Craft).
- **Maintenance:** streak only. Keeps ten small care check-offs from inflating the score.

**Routines** are ordered stacks shown as one checklist.

- *Wake-up routine:* water, multivitamin, face wash + skin care, 10-min walk without phone. It doubles as the replacement for the morning phone grab.
- *Night routine:* hair care, skin care, phone off.
- New routines can be created from Add habit.

**Schedules:** specific days of the week, or X times a week. Weekly targets show as "4 of 5 this week" instead of a daily streak.

**When / then:** each habit can carry an implementation intention that shows as its reminder text.

**Activities and tags:** timed habits have user-defined activities and tags (Music: Write raps, Make a beat, Theory). Tags can become skill nodes later if structured learning is wanted.

**Quota cap:** a timed quota stops earning XP once met, so the system rewards repeatable effort, not binges.

## Tracking and data sources

Three automatic sources feed the app: Android usage events, a small Mac watcher, and one dedicated Google Calendar. Everything else is a tap in the app.

| Source | What it captures | How | Platform |
| --- | --- | --- | --- |
| Android shutdown / startup events | Phone-off windows, first phone-on time | UsageStatsManager `DEVICE_SHUTDOWN` / `DEVICE_STARTUP` events, read after the fact | Android only |
| Android app usage | Time per app, opens, first unlock | UsageStatsManager with the usage-access permission | Android only |
| Mac watcher | Frontmost app + window title every \~5 s; active tab URL in Brave | Background task in the Tauri app: macOS Accessibility API for titles, AppleScript for Brave's URL (one-time Automation permission) | macOS |
| Protocol calendar | Planned blocks, their goal and tag | `expo-calendar` reads and writes the Google calendar already synced to the phone; no OAuth, no backend | Android and iOS |
| In-app input | Sessions, check-offs, ratings, reasons, journal | Taps and short text | All |

**Classification rules**

- Every app or domain is tagged once: Growth, Neutral or Junk.
- **Brave on the phone = entertainment.** No URL tracking on the phone.
- On the Mac, Brave is split by tab title or URL (YouTube vs GitHub). No browser extension.
- **Context beats the app:** Brave YouTube inside a focus block is off-task; FL Studio inside a music session is on-task.
- Later: the local LLM can label YouTube titles as learning vs entertainment.

**Calendar rules**

- The app owns one calendar called Protocol on one Google account. Only its events are logged.
- Blocker events on the other 3 to 4 accounts are ignored; the planner shows them dashed as busy.
- An event description can carry a tag and goal, e.g. `#focus goal: finish UBA PR`.

**iPhone later:** sessions, habits, calendar, journal and reviews work. Phone-off times and per-app usage do not, because iOS only lets an app display Screen Time data, not read it.

## Scoring and gamification

The score rewards showing up under the system; XP and streaks show competence and are kept deliberately light. Attack Mode's notes warn that tangible rewards undermine intrinsic motivation, so nothing here is a prize.

**System success rate:** share of the week's scheduled growth quotas and protocols that were kept. It is expected to start near 20% and climb. It is the headline on the weekly review.

**Chill credit:** each focus hour earns 15 minutes of entertainment credit. Brave and other junk time spends it. A negative balance shows in orange. Credit is shown, never enforced.

**What counts as a focus block:** a Focus session (started from a Protocol calendar block or by hand) that runs at least 45 minutes and stays at least 70% on task, measured by the Mac watcher and phone usage. Both thresholds are settings. A planned block that never got a session does not count.

**Judging phone-on fairly:** the app judges what the phone is used for, not whether it is on.

- **Utility use is never a slip:** calls, messages, and Wi-Fi hotspot during a power cut. Android exposes call state and hotspot (tethering) state, so these are marked utility automatically.
- **The slip is the first entertainment use** (Brave, Instagram, YouTube, games) before the work quotas are done. That time drives the First chill widget and the phone-on check.
- **The day starts at waking, not 4 AM.** Waking is the end of the longest idle stretch (3h+, glances under 2 min ignored, phone off counts as idle) that overlaps 00:00–08:00. Junk between 4 AM and waking is last night's **Tail**: counted in Junk totals and Chill credit, never the first Junk, never a Slip. With no such stretch the day is **Sleepless**: the first Junk after 4 AM counts and the wake target (11:00) stands in for waking. With no focus logged, the first Junk is Earned from +2h after waking. All thresholds are settings.
- **Expecting a call:** one tap on "Waiting for a call/delivery" puts the phone in utility mode for 2 hours; entertainment apps still count if opened.
- The phone-on check fires on the first entertainment open, not on boot, so hotspot and calls never trigger it.

**XP and levels**

- Growth habits and sessions earn XP into their pillar: Intelligent, Muscular, Rich, Craft.
- XP stops at the quota cap for the day.
- Maintenance habits earn no XP, only streaks.

**Streaks**

- Daily habits keep streaks; weekly habits show "X of Y this week".
- **Freeze day:** one missed day per week keeps the streak alive.
- **Comeback XP:** hitting a habit the day after a miss earns a bonus.

**Daily quests** (later): a short set like "phone off by midnight + 30 min reading + wake-up routine".

**What's never scored:** outcomes (PR merged, song finished), hours beyond the quota, and Maintenance check-offs.

## Local LLM features

All AI runs on my own hardware with no API costs: a small model on the phone for quick reads, and Ollama on the M4 Mac for anything heavier. The rule is that code computes every number and the model only interprets numbers it is given.

| Feature | Where it shows | Runs on | Input |
| --- | --- | --- | --- |
| Pattern spotter | Journal: "Pattern spotted" card | Mac (Ollama) | Last 3 weeks of data drops, phone-on reasons, session ratings |
| One change for next week | Weekly review | Mac (Ollama) | The week's computed stats + plan vs reality per block |
| Daily summary | Today, evening | Phone (llama.rn, 1 to 3B model) | Today's computed stats |
| YouTube title labelling | Plan vs reality, Mac usage | Mac (Ollama) | Tab titles from the Mac watcher |
| Ask my data | Chat (later) | Mac (Ollama) | SQL results from the local database |

**Guardrails**

- Suggestions are proposals. Nothing is saved as a Learning or applied to the plan without a tap.
- Every suggestion shows what it was drawn from ("from 11 data drops over 3 weeks").
- When the phone is away from the Mac, Mac-only features wait until the next sync.

**Reuse:** the existing Local LLM project (Tauri + Ollama, memory and vector search done, a planned Pattern Spotter phase) becomes the Mac side of this app instead of a separate build.

## Architecture and tech stack

The phone app is the daily interface and the Mac is the hub: it runs the watcher, the big model and the long-term store, and the phone syncs to it over home Wi-Fi. There is no cloud backend.

&#91;embedded content: architecture · phone + Mac hub\]

The phone owns the calendar and its own tracking; the Mac holds the full history and does the heavy AI work.

| Layer | Choice | Why |
| --- | --- | --- |
| Phone app | React Native with Expo (dev build, not Expo Go) | Fast to build, reviewable code, iPhone later |
| Native bridge | One Kotlin Expo module (\~150 lines) | Usage events, shutdown/startup events, boot notification |
| Phone storage | SQLite (expo-sqlite or op-sqlite) | Local-first, queryable |
| Calendar | expo-calendar | Reads and writes the Protocol calendar on-device |
| Charts | React Native Skia or Victory Native | Smooth line and bar charts |
| On-phone LLM | llama.rn (llama.cpp) with a 1 to 3B quantized model | Offline daily summary |
| Mac app | Existing Tauri + React Local LLM app | Already has chat, memory, vector search |
| Mac watcher | Rust background task in Tauri (\~50 to 100 lines) | Frontmost app + window title, Brave URL via AppleScript |
| Mac LLM | Ollama on the M4 | Pattern spotter, weekly review, labelling |
| Sync | Phone pushes new rows to the Mac over local Wi-Fi when both are on | No cloud, no accounts |
| Backup | Export the SQLite file | Simple restore |

**Sync model:** append-only event rows with a device id and timestamp, so merging is a union with no conflicts. Edits to habits and settings use last-write-wins.

## Data model

Ten SQLite tables cover everything; raw events are append-only and every screen is a query over them.

| Table | Key fields | Notes |
| --- | --- | --- |
| `habit` | id, name, type (check/timed/count/avoid), category (growth/maintenance), pillar, routine\_id, schedule, quota, when\_then, archived | One row per habit |
| `routine` | id, name, order, trigger (wake-up/night/custom) | Ordered stacks of habits |
| `activity_tag` | id, habit\_id, name | User-defined tags (Write raps, Make a beat) |
| `habit_log` | id, habit\_id, date, value, source (tap/auto/session) | Check-offs, counts, auto-checks |
| `session` | id, habit\_id, tag\_id, goal, start, end, paused\_ms, energy (1 to 5), note, block\_id | Timed work |
| `device_event` | id, device, kind (shutdown/startup/unlock/app\_fg/app\_bg/window), app, title, url, ts | Raw tracking from phone and Mac |
| `app_rule` | id, app\_or\_domain, class (growth/neutral/junk), context\_override | Tags for classification |
| `block` | id, calendar\_event\_id, start, end, tag, goal, rating, goal\_hit | Mirror of Protocol calendar events |
| `journal_entry` | id, type (rule/learning/data\_drop/problem/purpose), text, source, ts, suggested\_by\_llm, accepted | The Attack Mode journal |
| `phone_on_check` | id, ts, reason, action\_taken, quotas\_done | Feeds data drops and stats |

**Derived, not stored:** daily score, chill credit, streaks, system success rate and plan adherence are computed by queries so they never drift from the raw data.

## Design system

Black, quiet and polished: a pure black ground, grey cards with hairline borders, serif numbers, and colour used only for meaning. The palette follows the Fold app's feel; layouts are our own. The app is dark-only for now; light mode is on the roadmap under Later.

| Token | Value | Use |
| --- | --- | --- |
| Background | #000000 | Every screen |
| Card | #161616, border 1px #262626 | Widgets and lists |
| Chip / secondary | #1F1F1F, border 1px #333333 | Pills, secondary buttons |
| Text | #F5F5F5 | Primary text, selected chips (black text on it) |
| Muted text | #8E8E93 | Labels, captions |
| Good | #3DD26B (chip bg #0E2A17, text #5FE08A) | On task, done, streaks, charts |
| Off task / missed | #FF9F43 | Distraction time, missed protocols |
| Action | #5B9BF5 (soft bg #0F2140, text #7DB3FF) | Primary buttons, links, selected choice |
| Display font | Instrument Serif 400 | Headings, big numbers, timers |
| Body font | Instrument Sans 400 to 600 | Everything else |

**Rules**

- Card radius 24, chips and buttons fully rounded, touch targets at least 44 px.
- Small labels are uppercase with 1.2 px letter spacing.
- Units sit smaller and muted beside the number ("25m", "1:40 PM").
- Green and orange always come with a label, so colour is never the only signal.
- No emoji, gradients only on chart fills, motion kept to short fades and number ticks.

## Roadmap

v1 is the phone app alone and should take 2 to 3 weekends; the Mac hub and AI come after the basics prove useful for two weeks.

| Version | Scope | Done when |
| --- | --- | --- |
| v1 · Phone core | Habit engine + Habits and Add habit screens; sessions with activities and tags; phone-off and first phone-on tracking; app usage with Growth/Neutral/Junk tags; Today screen; local SQLite + export | I use it daily for 2 weeks without opening another tracker |
| v2 · Plan and reflect | Protocol calendar + week planner; plan vs reality (phone only); phone-on check notification; journal with 5 types; mess-up recovery; weekly review with stats; chill credit; streak freezes | First full Sunday review + plan cycle |
| v3 · Mac hub and AI | Mac watcher in the Tauri app; phone to Mac sync; Mac usage in plan vs reality and sessions; Ollama pattern spotter and "one change" suggestion; on-phone daily summary; YouTube title labelling | The weekly suggestion is right often enough to apply |
| Later | Daily quests; ask-my-data chat; home screen widget; iPhone build (manual tracking only); light mode (light palette designed first, then tokens split into light and dark, chosen by the system setting) | Pulled in when needed |

**v1 build order**

1. Expo dev build + SQLite schema
2. Habit engine + Habits / Add habit screens
3. Kotlin module: usage events, shutdown/startup events
4. Sessions screen
5. Today screen
6. Export / backup

## Risks and open questions

The biggest risk is the usual one for trackers: it gets abandoned after a few weeks, so v1 must be fast to open and need almost no manual input.

| Risk | Mitigation |
| --- | --- |
| Tracker fatigue, app dropped in weeks | Auto-tracking first; check-offs one tap; no daily journaling required |
| Shutdown events missing on some Android builds | Fall back to the gap between last screen-off and first unlock |
| Phone-on check is only a notification on Android | Make it a high-priority notification; open the check screen on first app open |
| Small phone model gives weak summaries | Keep numbers computed in code; heavy work runs on the Mac |
| Mac watcher misreads window titles | Brave URL via AppleScript as the source of truth for YouTube |
| Gamification becomes the goal | Quota cap, no XP for Maintenance, success rate as the headline |

**Open questions**

- [ ] Wake-up target is 11 AM; should a late wake shift the whole day's blocks or just shorten the morning?
- [ ] Should the phone-on check also fire when the phone is unlocked (not booted) before work is done?
- [ ] Chill credit: show only, or ever block Brave when the balance is negative?
- [ ] Which Google account owns the Protocol calendar?
- [ ] Exact pillars: keep Intelligent / Muscular / Rich / Craft, or rename?
