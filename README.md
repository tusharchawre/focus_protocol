# Focus Protocol

A personal habit and focus tracker for one Android phone. It records what happened, never blocks
anything: when the first distracting app of the day opened, whether work came first, where the
day's time went, and how the week's habits added up. No account, no backend; data lives in SQLite
on the phone.

<p>
  <img src="docs/screenshots/today.png" width="24%" />
  <img src="docs/screenshots/today-rows.png" width="24%" />
  <img src="docs/screenshots/activity.png" width="24%" />
  <img src="docs/screenshots/review.png" width="24%" />
</p>

## What it does

- **First Junk.** Apps are tagged Growth, Neutral or Junk. The first Junk open after waking is the
  day's marker. It's *Earned* with 60m of focus before it (or, with no focus, 2h+ after waking),
  otherwise a would-be Slip you answer with DID WORK FIRST / GROGGY / BORED / NOT JUNK.
  Unanswered stays *Unknown*, never a Slip by default.
- **Waking, not midnight.** The day runs 04:00 → 04:00; waking is found from the longest idle
  stretch overnight. Junk before waking is "Tail" and never counts as First Junk.
- **Focus needs evidence.** Timer sessions, logged sessions and answered idle work-block windows
  count; nothing else.
- **Today:** First Junk, an hourly Timeline, today's numbers vs the 7-day average, one row per
  habit (routines collapsed), Up next.
- **Activity** (tap the card): verdict, tiles, Timeline, unanswered windows, app usage.
- **Habits:** routines, growth quotas, protocols; sick days and days off pause the right ones.
- **Review:** one week at a time: totals, a dot per day per habit, the 7-day trend, Junk heatmap,
  First-Junk Impact (14 days), session profile.
- **Journal:** Rules, Learnings, Data drops, Problems, Purpose; append-only.
- **Claude review** (on Review): **Export** a range (7 days, 30, a week, custom) as one markdown
  file (Rules, habits, each day, the journal, and the reply format), talk it through with Claude,
  then **Import reply**: paste Claude's answer, tick what to keep, Apply. The reply is one fenced
  `focus-import v1` JSON block (learnings, rules, new habits, quota changes, archives); anything
  malformed rejects the whole reply, so nothing is half-applied.
- **Settings:** every tunable (work blocks, thresholds, day start, backups) is editable.

<p>
  <img src="docs/screenshots/habits.png" width="24%" />
  <img src="docs/screenshots/review-week.png" width="24%" />
</p>

## How it's built

Expo (SDK 57) + TypeScript, expo-router, expo-sqlite, Reanimated, react-native-svg. One Kotlin
module (`modules/usage-tracker`) reads Android UsageStats events, app labels and icons. Every
number is derived on read from append-only rows; nothing computed is stored.

- `src/tracking/`: events → wake, First Junk, stats (`derive.ts`, `report.ts`, `focus.ts`)
- `src/review/`, `src/journal/`, `src/habits/`: the screens' logic, pure and tested
- `src/claude/`: the export markdown and the `focus-import v1` reader and apply
- `src/db/`: schema, migrations, repos
- `docs/how-tracking-works.md`: the rules in detail

## Develop

```bash
bun install
bunx expo start            # Expo Go (iOS sim: mock tracking from Settings › UI kit)
bun run test               # unit tests
bun run typecheck
bunx expo lint
bun scripts/bench.ts       # perf budgets on 90 seeded days
bun scripts/icons.ts       # re-render icons from assets/brand
```

Tracking only works on Android with Usage access. On iOS or Expo Go, mock scenarios stand in.

## Release (Android)

The daily app is the `preview` build: an APK with the JS bundled, no dev server needed. It's
signed with the same EAS keystore as the dev build (one set of credentials for
`com.tushar.focusprotocol`), so it installs over it and keeps the data.

```bash
bunx eas-cli build -p android --profile preview      # a new APK (native changes)
bunx eas-cli update --channel preview -m "what changed"   # JS-only changes, no new APK
```

- **JS-only changes** (screens, logic, styles) ship with `eas update`: the app picks them up on
  its next launch or two.
- **Native changes** need a new APK: a new or upgraded package with native code, `app.json`
  (icon, splash, permissions, plugins), or `modules/usage-tracker`. Bump `version` in `app.json`
  with them: updates are matched to builds by app version (`runtimeVersion: appVersion`), so an
  update made after a native change never reaches an APK that lacks it.
- Before a native change, back up from Settings › Backup.
- Real data check: pull the phone's database
  (`adb exec-out run-as com.tushar.focusprotocol cat files/SQLite/focus-protocol.db > db`, and the
  `-wal` beside it) and run `bun scripts/check-db.ts db`.
