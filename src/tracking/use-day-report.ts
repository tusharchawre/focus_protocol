import { useMemo } from 'react';

import type { DbTopic } from '@/db/events';
import { getAppInfos } from '@/db/repos/tracking';
import { useDbQuery } from '@/db/use-db-query';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { addDays } from '@/time';

import {
  chillCredit,
  type ChillCredit,
  type DayInput,
  dayWindow,
  overnightOff,
  type OffWindow,
  retroPromptAt,
  utilityWindows,
} from './derive';
import { loadTrackingDays } from './load';
import { useTracking } from './provider';
import {
  asOfSameTime,
  type Averages,
  averages,
  type DayStats,
  dayStats,
  earlyJunkCost,
  type HourBar,
  hourBars,
} from './report';

/** Days of history: 14 for the before/after comparison; the first 7 make the averages. */
const HISTORY_DAYS = 14;
const AVERAGE_DAYS = 7;

/** Today changes with tracking, focus logs, settings and focus flags on habits. */
const TODAY_TOPICS: DbTopic[] = ['tracking', 'sessions', 'settings', 'habits'];
/** Earlier days only change when tracking or settings do (and on return to the app). */
const HISTORY_TOPICS: DbTopic[] = ['tracking', 'settings', 'habits'];

export type DayReport =
  | { status: 'loading' }
  /** No phone tracking here (iPhone, Expo Go): only focus is known. */
  | { status: 'unavailable'; focus: number }
  | { status: 'permission' }
  | {
      status: 'ready';
      today: DayInput;
      stats: DayStats;
      bars: HourBar[];
      /** The 7 days before today, whole days (first-junk time, the table). */
      avg: Averages;
      /** The same 7 days up to the time of day it is now: what today's totals compare with. */
      avgSoFar: Averages;
      /** The 14 days before today, newest first; empty until loaded. */
      history: { input: DayInput; stats: DayStats }[];
      earlyCost: ReturnType<typeof earlyJunkCost>;
      credit: ChillCredit;
      night: OffWindow | null;
      utility: ReturnType<typeof utilityWindows>;
      /** "Phone was off until …. Worked before this?": when the phone came on, or null. */
      retroAt: number | null;
    };

/** Everything Today and the day report show, derived from stored events. */
export function useDayReport(): DayReport {
  const settings = useSettings();
  const today = useToday();
  const now = useNow();
  const { source, permitted } = useTracking();

  // Today on its own: small and quick, so a focus log or sync shows straight away.
  const todayLoaded = useDbQuery(
    `report-today:${source.device}:${today}`,
    (db) => loadTrackingDays(db, source, settings, [today], Date.now()),
    TODAY_TOPICS,
  );
  // Two weeks back: bigger, and it rarely changes.
  const historyLoaded = useDbQuery(
    `report-history:${source.device}:${today}`,
    (db) =>
      loadTrackingDays(
        db,
        source,
        settings,
        Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(today, -(i + 1))),
        Date.now(),
      ),
    HISTORY_TOPICS,
  );

  const history = useMemo(
    () => (historyLoaded ?? []).map((input) => ({ input, stats: dayStats(input, settings) })),
    [historyLoaded, settings],
  );
  const historyDerived = useMemo(
    () => ({
      avg: averages(history.slice(0, AVERAGE_DAYS).map((h) => h.stats)),
      earlyCost: earlyJunkCost(
        history.map((h) => h.stats),
        settings.earnedAfterTime,
        settings.dayBoundaryHour,
      ),
    }),
    [history, settings.earnedAfterTime, settings.dayBoundaryHour],
  );

  if (!todayLoaded) return { status: 'loading' };
  const todayInput = { ...todayLoaded[0], now: Math.max(now, todayLoaded[0].now) };
  if (!source.available) {
    return {
      status: 'unavailable',
      focus: todayInput.focus.reduce((sum, f) => sum + f.minutes, 0),
    };
  }
  if (permitted === false) return { status: 'permission' };

  const stats = dayStats(todayInput, settings);
  const window = dayWindow(today, todayInput.config);
  const night = overnightOff(
    todayInput.events,
    today,
    todayInput.config,
    settings.overnightMinMinutes,
  );
  return {
    status: 'ready',
    today: todayInput,
    stats,
    bars: hourBars(todayInput),
    avg: historyDerived.avg,
    avgSoFar: averages(
      history
        .slice(0, AVERAGE_DAYS)
        .map((h) => dayStats(asOfSameTime(h.input, todayInput), settings)),
    ),
    history,
    earlyCost: historyDerived.earlyCost,
    credit: chillCredit(todayInput, {
      perFocusHour: settings.chillCreditPerFocusHour,
      freeBlock: settings.freeBlock,
    }),
    night,
    utility: utilityWindows(todayInput.events, todayInput.now).filter(
      (w) => w.start >= window.start && w.start < window.end,
    ),
    retroAt: retroPromptAt({
      night,
      focus: todayInput.focus,
      chill: stats.chill,
      dismissed: settings.retroPromptDismissedDay === today,
      dayStart: window.start,
      now: todayInput.now,
    }),
  };
}

/**
 * App labels for just these packages, from the cache (asking the phone only for new ones).
 * Unknown packages fall back to a readable part of their name.
 */
export function useAppNames(packages: string[]): Map<string, string> {
  const { source } = useTracking();
  const key = [...new Set(packages)].sort().join(',');
  const names = useDbQuery(
    `app-names:${source.device}:${key}`,
    async (db) => {
      if (!key || !source.available) return new Map<string, string>();
      const infos = await getAppInfos(db, source, key.split(','));
      return new Map([...infos].map(([pkg, info]) => [pkg, info.name]));
    },
    ['tracking'],
  );
  return names ?? EMPTY;
}

const EMPTY = new Map<string, string>();
