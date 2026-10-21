// Performance budgets on 90 days of data: no query over 150 ms, no derivation over 30 ms.
// Seeds a scratch database (file, WAL, like the app), then times every load and derivation the
// screens run, median of 7 after a warm-up. Usage: bun scripts/bench.ts [--json]
//
// Runs on bun:sqlite and JavaScriptCore on this machine: a phone (expo-sqlite, Hermes) is a
// few times slower, so anything over a quarter of its budget here is worth a look.

import { getHabitsForDay } from '../src/db/repos/day';
import { listHabits } from '../src/db/repos/habits';
import { loadJournalRows, loadSessionDrops } from '../src/db/repos/journal';
import { loadPhoneOnChecks } from '../src/db/repos/junk';
import { loadReviewHabits } from '../src/db/repos/review';
import { checkDrops, filterJournal, sessionDrops, standingEntries } from '../src/journal/model';
import { weekRows } from '../src/review/week';
import { deriveWeekDay, weekReportFor, weekWindow } from '../src/review/week-report';
import { addDays, dayOf, weekStart } from '../src/time';
import { firstChill, wakeFor } from '../src/tracking/derive';
import { focusWindows } from '../src/tracking/focus';
import { loadTrackingDays } from '../src/tracking/load';
import { dayStats, hourBars } from '../src/tracking/report';
import type { TrackingSource } from '../src/tracking/types';

import { NOW, seedBench } from './bench-seed';

const { db, settings, config, today, counts, DAYS } = await seedBench({
  heavy: process.argv.includes('--heavy'),
});

// ─── Measure ─────────────────────────────────────────────────────────────────

const source: TrackingSource = {
  device: 'phone',
  available: true,
  hasPermission: async () => true,
  requestPermission: async () => {},
  queryEvents: async () => [],
  getApps: async () => [],
  getUtilityState: async () => ({ call: false, hotspot: false }) as never,
};

type Row = { name: string; kind: 'query' | 'derive'; ms: number; budget: number };
const results: Row[] = [];
/** Times `run`; a run that returns { ms } reports that instead (a part of what it did). */
async function time(name: string, kind: Row['kind'], run: () => unknown) {
  await run();
  const samples: number[] = [];
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    const result = await run();
    const own = (result as { ms?: unknown } | null)?.ms;
    samples.push(typeof own === 'number' ? own : performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  results.push({ name, kind, ms: samples[3], budget: kind === 'query' ? 150 : 30 });
}

const last14 = Array.from({ length: 14 }, (_, i) => addDays(today, -(i + 1)));
const week = weekStart(today, settings.weekStartsOn);

await time('Today: loadTrackingDays(today)', 'query', () =>
  loadTrackingDays(db, source, settings, [today], NOW),
);
await time('History: loadTrackingDays(14 days)', 'query', () =>
  loadTrackingDays(db, source, settings, last14, NOW),
);
await time('Habits: getHabitsForDay(today)', 'query', () => getHabitsForDay(db, today, settings));
await time('listHabits', 'query', () => listHabits(db, config));
await time('Review: loadReviewHabits(all days)', 'query', () =>
  loadReviewHabits(db, settings, '0000-01-01', today),
);
await time('Review: loadTrackingDays(week window, 14 days)', 'query', () =>
  loadTrackingDays(db, source, settings, weekWindow(week, today), NOW),
);
await time('Review: loadTrackingDays(last week window)', 'query', () =>
  loadTrackingDays(db, source, settings, weekWindow(addDays(week, -7), today), NOW),
);
await time('Journal: loadJournalRows', 'query', () => loadJournalRows(db));
await time('Journal: loadPhoneOnChecks(all)', 'query', () =>
  loadPhoneOnChecks(db, '0000-01-01', '9999-12-31'),
);
await time('Journal: loadSessionDrops', 'query', () => loadSessionDrops(db));

const [todayInput] = await loadTrackingDays(db, source, settings, [today], NOW);
const history = await loadTrackingDays(db, source, settings, last14, NOW);
await time('dayStats(today) (cold)', 'derive', () => dayStats({ ...todayInput }, settings));
await time('hourBars(today)', 'derive', () => hourBars(todayInput));
await time('focusWindows(today)', 'derive', () => focusWindows(todayInput, settings));
await time('firstChill + wake (today)', 'derive', () => {
  firstChill(todayInput, settings);
  wakeFor(todayInput, settings);
});
await time('History: dayStats × 14 (cold)', 'derive', () =>
  history.map((d) => dayStats({ ...d }, settings)),
);
const habitsData = await loadReviewHabits(db, settings, '0000-01-01', today);
const input = { ...habitsData, today, weekStartsOn: settings.weekStartsOn };
await time('Review: weekRows', 'derive', () => weekRows(input, week));
// Cold: fresh event arrays each run, so neither the per-day cache nor the event caches keyed
// on them can answer (the first visit to a week no screen has derived yet).
const weekLoaded = await loadTrackingDays(db, source, settings, weekWindow(week, today), NOW);
const coldCopies = Array.from({ length: 8 }, () =>
  weekLoaded.map((d) => ({ ...d, events: [...d.events] })),
);
await time('Review: week report (cold, 14 days)', 'derive', () =>
  weekReportFor(week, today, coldCopies.pop()!, settings),
);
// The app derives a cold week one day per idle moment: this is the longest of those steps.
const stepCopies = Array.from({ length: 8 }, () =>
  weekLoaded.map((d) => ({ ...d, events: [...d.events] })),
);
await time('Review: one idle step (slowest window day, cold)', 'derive', () => {
  let slowest = 0;
  for (const d of stepCopies.pop()!) {
    const t0 = performance.now();
    deriveWeekDay(d, week, settings);
    slowest = Math.max(slowest, performance.now() - t0);
  }
  return { ms: slowest };
});
await time('Review: week report (days cached)', 'derive', () =>
  weekReportFor(week, today, weekLoaded, settings),
);
const rows = await loadJournalRows(db);
const checks = await loadPhoneOnChecks(db, '0000-01-01', '9999-12-31');
const drops = await loadSessionDrops(db);
await time('Journal: items + filter', 'derive', () =>
  filterJournal(
    [
      ...standingEntries(rows),
      ...checkDrops(
        checks,
        (a) => a,
        (ts) => String(ts),
      ),
      ...sessionDrops(drops, (ts) => dayOf(ts, config)),
    ],
    null,
  ),
);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ counts, results }, null, 2));
} else {
  console.log(`Seeded ${DAYS} days: ${JSON.stringify(counts)}\n`);
  for (const { name, ms, budget } of results) {
    const flag = ms > budget ? 'OVER' : ms > budget / 4 ? 'watch' : 'ok';
    console.log(
      `${ms.toFixed(1).padStart(7)} ms  / ${String(budget).padStart(3)}  ${flag.padEnd(5)}  ${name}`,
    );
  }
}
