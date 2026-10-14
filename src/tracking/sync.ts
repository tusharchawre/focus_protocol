import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '@/db/events';
import { listHabits } from '@/db/repos/habits';
import { logHabit } from '@/db/repos/logs';
import { setSetting } from '@/db/repos/settings';
import { insertEvents } from '@/db/repos/tracking';
import { serial } from '@/db/serial';
import { isScheduledOn } from '@/habits/progress';
import { dayConfig, type Settings } from '@/settings/model';
import { addDays, type Day, dayOf } from '@/time';

import { bedtimeVerdict, dayWindow, firstChill, offUntilWorkVerdict, type Verdict } from './derive';
import { loadTrackingDay } from './load';
import type { TrackingSource } from './types';

/** Events can land a little late; each sync re-reads this much before the last one. */
const OVERLAP_MS = 15 * 60_000;
/** How far back a first sync (or a new source) reaches. */
const HISTORY_DAYS = 7;

/**
 * Pulls new events from the source into device_event (append-only; duplicates are skipped),
 * then writes any auto-checks that can now be decided. Returns false without permission.
 */
export async function syncTracking(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  now = Date.now(),
): Promise<boolean> {
  if (!(await source.hasPermission())) return false;
  const config = dayConfig(settings);
  const today = dayOf(now, config);
  const earliest = dayWindow(addDays(today, -HISTORY_DAYS), config).start;
  const last = settings.trackingLastSync[source.device];
  const from = last ? Math.max(earliest, last - OVERLAP_MS) : earliest;

  const events = await source.queryEvents(from, now);
  const added = await insertEvents(db, source.device, events);
  await setSetting(db, 'trackingLastSync', { ...settings.trackingLastSync, [source.device]: now });
  const checked = await runAutoChecks(db, source, settings, now);
  if (added > 0 || checked > 0) notifyDbChanged();
  return true;
}

/**
 * Auto-checks protocols from tracking for the last week, writing source 'auto'. A day that
 * already has any log for the habit (a manual mark, even one undone since) is left alone, so a
 * manual mark always wins.
 */
async function runAutoChecks(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  now: number,
) {
  const config = dayConfig(settings);
  const habits = (await listHabits(db, config)).filter((h) => h.type === 'avoid' && h.autoCheck);
  if (habits.length === 0) return 0;
  const today = dayOf(now, config);
  let written = 0;
  for (let back = HISTORY_DAYS; back >= 0; back--) {
    const day = addDays(today, -back);
    const due = habits.filter((h) => h.createdDay <= day && isScheduledOn(h, day));
    if (due.length === 0) continue;
    const input = await loadTrackingDay(db, source, settings, day, now);
    for (const habit of due) {
      const verdict: Verdict =
        habit.autoCheck === 'bedtime_off'
          ? bedtimeVerdict(input.events, day, config, {
              bedtime: settings.bedtimeProtocol,
              overnightMinMinutes: settings.overnightMinMinutes,
              now,
            })
          : offUntilWorkVerdict(firstChill(input, settings), now >= dayWindow(day, config).end);
      if (verdict && (await writeIfUntouched(db, habit.id, day, verdict))) written++;
    }
  }
  return written;
}

/** Serialized with manual marks, so a tap and an auto-check can't both land for the same day. */
function writeIfUntouched(
  db: SQLiteDatabase,
  habitId: number,
  day: Day,
  verdict: 'kept' | 'missed',
) {
  return serial(async () => {
    const touched = await db.getFirstAsync(
      'SELECT 1 FROM habit_log WHERE habit_id = ? AND day = ? LIMIT 1',
      habitId,
      day,
    );
    if (touched) return false;
    await logHabit(db, habitId, day, { value: verdict === 'kept' ? 1 : -1, source: 'auto' });
    return true;
  });
}
