# Focus Protocol

A local-first habit and focus tracker for Android, with a companion Mac app. It watches how the
phone is actually used, marks the moment the day's first distracting app opens, checks whether
real work came before it, and blocks the sites and apps you choose outside one window a day.

No account, no backend, no analytics. Everything lives in SQLite on the phone; the Mac syncs with
it over the home Wi-Fi.

<p>
  <img src="docs/screenshots/today.png" width="24%" alt="Today: First Junk, the day's timeline and stats" />
  <img src="docs/screenshots/activity.png" width="24%" alt="Activity sheet: the verdict and where the time went" />
  <img src="docs/screenshots/habits.png" width="24%" alt="Habits: routines, quotas and protocols" />
  <img src="docs/screenshots/review.png" width="24%" alt="Review: one week at a time" />
</p>

> Screenshots run on mock data (the app's demo scenarios), not a real day.

## Why

Most screen-time apps count minutes. What I wanted to know was simpler: **did I do the work before
I opened YouTube?** Focus Protocol makes that one question the centre of the day and keeps
everything else (habits, sessions, the weekly review) around it. The rules are strict on purpose:
focus only counts with evidence, and a day nobody judged stays *Unknown* rather than being marked
a Slip.

## What it does

- **First Junk.** Every app is tagged Growth, Neutral or Junk. The first Junk open after waking is
  the day's marker. It's **Earned** with 60 minutes of focus before it (or, with no focus, 2+ hours
  after waking). Otherwise it's a would-be **Slip**, which you answer with a reason: DID WORK
  FIRST, GROGGY, BORED or NOT JUNK.
- **Waking, not midnight.** The day runs 04:00 → 04:00, and waking is found from the longest idle
  stretch overnight. Junk before waking is the night's "Tail" and never counts.
- **Focus needs evidence.** Timer sessions, logged sessions and answered work-block windows count.
  Nothing else does.
- **Today:** First Junk, an hourly timeline, today's numbers against the 7-day average, one row per
  habit, and what's up next.
- **Activity** (tap the card): the verdict, the stat tiles, the timeline, any windows still to
  answer, and app usage.
- **Habits:** routines, growth quotas and protocols. Sick days and days off pause the right ones.
- **Review:** one week at a time: totals, a dot per day per habit, the 7-day trend, a Junk
  heatmap, the First Junk impact over 14 days, and a profile of your sessions.
- **Journal:** rules, learnings, data drops, problems and purpose. Entries are never edited, only
  added.
- **Review with Claude:** export a date range as one markdown file, talk it through with Claude,
  then paste the reply back. The reply is a single fenced `focus-import v1` JSON block (new rules,
  learnings, habits, quota changes). You tick what to keep, and anything malformed rejects the
  whole reply, so nothing is half-applied.
- **Blocking:** listed sites (in every browser, subdomains and paths like `youtube.com/shorts`
  included) and listed apps are blocked outside one open window a day. Loosening the rules takes 24
  hours to apply; tightening them is instant. Passes give a deliberate way out: a quick one after a
  60-second wait (3 a week), or one planned a day ahead for travel.
- **Mac app:** the same screens in a menu-bar app, with its own tracking of apps and browser sites,
  its own blocking, and two-way sync with the phone.
- **PageOS pages:** pages read in [PageOS](https://github.com/tusharchawre/page-os), my EPUB
  reader, are added to one count habit (Settings › PageOS), about a paperback page each, on the
  phone and the Mac. Logging physical books by hand works as before. Focus Protocol also carries
  PageOS's library (books, positions, highlights) between the phone and the Mac.

<p>
  <img src="docs/screenshots/session.png" width="24%" alt="A focus session in progress" />
  <img src="docs/screenshots/blocking.png" width="24%" alt="Blocking: sites, apps and the open window" />
  <img src="docs/screenshots/review-week.png" width="24%" alt="Review: Junk heatmap, First Junk impact, session profile" />
  <img src="docs/screenshots/today-rows.png" width="24%" alt="Today: habit rows and Up next" />
</p>

## How it works

```mermaid
flowchart LR
  subgraph Phone["Android phone"]
    US["UsageStats events<br/>(Kotlin module)"] --> DB[("SQLite<br/>append-only events")]
    UI["Screens<br/>(Expo Router)"] -->|habit logs, answers,<br/>sessions| DB
    DB --> D["derive.ts / report.ts<br/>pure functions"] --> UI
    VPN["BlockerVpn<br/>DNS-only local VPN"] -.->|block page on<br/>127.0.0.1| UI
  end
  subgraph Mac["Mac"]
    SW["Swift menu-bar app<br/>(WKWebView)"] --> SRV["Bun server<br/>bun:sqlite"]
    SRV --> MDB[("SQLite")]
  end
  DB <-->|"Wi-Fi sync<br/>QR pairing + token"| SRV
```

### Data: store events, derive everything else

The database holds what happened (app opened, screen off, habit checked, session logged) and
nothing it could work out. Raw event tables are append-only, enforced by SQLite triggers. Scores,
streaks, verdicts and success rates are computed when a screen reads them, so a rule change applies
to every past day at once and nothing can drift out of sync. Schema changes go through numbered
migrations in `src/db/` (21 so far), and `scripts/check-migrations.ts` checks them.

### Tracking pipeline

The Kotlin module reads Android's UsageStats history, so nothing has to watch the phone live. On
app open, on return to the foreground, when the day rolls over and every 3 hours in the background,
new events are copied into SQLite. Each day then loads its events from about 20:00 the evening
before, so a night that started before midnight is seen whole. Pure functions turn those events
into the night, the wake time, First Junk with its reason, the verdict and the stats. Because
they're pure functions of events and `now`, every rule is covered by `bun test`, including a table
of worked Slip cases (`src/tracking/slip-cases.json`). The full rules are in
[docs/how-tracking-works.md](docs/how-tracking-works.md).

### Blocker without Accessibility

Most Android blockers use an Accessibility service, which some payment apps (GPay among them)
refuse to run alongside. Focus Protocol blocks with a **local, DNS-only, per-app VPN** instead.
Only the browsers and the blocked apps go through it, and only for name lookups:

- A blocked app gets no internet.
- A blocked site's lookup is answered with the phone itself, and a tiny server inside the app
  (`127.0.0.1:47213`) serves the block page in that browser: "youtube.com is blocked · Opens in
  8h 20m".
- The open window runs on network time, so changing the clock doesn't open it.
- The matching rules exist twice, in Kotlin (`BlockRules.kt`) and TypeScript
  (`src/blocker/model.ts`). Both run against the same test cases (`src/blocker/cases.json`), so
  they can't disagree.
- Private sites are stored only as a one-way fingerprint and never shown.

### Mac app and sync

The Mac app is a small Swift menu-bar app that keeps a **Bun server** running and shows the app's
own **web build** in a WKWebView, so both platforms run the same screens and logic. On the Mac,
expo-sqlite is swapped for a remote adapter (`src/db/remote-sqlite.tsx`) that sends SQL to the
server's `bun:sqlite`.

Sync is peer-to-peer over the LAN, with no cloud. The phone pairs by scanning a QR code, and every
request carries the pairing token.

- SQLite triggers log every change to the synced tables in `sync_change`.
- One run pulls the Mac's changes, then pushes the phone's, in batches. Each batch is one
  transaction that records how far it got.
- Append-only tables merge as a union. Editable tables keep the newest write, and deletes travel
  as tombstones.
- Rows created on the Mac get ids from 10¹² up, so the two devices never hand out the same id.
- The same `collect` / `apply` code (`src/sync/changes.ts`) runs on both sides.
- **PageOS** rides the same link (`src/sync/reading.ts`): its rows sync in `reading_*` tables
  (timed by when each row changed on its device, so the newer edit wins). On the phone a Kotlin
  bridge reads PageOS's content provider and moves book files to and from the Mac; on the Mac,
  PageOS talks to the server on the loopback (`/api/reading/*`). Each new reading session adds
  its pages to the chosen habit once, as an `auto` log on the device it happened on.

### Fast on a cheap phone

Every query names the tables ("topics") it reads, so a write reloads only the screens that depend
on it. Derived reports are cached per day and per week, a snapshot of Today's card draws on the
first frame, and taps update the screen before the write returns. `bun scripts/bench.ts` seeds 90
days (about 25k events) and fails if any load or derivation goes over its time budget.

## Tech stack

| | |
|---|---|
| App | Expo SDK 57, React Native 0.86, React 19 (React Compiler), TypeScript strict, Expo Router |
| Storage | expo-sqlite (phone), bun:sqlite (Mac) |
| UI | Reanimated, react-native-svg for every chart, Instrument Serif / Sans |
| Native | Kotlin Expo module (`modules/usage-tracker`): UsageStats, VPN blocker, block-page server, PageOS bridge |
| Mac | Swift menu-bar app + Bun server compiled to one binary |
| Tooling | Bun (package manager, tests, scripts), ESLint, EAS Build and EAS Update |

## Project layout

```
src/
  app/          screens (Expo Router): tabs, sheets, settings, blocking
  tracking/     events → wake, First Junk, stats (derive.ts, report.ts, focus.ts)
  habits/       habit progress, quotas, optimistic updates
  review/       the weekly report and its caching
  journal/      journal entries and data drops
  claude/       export to markdown, the focus-import v1 reader and apply
  blocker/      blocking rules, windows, passes
  sync/         phone ↔ Mac change log, batches, wire format; PageOS reading sync
  db/           schema, migrations, repos, backups
  ui/           design tokens and shared components
modules/usage-tracker/   Kotlin: UsageStats, BlockerVpn, TcpRelay, BlockPageServer, PageosBridge
mac/                     Swift app, Bun server, Mac activity watcher
scripts/                 bench, migration and database checks, icon rendering
docs/                    how tracking works, screenshots
design/                  the original screen mockups
```

## Run it

```bash
bun install
bunx expo start            # Expo Go; on iOS / web, mock tracking from Settings › UI kit
bun run test               # unit tests (bun test)
bun run typecheck
bunx expo lint
bun scripts/bench.ts       # performance budgets on 90 seeded days
```

Real tracking and blocking need Android (Usage access and the VPN permission). On iOS and in Expo
Go, mock scenarios stand in: Settings › UI kit › Seed demo data, then pick a scenario.

**Android build:** `bunx eas-cli build -p android --profile preview` makes an installable APK. Add `--local` to build on your own machine with the same EAS signing key, then `adb install -r` it (an update keeps the app's data).
JS-only changes ship over the air with `bunx eas-cli update --channel preview`. Updates are
matched to builds by app version, so native changes need a version bump and a new APK.

**Mac app:** `bun mac/build-app.ts --install` builds the web bundle, compiles the server and
installs `Focus Protocol.app` in `~/Applications`.

## How it was built

I designed it and built it with [Claude Code](https://claude.com/claude-code): I wrote the
product spec, the rules and the screen designs, and worked through each phase with the agent.
I use the app on my own phone every day.

## License

[MIT](LICENSE)
