import type { SQLiteDatabase } from 'expo-sqlite';

import { listFocusSessions } from '@/db/repos/sessions';
import { getAppRules, loadEvents } from '@/db/repos/tracking';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { type DayInput, dayWindow } from './derive';
import { isMockSource } from './source';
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
