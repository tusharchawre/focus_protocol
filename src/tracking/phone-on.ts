// The phone-on check's numbers. Pure, like report.ts.

import type { PhoneOnReason, Replacement } from '@/settings/model';

import type { DayStats } from './report';

export const REASONS: { reason: PhoneOnReason; label: string }[] = [
  { reason: 'groggy', label: 'Groggy' },
  { reason: 'habit', label: 'Habit' },
  { reason: 'bored', label: 'Bored' },
  { reason: 'real', label: 'Real need' },
];

export const REPLACEMENT_TITLE: Record<Replacement, string> = {
  wake_routine: 'Wake-up routine',
  walk: '10-min walk',
  session: 'Start a session',
  not_junk: 'Not Junk',
};

/**
 * This week's Slips, and the Junk they cost: average Junk minutes on Slip days vs Earned days.
 * Judged days only (sick days and days off are left out). Null when there's no day to average.
 */
export function weekSlipStats(days: DayStats[]) {
  const judged = days.filter((d) => d.dayType === 'normal');
  const slips = judged.filter((d) => d.chill.status === 'slip');
  const earned = judged.filter((d) => d.chill.status === 'earned');
  const mean = (list: DayStats[]) =>
    list.length ? Math.round(list.reduce((sum, d) => sum + d.junk, 0) / list.length) : null;
  return { slips: slips.length, slipJunk: mean(slips), earnedJunk: mean(earned) };
}
