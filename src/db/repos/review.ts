import type { SQLiteDatabase } from 'expo-sqlite';

import type { HabitWeekInput } from '@/review/week';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { loadHabitTotals, loadMarkedDays } from './day';
import { listHabits, loadQuotaChanges } from './habits';

/**
 * What the weekly review counts habits by, for days in [from, to]: habits with the quota they
 * were created with, the quota changes, per-day totals and the marked days (sick, off).
 */
export async function loadReviewHabits(
  db: SQLiteDatabase,
  settings: Settings,
  from: Day,
  to: Day,
): Promise<Omit<HabitWeekInput, 'today' | 'weekStartsOn'>> {
  const [habits, changes, totals, marked] = await Promise.all([
    listHabits(db, dayConfig(settings), { quotaDay: null }),
    loadQuotaChanges(db),
    loadHabitTotals(db, from, to),
    loadMarkedDays(db, from, to),
  ]);
  return { habits, changes, totals, marked };
}
