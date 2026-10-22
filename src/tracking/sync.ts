import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '@/db/events';
import { listHabits } from '@/db/repos/habits';
import { getSettings, setSetting } from '@/db/repos/settings';
import { insertEvents, lastUtilityEvents } from '@/db/repos/tracking';
import { serial } from '@/db/serial';
import { isScheduledOn, pausedOn } from '@/habits/progress';
import { dayConfig, type Settings } from '@/settings/model';
import { addDays, type Day, dayOf } from '@/time';

import {
  bedtimeVerdict,
  dayWindow,
  firstChill,
  noJunkUntilWorkVerdict,
  type Verdict,
} from './derive';
import { loadTrackingDays } from './load';
import type { TrackingEvent, TrackingSource } from './types';

/** Events can land a little late; each sync re-reads this much before the last one. */
const OVERLAP_MS = 10 * 60_000;
/** How far back a first sync (or a new source) reaches. */
const HISTORY_DAYS = 7;
/** A day's events stop arriving this long after it ends (loadTrackingDays reads that far). */
const FINAL_AFTER_MS = 14 * 60 * 60_000;
/** (habit, day) pairs that will never get an auto-mark: skipped by later syncs this launch. */
const settledUnmarked = new Set<string>();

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
  // Read from the database, not the caller's settings: after a restore those are stale and
  // would skip the week the restored database doesn't have yet.
  const lastSync = (await getSettings(db)).trackingLastSync;
  const last = lastSync[source.device];
  const from = last ? Math.max(earliest, last - OVERLAP_MS) : earliest;

  const events = await source.queryEvents(from, now);
  const added =
    (await insertEvents(db, source.device, events)) +
    (await insertEvents(db, source.device, await utilityChanges(db, source, now)));
  await setSetting(db, 'trackingLastSync', { ...lastSync, [source.device]: now });
  // Show the new events first; auto-checks only touch protocols and can follow.
  if (added > 0) {
    notifyDbChanged('tracking');
    // Reaching back past yesterday (the first import, or after a long gap): older days too.
    if (from < dayWindow(addDays(today, -1), config).start) notifyDbChanged('history');
  }
  const checked = await runAutoChecks(db, source, settings, now);
  if (checked > 0) notifyDbChanged('logs');
  return true;
}

/**
 * Android has no history of calls or hotspot, so each sync samples them and stores a change as
 * utility_start / utility_end at the time it was seen. First Junk and the timeline then treat
 * those windows as utility, not judged.
 */
async function utilityChanges(
  db: SQLiteDatabase,
  source: TrackingSource,
  now: number,
): Promise<TrackingEvent[]> {
  const state = await source.getUtilityState();
  const last = await lastUtilityEvents(db, source.device);
  const changes: TrackingEvent[] = [];
  for (const [app, on] of [
    ['call', state.call],
    ['hotspot', state.hotspot],
  ] as const) {
    const wasOn = last.get(app) === 'utility_start';
    if (on !== wasOn) changes.push({ kind: on ? 'utility_start' : 'utility_end', ts: now, app });
  }
  return changes;
}

/**
 * Auto-checks protocols from tracking for the last week, writing source 'auto'. A day that
 * already has any log for the habit (a manual mark, even one undone since) is left alone, so a
 * manual mark always wins. Days that pause a protocol (a sick day; a day off for "No Junk
 * until work is done") are skipped.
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
  const oldest = addDays(today, -HISTORY_DAYS);
  // Days already marked (by hand or by an earlier sync) are settled: only the rest are loaded
  // and judged, usually just today and yesterday, instead of the whole week every time.
  const touched = await touchedDays(
    db,
    habits.map((h) => h.id),
    oldest,
    today,
  );
  const dueOn = (day: Day) =>
    habits.filter(
      (h) =>
        h.createdDay <= day &&
        isScheduledOn(h, day) &&
        !touched.has(`${h.id}|${day}`) &&
        !settledUnmarked.has(`${h.id}|${day}`),
    );
  const days = Array.from({ length: HISTORY_DAYS + 1 }, (_, i) => addDays(today, -i)).filter(
    (day) => dueOn(day).length > 0,
  );
  if (days.length === 0) return 0;
  // One query for all the days instead of one per day.
  const inputs = await loadTrackingDays(db, source, settings, days, now);
  let written = 0;
  for (const [index, day] of days.entries()) {
    const input = inputs[index];
    // A sick day judges no protocol; a day off only the ones that aren't about work.
    const due = dueOn(day).filter((h) => !pausedOn(input.dayType, h));
    for (const habit of due) {
      const verdict: Verdict =
        habit.autoCheck === 'bedtime_off'
          ? bedtimeVerdict(input.events, day, config, {
              ...settings,
              bedtime: settings.bedtimeProtocol,
              now,
            })
          : noJunkUntilWorkVerdict(firstChill(input, settings), now >= dayWindow(day, config).end);
      if (verdict && (await writeIfUntouched(db, habit.id, day, verdict))) written++;
      // No verdict for good (an Unknown First Junk): once its events are final and reasons
      // closed, stop reloading the day on every sync.
      else if (!verdict && now >= dayWindow(day, config).end + FINAL_AFTER_MS) {
        settledUnmarked.add(`${habit.id}|${day}`);
      }
    }
  }
  return written;
}

/** (habit, day) pairs in [from, to] that have any log, as 'habitId|day'. */
async function touchedDays(db: SQLiteDatabase, habitIds: number[], from: Day, to: Day) {
  const rows = await db.getAllAsync<{ habit_id: number; day: Day }>(
    `SELECT DISTINCT habit_id, day FROM habit_log
     WHERE habit_id IN (${habitIds.map(() => '?').join(',')}) AND day BETWEEN ? AND ?`,
    ...habitIds,
    from,
    to,
  );
  return new Set(rows.map((r) => `${r.habit_id}|${r.day}`));
}

/**
 * Writes the verdict only if the day has no log yet, in one statement: atomic across
 * connections too (the background task's and the app's), not just within this runtime. Also
 * serialized with manual marks here, so a tap and an auto-check queue instead of interleaving.
 */
function writeIfUntouched(
  db: SQLiteDatabase,
  habitId: number,
  day: Day,
  verdict: 'kept' | 'missed',
) {
  return serial(async () => {
    const result = await db.runAsync(
      `INSERT INTO habit_log (habit_id, day, value, source, ts)
       SELECT ?, ?, ?, 'auto', ?
       WHERE NOT EXISTS (SELECT 1 FROM habit_log WHERE habit_id = ? AND day = ?)`,
      habitId,
      day,
      verdict === 'kept' ? 1 : -1,
      Date.now(),
      habitId,
      day,
    );
    if (result.changes === 0) return false;
    notifyDbChanged('logs');
    return true;
  });
}
