import type { SQLiteDatabase } from 'expo-sqlite';

import { listFocusSessions } from '@/db/repos/sessions';
import { getAppRules, loadEvents } from '@/db/repos/tracking';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { type DayInput, dayWindow } from './derive';
import { isMockSource } from './mock';
import type { TrackingSource } from './types';

const HOUR = 60 * 60_000;

/**
 * Everything the derived queries need for `day`: events from 6 hours before it (last night's
 * phone-off) to 14 hours after it (the next morning, for "phone off by bedtime"), app tags,
 * and focus sessions. The mock adds its demo focus so EARNED/SLIP can be seen.
 */
export async function loadTrackingDay(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  day: Day,
  now: number,
): Promise<DayInput> {
  const config = dayConfig(settings);
  const window = dayWindow(day, config);
  const [events, rules, focus] = await Promise.all([
    loadEvents(
      db,
      source.device,
      window.start - 6 * HOUR,
      Math.min(window.end + 14 * HOUR, now + 1),
    ),
    getAppRules(db),
    listFocusSessions(db, window.start, window.end, now),
  ]);
  const demo = isMockSource(source) ? source.focusFor(day, now) : [];
  return {
    day,
    config,
    events,
    rules,
    focus: [...focus, ...demo].sort((a, b) => a.start - b.start),
    now,
  };
}

/**
 * The same inputs for a run of days, with one query for all their events and focus. Each day
 * gets the events from 6 hours before it to 14 hours after it, as loadTrackingDay does.
 */
export async function loadTrackingDays(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  days: Day[],
  now: number,
): Promise<DayInput[]> {
  if (days.length === 0) return [];
  const config = dayConfig(settings);
  const windows = days.map((day) => dayWindow(day, config));
  const from = Math.min(...windows.map((w) => w.start)) - 6 * HOUR;
  const to = Math.min(Math.max(...windows.map((w) => w.end)) + 14 * HOUR, now + 1);
  const [events, rules, focus] = await Promise.all([
    loadEvents(db, source.device, from, to),
    getAppRules(db),
    listFocusSessions(db, from, to, now),
  ]);
  return days.map((day, i) => {
    const w = windows[i];
    const demo = isMockSource(source) ? source.focusFor(day, now) : [];
    return {
      day,
      config,
      events: events.filter((e) => e.ts >= w.start - 6 * HOUR && e.ts < w.end + 14 * HOUR),
      rules,
      focus: [...focus.filter((f) => f.end > w.start && f.start < w.end), ...demo].sort(
        (a, b) => a.start - b.start,
      ),
      now,
    };
  });
}
