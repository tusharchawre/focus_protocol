import type { SQLiteDatabase } from 'expo-sqlite';

import { loadConfirmations, loadDayMarks } from '@/db/repos/answers';
import { listFocusSessions } from '@/db/repos/sessions';
import { getAppRules, loadEvents } from '@/db/repos/tracking';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { type DayInput, dayWindow, lookbackStart } from './derive';
import { confirmedFocus, dayTypeOf, decisionsInForce } from './focus';
import { isMockSource } from './mock';
import type { TrackingSource } from './types';

const HOUR = 60 * 60_000;

/**
 * Everything the derived queries need for each day, with one query for all their events and
 * focus. Each day gets events from the evening before (`lookbackStart`, about 20:00, so a night
 * that began before midnight is seen whole) to 14 hours after it (the next morning, for "phone
 * off by bedtime"), app tags, focus, answers and the day's type. Focus is the sessions plus the
 * answered Unconfirmed windows (minus what sessions cover), so every number reads one list; the
 * mock adds its demo focus so EARNED/SLIP can be seen.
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
  const starts = days.map((day) => lookbackStart(day, config, settings));
  const from = Math.min(...starts);
  const to = Math.min(Math.max(...windows.map((w) => w.end)) + 14 * HOUR, now + 1);
  const sorted = [...days].sort();
  const [events, rules, focus, answers, marks] = await Promise.all([
    loadEvents(db, source.device, from, to),
    getAppRules(db),
    listFocusSessions(db, from, to, now),
    loadConfirmations(db, sorted[0], sorted[sorted.length - 1]),
    loadDayMarks(db, sorted[0], sorted[sorted.length - 1]),
  ]);
  const inForce = decisionsInForce(answers);
  return days.map((day, i) => {
    const w = windows[i];
    const demo = isMockSource(source) ? source.focusFor(day, now) : [];
    const sessions = [...focus.filter((f) => f.end > w.start && f.start < w.end), ...demo];
    const confirmations = inForce.filter((c) => c.day === day);
    return {
      day,
      config,
      events: events.filter((e) => e.ts >= starts[i] && e.ts < w.end + 14 * HOUR),
      rules,
      focus: [...sessions, ...confirmedFocus(confirmations, sessions)].sort(
        (a, b) => a.start - b.start,
      ),
      now,
      confirmations,
      dayType: dayTypeOf(marks, day),
    };
  });
}
