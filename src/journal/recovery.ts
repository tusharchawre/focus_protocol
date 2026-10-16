// Mess-up recovery: what a missed protocol cost. Pure, over the day's derived input.

import type { AutoCheck } from '@/habits/model';
import { addDays, formatMinutes } from '@/time';

import {
  appUses,
  type ChillSettings,
  type DayInput,
  endOfDayTime,
  firstChill,
  junkTest,
  nightBefore,
} from '@/tracking/derive';
import { dayStats } from '@/tracking/report';

const MINUTE = 60_000;

/** Causes offered as chips in REPAIR (plus an optional line). */
export const CAUSES = [
  'Groggy',
  'Habit',
  'Bored',
  'Phone in bed',
  'Late night',
  'Stress',
  'Notification',
];

export type Damage = {
  /** What was missed, as a short label ("SLIP", "PAST 04:00", "MARKED MISSED"). */
  what: string;
  /** When (HH:MM), if known. */
  at: number | null;
  /** The app of the Slip, if any. */
  app: string | null;
  /** Junk minutes it cost. */
  junkMinutes: number;
  /** The stat line: "Slip · 10:45 · Instagram · 3h 20m Junk". */
  line: (clock: (ts: number) => string, appLabel: (app: string) => string) => string;
};

/**
 * The damage of a missed protocol on `input.day`:
 * - No Junk until work is done: the Slip (first Junk time and app) and that day's Junk.
 * - Phone off by bedtime: how long the phone stayed in use past bedtime, and the Junk in it.
 * - Anything else marked missed: the day's Junk.
 */
export function recoveryDamage(
  autoCheck: AutoCheck | null,
  input: DayInput,
  settings: ChillSettings & { bedtimeProtocol: string },
): Damage {
  if (autoCheck === 'no_junk_until_work') {
    const chill = firstChill(input, settings);
    const junk = dayStats(input, settings).junk;
    const slip = chill.status === 'slip' ? chill : null;
    return {
      what: 'SLIP',
      at: slip?.at ?? null,
      app: slip?.app ?? null,
      junkMinutes: junk,
      line: (clock, appLabel) =>
        [
          'Slip',
          slip ? clock(slip.at) : null,
          slip ? appLabel(slip.app) : null,
          `${formatMinutes(junk)} Junk`,
        ]
          .filter(Boolean)
          .join(' · '),
    };
  }
  if (autoCheck === 'bedtime_off') {
    const deadline = endOfDayTime(input.day, settings.bedtimeProtocol, input.config);
    const { longest } = nightBefore(
      input.events,
      addDays(input.day, 1),
      input.config,
      settings,
      input.now,
    );
    const lastUse = appUses(input.events, input.now)
      .filter((u) => u.end > deadline)
      .reduce((latest, u) => Math.max(latest, u.end), deadline);
    const until = longest && longest.start > deadline ? longest.start : lastUse;
    const isJunk = junkTest(input);
    const junk = appUses(input.events, input.now)
      .filter(isJunk)
      .reduce(
        (sum, u) => sum + Math.max(0, Math.min(u.end, until) - Math.max(u.start, deadline)),
        0,
      );
    const junkMinutes = Math.round(junk / MINUTE);
    return {
      what: 'PAST BEDTIME',
      at: until > deadline ? until : null,
      app: null,
      junkMinutes,
      line: (clock) =>
        [
          `Phone on past ${clock(deadline)}`,
          until > deadline ? `until ${clock(until)}` : null,
          `${formatMinutes(junkMinutes)} Junk`,
        ]
          .filter(Boolean)
          .join(' · '),
    };
  }
  const junk = dayStats(input, settings).junk;
  return {
    what: 'MARKED MISSED',
    at: null,
    app: null,
    junkMinutes: junk,
    line: () => `Marked missed · ${formatMinutes(junk)} Junk that day`,
  };
}
