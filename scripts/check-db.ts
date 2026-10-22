// Runs every screen's loads and derivations over a copy of a real database (pulled from the
// phone) and checks they agree. Never writes to the file given: it works on a copy.
// Usage: bun scripts/check-db.ts <path/to/focus-protocol.db> [--days 14]
//
// Pull one with: adb exec-out run-as com.tushar.focusprotocol cat files/SQLite/focus-protocol.db
// (plus the -wal file beside it, so recent writes come along).

import { Database } from 'bun:sqlite';
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getHabitsForDay } from '../src/db/repos/day';
import { loadJournalRows, loadSessionDrops } from '../src/db/repos/journal';
import { loadPhoneOnChecks } from '../src/db/repos/junk';
import { loadJunkReasons } from '../src/db/repos/reasons';
import { loadReviewHabits } from '../src/db/repos/review';
import { listRoutines } from '../src/db/repos/routines';
import { getSettings } from '../src/db/repos/settings';
import { adapt } from '../src/db/testing/test-db';
import { migrate } from '../src/db/migrate';
import { todayRows } from '../src/habits/today-rows';
import { checkDrops, reasonDrops, sessionDrops, standingEntries } from '../src/journal/model';
import { reviewWeeks, weekRows } from '../src/review/week';
import { weekReportFor, weekWindow } from '../src/review/week-report';
import { dayConfig } from '../src/settings/model';
import { addDays, dayOf, formatClock, weekStart } from '../src/time';
import {
  bedtimeVerdict,
  dayWindow,
  firstChill,
  noJunkUntilWorkVerdict,
  wakeFor,
} from '../src/tracking/derive';
import { focusWindows } from '../src/tracking/focus';
import { loadTrackingDays } from '../src/tracking/load';
import { dayStats, hourBars, junkBuckets } from '../src/tracking/report';
import type { TrackingSource } from '../src/tracking/types';

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error('Usage: bun scripts/check-db.ts <path/to/focus-protocol.db> [--days 14]');
  process.exit(2);
}
const daysArg = process.argv.indexOf('--days');
const DAYS = daysArg > 0 ? Number(process.argv[daysArg + 1]) : 14;

// Work on a copy (with its WAL), never the file given.
const dir = mkdtempSync(join(tmpdir(), 'fp-check-'));
const copy = join(dir, 'db.sqlite');
copyFileSync(file, copy);
for (const ext of ['-wal', '-shm'])
  if (existsSync(file + ext)) copyFileSync(file + ext, copy + ext);
const raw = new Database(copy);
const db = adapt(raw);
await migrate(db);

const problems: string[] = [];
const problem = (msg: string) => problems.push(msg);
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

const settings = await getSettings(db);
const config = dayConfig(settings);
const now = Date.now();
const today = dayOf(now, config);
const source: TrackingSource = {
  device: 'phone',
  available: true,
  hasPermission: async () => true,
  requestPermission: async () => {},
  queryEvents: async () => [],
  getApps: async () => [],
  getUtilityState: async () => ({ call: false, hotspot: false }),
};
const clock = (ts: number) => formatClock(ts, settings.timeZone);

console.log(`today ${today} · ${settings.timeZone} · boundary ${settings.dayBoundaryHour}:00`);
const days = Array.from({ length: DAYS }, (_, i) => addDays(today, -i));
const inputs = await loadTrackingDays(db, source, settings, days, now);
const routines = await listRoutines(db);

console.log('\nday         wake   1st junk               verdict        focus  junk  screen  rows');
for (const input of inputs) {
  const { day } = input;
  try {
    const stats = dayStats(input, settings);
    const wake = wakeFor(input, settings);
    const chill = firstChill(input, settings);
    const windows = focusWindows(input, settings);
    const bars = hourBars(input, wake.status === 'awake' ? wake.at : null, windows);
    const buckets = junkBuckets(input);
    const dayOver = now >= dayWindow(day, config).end;
    const verdict = noJunkUntilWorkVerdict(chill, dayOver);
    bedtimeVerdict(input.events, day, config, {
      ...settings,
      bedtime: settings.bedtimeProtocol,
      now,
    });
    const habits = await getHabitsForDay(db, day, settings);
    const rows = todayRows(habits, routines);

    // Agreement checks, as the invariants test does on random days.
    for (const n of [stats.focus, stats.junk, stats.other, stats.screen, stats.pickups]) {
      if (!Number.isFinite(n) || n < 0) problem(`${day}: a stat is ${n}`);
    }
    const barJunk = bars.reduce((s, b) => s + b.junk, 0);
    if (!near(barJunk, stats.junk, 2))
      problem(`${day}: Timeline Junk ${barJunk} ≠ stat ${stats.junk}`);
    if (stats.screen !== stats.junk + stats.other) problem(`${day}: screen ≠ junk + other`);
    if (stats.focusBefore > stats.focus) problem(`${day}: focus before First Junk > focus`);
    const bucketMinutes = buckets.reduce((s, b) => s + b.minutes, 0);
    if (bucketMinutes > stats.junk + 2)
      problem(`${day}: session profile ${bucketMinutes}m > Junk ${stats.junk}m`);
    if (
      (chill.status === 'earned' || chill.status === 'slip' || chill.status === 'unknown') &&
      stats.firstJunk?.at !== chill.at
    ) {
      problem(`${day}: First Junk in stats ≠ the verdict's`);
    }
    if (chill.status === 'unknown' && verdict !== null)
      problem(`${day}: Unknown got a protocol mark`);
    if (chill.status === 'slip' && chill.reason === null) problem(`${day}: a Slip with no reason`);
    if (rows.some((r) => !r.amount.includes('/')))
      problem(`${day}: a TODAY row without done / target`);

    const junk =
      'at' in chill && chill.at !== null && 'app' in chill
        ? `${clock(chill.at)} ${String(chill.app).split('.').at(-1)}`.padEnd(22)
        : '–'.padEnd(22);
    const status =
      chill.status === 'excused'
        ? `excused ${chill.type}`
        : chill.status === 'earned' || chill.status === 'slip' || chill.status === 'unknown'
          ? `${chill.status}${chill.reason ? ` ${chill.reason}` : ''}`
          : chill.status;
    console.log(
      [
        day,
        (wake.status === 'pending'
          ? 'pend'
          : wake.status === 'sleepless'
            ? 'none'
            : clock(wake.at)
        ).padEnd(6),
        junk,
        status.padEnd(14),
        `${stats.focus}`.padStart(5),
        `${stats.junk}`.padStart(5),
        `${stats.screen}`.padStart(7),
        `${rows.filter((r) => r.done).length}/${rows.length}`.padStart(5),
      ].join(' '),
    );
  } catch (error) {
    problem(`${day}: threw ${(error as Error).stack}`);
  }
}

// Review: every week from the first habit's to this one.
const habitsData = await loadReviewHabits(db, settings, '0000-01-01', today);
const input = { ...habitsData, today, weekStartsOn: settings.weekStartsOn };
const range = reviewWeeks({
  habits: habitsData.habits,
  weekStartsOn: settings.weekStartsOn,
  today,
});
console.log(`\nReview weeks ${range.first} → ${range.latest}`);
for (let week = range.first; week <= range.latest; week = addDays(week, 7)) {
  try {
    const rows = weekRows(input, week);
    const loaded = await loadTrackingDays(db, source, settings, weekWindow(week, today), now);
    const report = weekReportFor(week, today, loaded, settings);
    const t = report.totals;
    if (t.judged !== t.earned + t.slip + t.unknown)
      problem(`week ${week}: judged ≠ earned + slip + unknown`);
    for (const r of rows) {
      if (r.days.length !== 7) problem(`week ${week}: ${r.habit.name} has ${r.days.length} dots`);
      if (r.total < 0 || r.target <= 0)
        problem(`week ${week}: ${r.habit.name} ${r.total}/${r.target}`);
    }
    console.log(
      `  ${week} · focus ${t.focus} · junk ${t.junk} · earned ${t.earned}/${t.judged} · slip ${t.slip} · unknown ${t.unknown} · ${rows.length} habit rows · ${report.impact.points.length} impact dots`,
    );
  } catch (error) {
    problem(`week ${week}: threw ${(error as Error).stack}`);
  }
}

// Journal: every entry and derived drop.
try {
  const dayEnd = (day: string) => dayWindow(day, config).end;
  const items = [
    ...standingEntries(await loadJournalRows(db)),
    ...reasonDrops(await loadJunkReasons(db, '0000-01-01', '9999-12-31'), dayEnd, (a) => a, clock),
    ...checkDrops(await loadPhoneOnChecks(db, '0000-01-01', '9999-12-31'), (a) => a, clock),
    ...sessionDrops(await loadSessionDrops(db), (ts) => dayOf(ts, config)),
  ];
  console.log(`\nJournal: ${items.length} items`);
} catch (error) {
  problem(`journal threw ${(error as Error).stack}`);
}

const week = weekStart(today, settings.weekStartsOn);
console.log(`\nThis week starts ${week}.`);
if (problems.length > 0) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log('\nNo problems found.');
