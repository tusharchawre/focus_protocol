// Gathers a range's data from the database and builds the export's markdown (share-export.ts
// writes and shares it).

import type { SQLiteDatabase } from 'expo-sqlite';

import { loadHabitTotals, loadMarkedDays } from '@/db/repos/day';
import { listHabits, loadQuotaChanges } from '@/db/repos/habits';
import { loadJournalRows, loadSessionDrops } from '@/db/repos/journal';
import { loadPhoneOnChecks } from '@/db/repos/junk';
import { loadJunkReasons } from '@/db/repos/reasons';
import { getCachedAppNames } from '@/db/repos/tracking';
import { checkDrops, reasonDrops, sessionDrops, standingEntries } from '@/journal/model';
import { dayConfig, type Settings } from '@/settings/model';
import { addDays, type Day, daysBetween, dayOf, formatClock } from '@/time';
import { dayWindow } from '@/tracking/derive';
import { loadTrackingDays } from '@/tracking/load';
import { dayStats } from '@/tracking/report';
import type { TrackingSource } from '@/tracking/types';

import { buildExport } from './export';

/** The export's markdown for [from, to]. */
export async function exportMarkdown(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  { from, to }: { from: Day; to: Day },
  now = Date.now(),
) {
  const config = dayConfig(settings);
  const today = dayOf(now, config);
  const last = to > today ? today : to;
  const days = Array.from({ length: daysBetween(from, last) + 1 }, (_, i) => addDays(from, i));
  const tracked = source.available && (await source.hasPermission());
  const [habits, changes, totals, marked, rows, checks, sessions, reasons, names, inputs] =
    await Promise.all([
      listHabits(db, config, { includeArchived: true, quotaDay: null }),
      loadQuotaChanges(db),
      loadHabitTotals(db, from, last),
      loadMarkedDays(db, from, last),
      loadJournalRows(db),
      loadPhoneOnChecks(db, from, last),
      loadSessionDrops(db),
      loadJunkReasons(db, from, last),
      getCachedAppNames(db, now),
      tracked ? loadTrackingDays(db, source, settings, days, now) : Promise.resolve(null),
    ]);
  const appName = (app: string) => names.names.get(app) ?? app.split('.').at(-1) ?? app;
  const clock = (ts: number) => formatClock(ts, settings.timeZone);
  const drops = [
    ...reasonDrops(reasons, (day) => dayWindow(day, config).end, appName, clock),
    ...checkDrops(checks, appName, clock),
    ...sessionDrops(sessions, (ts) => dayOf(ts, config)),
  ];
  return buildExport({
    from,
    to: last,
    today,
    madeAt: `${today} ${clock(now)} (${settings.timeZone})`,
    name: settings.name,
    habits,
    changes,
    totals,
    marked,
    entries: standingEntries(rows),
    drops,
    stats: inputs ? new Map(inputs.map((input) => [input.day, dayStats(input, settings)])) : null,
    clock,
    appName,
  });
}
