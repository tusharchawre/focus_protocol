// The Review's tracking numbers for one week: the stat line, the 7-day trend, the Junk heatmap,
// First-Junk Impact over the 14 days ending on the week's last day, and the week's Session
// Profile. Pure, over each day's derived numbers (src/tracking/day-cache.ts), so it can be
// tested and benched.

import type { Settings } from '@/settings/model';
import { addDays, type Day } from '@/time';
import {
  cachedHeat,
  cachedProfile,
  cachedStats,
  type DayProfile,
  hasCached,
} from '@/tracking/day-cache';
import type { DayInput } from '@/tracking/derive';
import {
  type Averages,
  averages,
  type DayStats,
  earlyJunkCost,
  JUNK_BUCKETS,
  type JunkBucket,
  junkCluster,
} from '@/tracking/report';

import { weekDays } from './week';

/** Days of First-Junk Impact, ending on the week's last day (or today). */
export const IMPACT_DAYS = 14;

/** The days the week's report reads: IMPACT_DAYS ending on the week's last day, up to today. */
export function weekWindow(start: Day, today: Day): Day[] {
  const last = addDays(start, 6) < today ? addDays(start, 6) : today;
  return Array.from({ length: IMPACT_DAYS }, (_, i) => addDays(last, -i));
}

/** A day of the window; heat and profile only for the week's own days. */
export type WeekDayData = {
  day: Day;
  stats: DayStats;
  heat: number[] | null;
  profile: DayProfile | null;
};

export type WeekTotals = {
  /** Over the week's normal days so far (sick days and days off left out). */
  focus: number;
  junk: number;
  /** First Junk verdicts: Earned includes Clean days (no Junk all day, kept). */
  earned: number;
  slip: number;
  unknown: number;
  /** Days with a verdict: earned + slip + unknown. */
  judged: number;
  /** Sick days and days off this week, left out of everything above. */
  marked: number;
};

export type ImpactPoint = { afterWake: number; junk: number; today: boolean; hollow: boolean };

export type WeekReport = {
  start: Day;
  totals: WeekTotals;
  /** One per day, Mon–Sun (or the week's order); null for days to come or with no data loaded. */
  trend: { day: Day; stats: DayStats | null }[];
  /** Over the week's normal days with data. */
  avg: Averages;
  heat: { day: Day; hours: number[]; muted: boolean; today: boolean }[];
  cluster: ReturnType<typeof junkCluster>;
  impact: {
    points: ImpactPoint[];
    earlyCost: ReturnType<typeof earlyJunkCost>;
  };
  profile: { buckets: JunkBucket[]; leads: { app: string; count: number }[] };
};

const EMPTY_HOURS: number[] = Array.from({ length: 24 }, () => 0);

const isNormal = (s: DayStats) => s.dayType === 'normal';

/**
 * The week starting `start`, from the derived days in its window (any order; days missing are
 * days to come or not loaded). `today` marks today's row and point.
 */
export function weekReport(
  start: Day,
  today: Day,
  days: readonly WeekDayData[],
  earnedAfterWakeMin: number,
): WeekReport {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const week = weekDays(start).map((day) => ({ day, data: day <= today ? byDay.get(day) : null }));
  const stats = week.map((w) => w.data?.stats ?? null);
  const counted = stats.filter((s): s is DayStats => s !== null && s.hasData);
  const normal = counted.filter(isNormal);

  const totals: WeekTotals = {
    focus: normal.reduce((sum, s) => sum + s.focus, 0),
    junk: normal.reduce((sum, s) => sum + s.junk, 0),
    earned: 0,
    slip: 0,
    unknown: 0,
    judged: 0,
    marked: counted.length - normal.length,
  };
  for (const s of normal) {
    const status = s.chill.status;
    // A finished day with no Junk at all is Clean: the protocol counts it kept.
    if (status === 'earned' || (status === 'notYet' && s.day < today)) totals.earned++;
    else if (status === 'slip') totals.slip++;
    else if (status === 'unknown') totals.unknown++;
  }
  totals.judged = totals.earned + totals.slip + totals.unknown;

  const heat = week.map(({ day, data }) => ({
    day,
    hours: data?.heat ?? EMPTY_HOURS,
    muted: data ? !isNormal(data.stats) : false,
    today: day === today,
  }));
  // Sick days and days off are drawn (grey) but left out of the peak.
  const cluster = junkCluster(heat.filter((r) => !r.muted).map((r) => r.hours));

  const impactStats = weekWindow(start, today)
    .map((day) => byDay.get(day)?.stats)
    .filter((s): s is DayStats => s !== undefined && s.hasData);
  const points = impactStats
    .filter((s) => s.firstJunkAfterWake !== null && isNormal(s))
    .map((s) => ({
      afterWake: s.firstJunkAfterWake!,
      junk: s.junk,
      today: s.day === today,
      hollow: s.wake.status === 'sleepless' || s.chill.status === 'unknown',
    }));

  const buckets = JUNK_BUCKETS.map((b) => ({ label: b.label, count: 0, minutes: 0 }));
  const leads = new Map<string, number>();
  for (const { data } of week) {
    if (!data?.profile || !isNormal(data.stats)) continue;
    data.profile.buckets.forEach((b, i) => {
      buckets[i].count += b.count;
      buckets[i].minutes += b.minutes;
    });
    for (const l of data.profile.leads) leads.set(l.app, (leads.get(l.app) ?? 0) + l.count);
  }

  return {
    start,
    totals,
    trend: week.map(({ day }, i) => ({ day, stats: stats[i] })),
    avg: averages(counted),
    heat,
    cluster,
    impact: { points, earlyCost: earlyJunkCost(impactStats, earnedAfterWakeMin) },
    profile: {
      buckets,
      leads: [...leads]
        .map(([app, count]) => ({ app, count }))
        .sort((a, b) => b.count - a.count || a.app.localeCompare(b.app)),
    },
  };
}

const inWeek = (day: Day, start: Day) => day >= start && day <= addDays(start, 6);

/** Whether a window day's numbers are all cached: the report then costs next to nothing. */
export function weekDayDerived(input: DayInput, start: Day, settings: Settings) {
  return hasCached(input, settings, inWeek(input.day, start) ? WEEK_PIECES : IMPACT_PIECES);
}
const WEEK_PIECES = ['stats', 'heat', 'profile'] as const;
const IMPACT_PIECES = ['stats'] as const;

/** One window day's numbers into the cache (a step of an idle derivation). */
export function deriveWeekDay(input: DayInput, start: Day, settings: Settings): WeekDayData {
  // The heatmap and Session Profile are the week's own days; Impact reads 14 days of stats.
  const own = inWeek(input.day, start);
  return {
    day: input.day,
    stats: cachedStats(input, settings),
    heat: own ? cachedHeat(input, settings) : null,
    profile: own ? cachedProfile(input, settings) : null,
  };
}

/**
 * The week's report from its loaded window (weekWindow): each day's numbers from the per-day
 * cache shared with the Activity sheet, so only days not derived before cost anything.
 */
export function weekReportFor(
  start: Day,
  today: Day,
  loaded: readonly DayInput[],
  settings: Settings,
): WeekReport {
  return weekReport(
    start,
    today,
    loaded.map((input) => deriveWeekDay(input, start, settings)),
    settings.earnedAfterWakeMin,
  );
}
