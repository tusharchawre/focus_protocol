import type { SQLiteDatabase } from 'expo-sqlite';

import type { HabitWeekInput } from '@/review/week';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { loadHabitTotals, loadSkippedDays } from './day';
import { listHabits, loadQuotaChanges } from './habits';

/**
 * What the weekly review judges habits by, for days in [from, to]: habits with the quota they
 * were created with, the quota changes, per-day totals and the skipped (sick, leave, rest) days.
 */
export async function loadReviewHabits(
  db: SQLiteDatabase,
  settings: Settings,
  from: Day,
  to: Day,
): Promise<Omit<HabitWeekInput, 'today' | 'weekStartsOn'>> {
  const [habits, changes, totals, skipped] = await Promise.all([
    listHabits(db, dayConfig(settings), { quotaDay: null }),
    loadQuotaChanges(db),
    loadHabitTotals(db, from, to),
    loadSkippedDays(db, from, to),
  ]);
  return { habits, changes, totals, skipped };
}

/**
 * Why the phone came out, per day in [from, to]: phone-on check reasons and the causes picked
 * in mess-up recovery (by the day that was missed), as lower-case keys.
 */
export async function loadReasons(db: SQLiteDatabase, from: Day, to: Day) {
  const [checks, causes] = await Promise.all([
    db.getAllAsync<{ day: Day; reason: string }>(
      'SELECT day, reason FROM phone_on_check WHERE day BETWEEN ? AND ? AND reason IS NOT NULL',
      from,
      to,
    ),
    db.getAllAsync<{ day: Day; cause: string }>(
      `SELECT json_extract(j.meta, '$.missedDay') AS day, c.value AS cause
       FROM journal_entry j, json_each(j.meta, '$.causes') c
       WHERE j.source = 'recovery' AND j.reverses_id IS NULL
         AND json_extract(j.meta, '$.missedDay') BETWEEN ? AND ?`,
      from,
      to,
    ),
  ]);
  return [
    ...checks.map((c) => ({ day: c.day, reason: c.reason.toLowerCase() })),
    ...causes.map((c) => ({ day: c.day, reason: c.cause.toLowerCase() })),
  ];
}
