import { describe, expect, test } from 'bun:test';

import { addDays } from '../time';
import { EVERY_DAY, type Habit } from './model';
import { isScheduledOn, pausedOn, streakOf, weekDoneCount } from './progress';

// 2026-10-15 is a Thursday; its week starts Monday 2026-10-12.
const TODAY = '2026-10-15';
const MONDAY = 1;
const SUNDAY = 0;

function habit(overrides: Partial<Habit> = {}) {
  return {
    type: 'check' as const,
    quota: null,
    schedule: { kind: 'days' as const, days: EVERY_DAY },
    createdDay: '2026-01-01',
    ...overrides,
  };
}

/** Totals with value 1 on each of the given days-ago offsets from TODAY. */
function doneDaysAgo(...offsets: number[]) {
  return new Map(offsets.map((n) => [addDays(TODAY, -n), 1]));
}

describe('streakOf', () => {
  test('counts consecutive days including today', () => {
    expect(streakOf(habit(), doneDaysAgo(0, 1, 2), TODAY, MONDAY)).toBe(3);
  });

  test('today not done yet does not break the streak', () => {
    expect(streakOf(habit(), doneDaysAgo(1, 2, 3), TODAY, MONDAY)).toBe(3);
  });

  test('one miss in a week is frozen', () => {
    // Done Thu, Wed, missed Tue, done Mon (same week), then last week Sun, Sat.
    expect(streakOf(habit(), doneDaysAgo(0, 1, 3, 4, 5), TODAY, MONDAY)).toBe(5);
  });

  test('a second miss in the same week breaks it', () => {
    // Missed Tue and Mon of this week.
    expect(streakOf(habit(), doneDaysAgo(0, 1, 4, 5), TODAY, MONDAY)).toBe(2);
  });

  test('one freeze per week, so misses in different weeks are both frozen', () => {
    // Missed Tue this week (2 days ago) and Fri last week (6 days ago).
    expect(streakOf(habit(), doneDaysAgo(0, 1, 3, 4, 5, 7, 8), TODAY, MONDAY)).toBe(7);
  });

  test('stops at the day the habit was created', () => {
    const h = habit({ createdDay: addDays(TODAY, -2) });
    expect(streakOf(h, doneDaysAgo(0, 1, 2, 3, 4), TODAY, MONDAY)).toBe(3);
  });

  test('unscheduled days are skipped', () => {
    // Weekdays only: Mon–Fri. Last week's Sat/Sun don't count either way.
    const h = habit({ schedule: { kind: 'days', days: 0b0011111 } });
    // Thu, Wed, Tue, Mon this week, Fri and Thu last week (6 and 7 days ago).
    expect(streakOf(h, doneDaysAgo(0, 1, 2, 3, 6, 7), TODAY, MONDAY)).toBe(6);
  });

  test('timed habits need the full quota', () => {
    const h = habit({ type: 'timed', quota: 30 });
    const totals = new Map([
      [TODAY, 30],
      [addDays(TODAY, -1), 20],
      [addDays(TODAY, -2), 45],
    ]);
    // Yesterday (20/30) is frozen; the day before counts.
    expect(streakOf(h, totals, TODAY, MONDAY)).toBe(2);
  });

  test('no history means no streak', () => {
    expect(streakOf(habit(), new Map(), TODAY, MONDAY)).toBe(0);
  });
});

describe('streakOf with a Sunday week start', () => {
  test('misses on Sun and Tue fall in the same week, so the second one breaks', () => {
    // Today Thu; missed Tue (2 days ago) and Sun (4 days ago).
    const totals = doneDaysAgo(0, 1, 3, 5, 6);
    expect(streakOf(habit(), totals, TODAY, MONDAY)).toBe(5);
    expect(streakOf(habit(), totals, TODAY, SUNDAY)).toBe(3);
  });
});

describe('weekDoneCount', () => {
  test('counts done days from Monday to today', () => {
    // Thu, Tue, Mon this week; Sun last week is outside.
    expect(weekDoneCount(habit(), doneDaysAgo(0, 2, 3, 4), TODAY, MONDAY)).toBe(3);
  });
});

describe('isScheduledOn', () => {
  test('day bitmask is Monday-based', () => {
    const mondaysOnly = habit({ schedule: { kind: 'days', days: 0b0000001 } });
    expect(isScheduledOn(mondaysOnly, '2026-10-12')).toBe(true);
    expect(isScheduledOn(mondaysOnly, '2026-10-13')).toBe(false);
  });

  test('weekly habits are always available', () => {
    expect(isScheduledOn(habit({ schedule: { kind: 'weekly', timesPerWeek: 3 } }), TODAY)).toBe(
      true,
    );
  });
});

describe('pausedOn', () => {
  const work = { isFocus: true, autoCheck: null };
  const noJunk = { isFocus: false, autoCheck: 'no_junk_until_work' as const };
  const bedtime = { isFocus: false, autoCheck: 'bedtime_off' as const };
  const reading = { isFocus: false, autoCheck: null };

  test('a sick day pauses every habit', () => {
    for (const h of [work, noJunk, bedtime, reading]) expect(pausedOn('sick', h)).toBe(true);
  });

  test('a day off pauses work only', () => {
    expect(pausedOn('off', work)).toBe(true);
    expect(pausedOn('off', noJunk)).toBe(true);
    expect(pausedOn('off', bedtime)).toBe(false);
    expect(pausedOn('off', reading)).toBe(false);
  });

  test('a normal or unmarked day pauses nothing', () => {
    expect(pausedOn('normal', work)).toBe(false);
    expect(pausedOn(undefined, work)).toBe(false);
  });
});
