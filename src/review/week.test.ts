import { describe, expect, test } from 'bun:test';

import { EVERY_DAY, type Habit } from '@/habits/model';
import { habitOn, pendingQuota, type QuotaChange, quotaOn } from '@/habits/quota';
import { addDays, type Day } from '@/time';
import type { DayStats } from '@/tracking/report';

import {
  type HabitWeekInput,
  habitKept,
  lowerQuota,
  mostCommon,
  oneChange,
  quotaTotals,
  reviewWeek,
  successSeries,
  trackingWeek,
  weekKept,
  weekNumber,
} from './week';

// 2026-10-16 is a Friday; its week starts Monday 2026-10-12.
const TODAY = '2026-10-16';
const THIS_WEEK = '2026-10-12';
const LAST_WEEK = '2026-10-05';

let nextId = 1;
function habit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: nextId++,
    name: 'Reading',
    type: 'check',
    category: 'growth',
    pillar: null,
    routineId: null,
    sortOrder: 0,
    schedule: { kind: 'days', days: EVERY_DAY },
    quota: null,
    whenThen: null,
    unit: null,
    checkAt: null,
    autoCheck: null,
    isFocus: false,
    archived: false,
    createdDay: '2026-09-28',
    ...overrides,
  };
}

function input(
  habits: Habit[],
  values: Record<number, Record<Day, number>>,
  extra: Partial<HabitWeekInput> = {},
): HabitWeekInput {
  return {
    habits,
    changes: [],
    totals: new Map(
      Object.entries(values).map(([id, byDay]) => [Number(id), new Map(Object.entries(byDay))]),
    ),
    marked: new Map(),
    today: TODAY,
    weekStartsOn: 1,
    ...extra,
  };
}

const days = (start: Day, n: number, value: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(start, i), value]));

describe('quota history', () => {
  const h = habit({ type: 'timed', quota: 30 });
  const changes: QuotaChange[] = [
    { id: 1, habitId: h.id, fromDay: '2026-10-12', quota: 20 },
    { id: 2, habitId: h.id, fromDay: '2026-10-19', quota: 15 },
  ];

  test('a day keeps the quota in force then; created quota before any change', () => {
    expect(quotaOn(h, changes, '2026-10-11')).toBe(30);
    expect(quotaOn(h, changes, '2026-10-12')).toBe(20);
    expect(quotaOn(h, changes, TODAY)).toBe(20);
    expect(quotaOn(h, changes, '2026-10-19')).toBe(15);
    expect(pendingQuota(h, changes, TODAY)?.quota).toBe(15);
    expect(pendingQuota(h, changes, '2026-10-19')).toBeNull();
  });

  test('the latest-written change in force wins (an edit today overrides one from earlier)', () => {
    const edited = [...changes, { id: 3, habitId: h.id, fromDay: TODAY, quota: 45 }];
    expect(quotaOn(h, edited, TODAY)).toBe(45);
    // Written after next week's change, so it wins next week too.
    expect(quotaOn(h, edited, '2026-10-19')).toBe(45);
    expect(habitOn(h, edited, '2026-10-01')).toBe(h);
  });
});

describe('success rate', () => {
  test('kept of scheduled, days after today not judged, today only once kept', () => {
    const read = habit();
    // Mon–Thu: kept Mon, Tue, Thu; Fri (today) not yet.
    const week = input([read], {
      [read.id]: { '2026-10-12': 1, '2026-10-13': 1, '2026-10-15': 1 },
    });
    expect(weekKept(week, THIS_WEEK)).toEqual({ kept: 3, scheduled: 4, rate: 0.75 });
    // Today done: it counts.
    const done = input([read], { [read.id]: { ...days(THIS_WEEK, 5, 1) } });
    expect(weekKept(done, THIS_WEEK)).toEqual({ kept: 5, scheduled: 5, rate: 1 });
  });

  test('sick days are left out', () => {
    const read = habit();
    const week = input(
      [read],
      { [read.id]: { '2026-10-12': 1 } },
      {
        marked: new Map([
          ['2026-10-13', 'sick'],
          ['2026-10-14', 'sick'],
        ]),
      },
    );
    expect(weekKept(week, THIS_WEEK)).toEqual({ kept: 1, scheduled: 2, rate: 0.5 });
  });

  test('a day off leaves out work only', () => {
    const read = habit();
    const focus = habit({ type: 'timed', quota: 60, isFocus: true });
    const noJunk = habit({ type: 'avoid', autoCheck: 'no_junk_until_work' });
    const bedtime = habit({ type: 'avoid', autoCheck: 'bedtime_off' });
    const week = input(
      [read, focus, noJunk, bedtime],
      {
        [read.id]: { '2026-10-12': 1 },
        [focus.id]: { '2026-10-12': 60 },
        [noJunk.id]: { '2026-10-12': 1 },
        [bedtime.id]: { '2026-10-12': 1 },
      },
      { today: '2026-10-13', marked: new Map([['2026-10-13', 'off']]) },
    );
    // Monday all kept. Tuesday off, today, not yet done: today never counts against.
    expect(weekKept(week, THIS_WEEK)).toEqual({ kept: 4, scheduled: 4, rate: 1 });
    const later = { ...week, today: TODAY };
    expect(habitKept(later, read, THIS_WEEK)).toEqual({ kept: 1, scheduled: 4 });
    expect(habitKept(later, bedtime, THIS_WEEK)).toEqual({ kept: 1, scheduled: 4 });
    expect(habitKept(later, focus, THIS_WEEK)).toEqual({ kept: 1, scheduled: 3 });
    expect(habitKept(later, noJunk, THIS_WEEK)).toEqual({ kept: 1, scheduled: 3 });
    // The week's focus quota: six days of 60, Tuesday left out.
    expect(quotaTotals(later, THIS_WEEK).find((q) => q.habit === focus)?.target).toBe(360);
  });

  test('maintenance habits are not judged; protocols are', () => {
    const water = habit({ category: 'maintenance' });
    const noJunk = habit({ type: 'avoid', category: 'maintenance' });
    const week = input([water, noJunk], {
      [water.id]: days(LAST_WEEK, 7, 1),
      [noJunk.id]: { ...days(LAST_WEEK, 5, 1), '2026-10-10': -1 },
    });
    // Unmarked Sunday is not kept.
    expect(weekKept(week, LAST_WEEK)).toEqual({ kept: 5, scheduled: 7, rate: 5 / 7 });
  });

  test('a quota is judged by the quota in force that day', () => {
    const read = habit({ type: 'timed', quota: 30 });
    const changes = [{ id: 1, habitId: read.id, fromDay: '2026-10-08', quota: 20 }];
    // 20 minutes every day: short of 30 Mon–Wed, enough from Thursday on.
    const week = input([read], { [read.id]: days(LAST_WEEK, 7, 20) }, { changes });
    expect(weekKept(week, LAST_WEEK)).toEqual({ kept: 4, scheduled: 7, rate: 4 / 7 });
  });

  test('a weekly habit counts its target once the week is over, only what is done before', () => {
    const music = habit({ schedule: { kind: 'weekly', timesPerWeek: 3 } });
    const week = input([music], {
      [music.id]: { '2026-10-06': 1, '2026-10-13': 1, '2026-10-14': 1, '2026-10-15': 1 },
    });
    expect(habitKept(week, music, LAST_WEEK)).toEqual({ kept: 1, scheduled: 3 });
    expect(habitKept(week, music, THIS_WEEK)).toEqual({ kept: 3, scheduled: 3 });
  });

  test('a habit made mid-week is judged from its first day; series starts at week 1', () => {
    const read = habit({ createdDay: '2026-10-08' });
    const week = input([read], { [read.id]: days('2026-10-08', 4, 1) });
    expect(weekKept(week, LAST_WEEK)).toEqual({ kept: 4, scheduled: 4, rate: 1 });
    expect(successSeries(week, THIS_WEEK).map((w) => w.start)).toEqual([LAST_WEEK, THIS_WEEK]);
    expect(weekNumber(week, THIS_WEEK)).toBe(2);
  });
});

describe('quota totals and the one change', () => {
  const read = habit({ type: 'timed', quota: 30, name: 'Reading' });
  const week = input([read], {
    [read.id]: { '2026-10-05': 30, '2026-10-06': 10, '2026-10-08': 45 },
  });
  const quotas = quotaTotals(week, LAST_WEEK);
  const tracking = trackingWeek([]);

  test('a habit made after the week has no card for it', () => {
    const later = habit({ type: 'timed', quota: 30, createdDay: '2026-10-13' });
    expect(quotaTotals(input([later], {}), LAST_WEEK)).toEqual([]);
  });

  test('total vs the week quota', () => {
    expect(quotas).toHaveLength(1);
    expect(quotas[0]).toMatchObject({ total: 85, target: 210, quota: 30 });
    expect(quotas[0].kept).toEqual({ kept: 2, scheduled: 7 });
  });

  test('a quota kept under half its days gets a smaller one', () => {
    const change = oneChange({
      quotas,
      tracking,
      topReason: 'groggy',
      appLabel: (a) => a,
      nextWeek: '2026-10-19',
    });
    expect(change).toEqual({
      kind: 'quota',
      habitId: read.id,
      from: 30,
      to: 20,
      why: 'READING · KEPT 2 OF 7 DAYS',
      text: 'Reading 30m → 20m',
      rule: 'Reading · 20m a day from Mon 19 Oct',
    });
    expect(lowerQuota(read, 10)).toBe(5);
    expect(lowerQuota(read, 5)).toBe(5);
  });

  test('otherwise Slips → the top reason, then the top trigger', () => {
    const slipping = { ...tracking, slips: 3, topTrigger: 'com.instagram.android' };
    const args = { quotas: [], tracking: slipping, appLabel: () => 'Instagram', nextWeek: TODAY };
    expect(oneChange({ ...args, topReason: 'groggy' })).toMatchObject({
      kind: 'rule',
      rule: 'Wake-up routine before the phone',
    });
    expect(oneChange({ ...args, topReason: 'real' })).toMatchObject({
      rule: 'No Instagram before the first focus block',
    });
    expect(oneChange({ ...args, tracking: { ...slipping, slips: 1 }, topReason: null })).toBeNull();
  });
});

describe('tracking week', () => {
  const stat = (over: Partial<DayStats>): DayStats =>
    ({
      day: TODAY,
      hasData: true,
      chill: { status: 'earned' },
      firstJunk: null,
      firstJunkAfterWake: null,
      focus: 0,
      junk: 0,
      dayType: 'normal',
      ...over,
    }) as DayStats;

  test('counts earned and Slips on normal days, totals every day', () => {
    const week = trackingWeek([
      stat({ focus: 120, junk: 30, firstJunkAfterWake: 200 }),
      stat({
        chill: { status: 'slip' } as DayStats['chill'],
        firstJunk: { at: 0, app: 'ig' },
        firstJunkAfterWake: 20,
        junk: 90,
      }),
      stat({
        chill: { status: 'slip' } as DayStats['chill'],
        firstJunk: { at: 0, app: 'ig' },
        junk: 60,
      }),
      stat({ dayType: 'sick', chill: { status: 'excused' } as DayStats['chill'], junk: 100 }),
    ]);
    expect(week).toMatchObject({
      earned: 1,
      slips: 2,
      firstJunkAfterWake: 110,
      focus: 120,
      junk: 280,
      topTrigger: 'ig',
    });
  });

  test('mostCommon breaks ties by first seen', () => {
    expect(mostCommon(['a', 'b', 'b', 'a', null])).toBe('a');
    expect(mostCommon([null])).toBeNull();
  });
});

test('the review opens on this week from its last day, last week before', () => {
  expect(reviewWeek(TODAY, 1)).toBe(LAST_WEEK);
  expect(reviewWeek('2026-10-18', 1)).toBe(THIS_WEEK);
  expect(reviewWeek('2026-10-17', 0)).toBe('2026-10-11');
});
