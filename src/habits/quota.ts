// Quota history: a quota change applies from its day on, so earlier days keep the quota they
// were judged by. Pure, so it can be tested.

import type { Day } from '../time';
import type { Habit } from './model';

/** One habit_quota_change row. */
export type QuotaChange = { id: number; habitId: number; fromDay: Day; quota: number | null };

/**
 * The habit's quota on `day`: the latest-written change already in force by then, else the
 * quota it was created with (habit.quota as stored).
 */
export function quotaOn(
  habit: Pick<Habit, 'id' | 'quota'>,
  changes: readonly QuotaChange[],
  day: Day,
): number | null {
  let latest: QuotaChange | null = null;
  for (const change of changes) {
    if (change.habitId !== habit.id || change.fromDay > day) continue;
    if (!latest || change.id > latest.id) latest = change;
  }
  return latest ? latest.quota : habit.quota;
}

/** The habit as of `day`: same habit, the quota in force that day. */
export function habitOn<H extends Pick<Habit, 'id' | 'quota'>>(
  habit: H,
  changes: readonly QuotaChange[],
  day: Day,
): H {
  const quota = quotaOn(habit, changes, day);
  return quota === habit.quota ? habit : { ...habit, quota };
}

/** A change written but not in force yet (e.g. next week's quota), if any. */
export function pendingQuota(
  habit: Pick<Habit, 'id'>,
  changes: readonly QuotaChange[],
  day: Day,
): QuotaChange | null {
  let latest: QuotaChange | null = null;
  for (const change of changes) {
    if (change.habitId !== habit.id || change.fromDay <= day) continue;
    if (!latest || change.id > latest.id) latest = change;
  }
  return latest;
}
