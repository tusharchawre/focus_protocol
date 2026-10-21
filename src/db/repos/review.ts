import type { SQLiteDatabase } from 'expo-sqlite';

import type { HabitWeekInput } from '@/review/week';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { loadHabitTotals, loadMarkedDays } from './day';
import { listHabits, loadQuotaChanges } from './habits';
import { listRoutines } from './routines';

/**
 * What the weekly review counts habits by, for days in [from, to]: habits with the quota they
 * were created with, the quota changes, per-day totals, the marked days (sick, off) and the
 * wake-up routine.
 */
export async function loadReviewHabits(
  db: SQLiteDatabase,
  settings: Settings,
  from: Day,
  to: Day,
): Promise<Omit<HabitWeekInput, 'today' | 'weekStartsOn'>> {
  const [habits, changes, totals, marked, routines] = await Promise.all([
    listHabits(db, dayConfig(settings), { quotaDay: null }),
    loadQuotaChanges(db),
    loadHabitTotals(db, from, to),
    loadMarkedDays(db, from, to),
    listRoutines(db),
  ]);
  const wakeUpRoutineId = routines.find((r) => r.trigger === 'wake_up')?.id ?? null;
  return { habits, changes, totals, marked, wakeUpRoutineId };
}
