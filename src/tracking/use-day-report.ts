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

/** Days loaded: today plus this many before it (14-day comparison; 7-day averages use 7). */
const HISTORY_DAYS = 14;
const AVERAGE_DAYS = 7;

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
      /** The 14 days before today, newest first. */
      history: { input: DayInput; stats: DayStats }[];
      earlyCost: ReturnType<typeof earlyJunkCost>;
      credit: ChillCredit;
      night: OffWindow | null;
      utility: { app: string; start: number; end: number }[];
      /** Package name → app label (from the app info cache). */
      names: Map<string, string>;
    };

/** Everything the Today card and the day report show, derived from stored events. */
export function useDayReport(): DayReport {
  const settings = useSettings();
  const today = useToday();
  const now = useNow();
  const { source, permitted } = useTracking();
  const loaded = useDbQuery(`report:${source.device}:${today}`, async (db) => {
    const days = Array.from({ length: HISTORY_DAYS + 1 }, (_, i) => addDays(today, -i));
    const inputs = await loadTrackingDays(db, source, settings, days, Date.now());
    const packages = [
      ...new Set(inputs.flatMap((d) => d.events.map((e) => e.app)).filter((a): a is string => !!a)),
    ];
    const infos = source.available ? await getAppInfos(db, source, packages) : new Map();
    const names = new Map([...infos].map(([pkg, info]) => [pkg, info.name]));
    return { inputs, names };
  });

  if (!loaded) return { status: 'loading' };
  const todayInput = { ...loaded.inputs[0], now: Math.max(now, loaded.inputs[0].now) };
  if (!source.available) {
    return {
      status: 'unavailable',
      focus: todayInput.focus.reduce((sum, f) => sum + f.minutes, 0),
    };
  }
  if (permitted === false) return { status: 'permission' };

  const window = dayWindow(today, todayInput.config);
  const history = loaded.inputs
    .slice(1)
    .map((input) => ({ input, stats: dayStats(input, settings) }));
  const stats = dayStats(todayInput, settings);
  return {
    status: 'ready',
    today: todayInput,
    stats,
    bars: hourBars(todayInput),
    avg: averages(history.slice(0, AVERAGE_DAYS).map((h) => h.stats)),
    avgSoFar: averages(
      history
        .slice(0, AVERAGE_DAYS)
        .map((h) => dayStats(asOfSameTime(h.input, todayInput), settings)),
    ),
    history,
    earlyCost: earlyJunkCost(
      history.map((h) => h.stats),
      settings.earnedAfterTime,
      settings.dayBoundaryHour,
    ),
    credit: chillCredit(todayInput, {
      perFocusHour: settings.chillCreditPerFocusHour,
      freeBlock: settings.freeBlock,
    }),
    night: overnightOff(todayInput.events, today, todayInput.config, settings.overnightMinMinutes),
    utility: utilityWindows(todayInput.events, todayInput.now).filter(
      (w) => w.start >= window.start && w.start < window.end,
    ),
    names: loaded.names,
  };
}
