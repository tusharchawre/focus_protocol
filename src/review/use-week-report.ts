import type { SQLiteDatabase } from 'expo-sqlite';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';

import type { DbTopic } from '@/db/events';
import { prefetchDbQuery, useDbQuery } from '@/db/use-db-query';
import { useToday } from '@/hooks/use-today';
import { sameForDerivation, type Settings } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { addDays, type Day } from '@/time';
import { timed } from '@/tracking/day-cache';
import type { DayInput } from '@/tracking/derive';
import { loadTrackingDays } from '@/tracking/load';
import { useTracking } from '@/tracking/provider';
import type { TrackingSource } from '@/tracking/types';
import { whenIdle } from '@/hooks/when-idle';

import {
  deriveWeekDay,
  type WeekReport,
  weekDayDerived,
  weekReportFor,
  weekWindow,
} from './week-report';

/**
 * A window reaching yesterday can still get events from a sync; older days only change with
 * tags, Not Junk, answers, reasons, logged sessions or settings ('history' and the rest).
 */
function topicsFor(start: Day, today: Day): DbTopic[] {
  const base: DbTopic[] = ['history', 'sessions', 'answers', 'reasons', 'settings', 'habits'];
  return addDays(start, 6) >= addDays(today, -1) ? ['tracking', ...base] : base;
}

const keyFor = (device: string, start: Day, today: Day) =>
  `review-week:${device}:${start}:${today}`;

const loadWeek =
  (source: TrackingSource, settings: Settings, start: Day, today: Day) => (db: SQLiteDatabase) =>
    loadTrackingDays(db, source, settings, weekWindow(start, today), Date.now());

// ─── Derived weeks ───────────────────────────────────────────────────────────
// One derivation per week key and loaded days. The loaded arrays are the query cache's: they
// stay the same objects until a write to one of the week's topics, or another connection's
// write (SQLite's data_version, checked on return to the app), makes the query read again. So
// switching back to a week, or to one prefetched, derives nothing; finished days inside it come
// from the per-day cache shared with the Activity sheet.

type Cached = { loaded: DayInput[]; settings: Settings; value: WeekReport };
const MAX_WEEKS = 12;
const weeks = new Map<string, Cached>();

/** Every day of the loaded window already derived (or the whole week): nothing heavy left. */
function weekReady(key: string, start: Day, loaded: DayInput[], settings: Settings) {
  const hit = weeks.get(key);
  return (
    (hit !== undefined && hit.loaded === loaded && sameForDerivation(hit.settings, settings)) ||
    loaded.every((d) => weekDayDerived(d, start, settings))
  );
}

function deriveWeek(key: string, start: Day, today: Day, loaded: DayInput[], settings: Settings) {
  const hit = weeks.get(key);
  if (hit && hit.loaded === loaded && sameForDerivation(hit.settings, settings)) return hit.value;
  const value = timed('weekReport', () => weekReportFor(start, today, loaded, settings));
  weeks.delete(key);
  weeks.set(key, { loaded, settings, value });
  if (weeks.size > MAX_WEEKS) weeks.delete(weeks.keys().next().value!);
  return value;
}

/** Work per idle moment: enough for a few cold days, short enough not to hold a frame. */
const SLICE_MS = 8;

/**
 * Derives the window's days in idle moments, as many per moment as fit in SLICE_MS (a cold
 * week takes two or three on a phone), so it never blocks taps, then calls `done`. Returns a
 * cancel.
 */
function deriveInIdle(start: Day, loaded: DayInput[], settings: Settings, done: () => void) {
  let cancelled = false;
  let idle: number | undefined;
  const step = () => {
    if (cancelled) return;
    const started = Date.now();
    for (const day of loaded) {
      if (weekDayDerived(day, start, settings)) continue;
      if (Date.now() - started > SLICE_MS) {
        idle = whenIdle(step);
        return;
      }
      deriveWeekDay(day, start, settings);
    }
    done();
  };
  idle = whenIdle(step);
  return () => {
    cancelled = true;
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

/**
 * The tracking half of the Review for the week starting `start`: undefined while loading, null
 * where there's no phone tracking (iPhone, Expo Go, permission off). A week not seen before
 * derives in idle time slices (the last copy of it stands meanwhile); once it's in, the weeks
 * either side (within `range`) load and derive the same way.
 */
export function useWeekReport(
  start: Day,
  range: { first: Day; latest: Day },
  /** Out of sight (another tab): no reads, no derivation, no prefetch; the last report stands. */
  paused = false,
): WeekReport | null | undefined {
  // Reads module caches that idle work fills in (weekReady, deriveWeek): the React Compiler
  // would memoize those calls on their unchanged arguments and keep a stale "not ready".
  'use no memo';
  const db = useSQLiteContext();
  const settings = useSettings();
  const today = useToday();
  const { source, permitted } = useTracking();
  const tracked = source.available && permitted !== false;
  const key = keyFor(source.device, start, today);
  const loaded = useDbQuery(
    tracked ? key : 'review-week:none',
    tracked ? loadWeek(source, settings, start, today) : async () => NO_DAYS,
    topicsFor(start, today),
    { paused },
  );
  const ready = tracked && loaded !== undefined && weekReady(key, start, loaded, settings);
  const value =
    tracked && loaded
      ? ready
        ? deriveWeek(key, start, today, loaded, settings)
        : weeks.get(key)?.value
      : undefined;

  // A day not derived yet: derive the window in idle moments, then render again.
  const [, setDerived] = useState<DayInput[] | null>(null);
  useEffect(() => {
    if (paused || !tracked || !loaded || ready) return;
    return deriveInIdle(start, loaded, settings, () => setDerived(loaded));
  }, [paused, tracked, loaded, ready, start, settings]);

  // Shown and derived: warm the weeks either side, one after the other.
  useEffect(() => {
    if (paused || !tracked || !ready) return;
    const neighbours = [addDays(start, -7), addDays(start, 7)].filter(
      (w) => w >= range.first && w <= range.latest,
    );
    let cancelled = false;
    let cancelStep: (() => void) | undefined;
    let idle: number | undefined;
    const next = () => {
      const week = neighbours.shift();
      if (cancelled || !week) return;
      idle = whenIdle(() => {
        const k = keyFor(source.device, week, today);
        prefetchDbQuery(db, k, loadWeek(source, settings, week, today), topicsFor(week, today))
          .then((days) => {
            if (cancelled) return;
            cancelStep = deriveInIdle(week, days, settings, () => {
              deriveWeek(k, week, today, days, settings);
              next();
            });
          })
          .catch(() => undefined);
      });
    };
    next();
    return () => {
      cancelled = true;
      cancelStep?.();
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [db, paused, tracked, ready, start, today, range.first, range.latest, source, settings]);

  if (!tracked) return null;
  return value;
}

const NO_DAYS: DayInput[] = [];
