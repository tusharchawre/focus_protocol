import { describe, expect, test } from 'bun:test';

import { EVERY_DAY, type Habit } from '@/habits/model';
import { habitOn, pendingQuota, type QuotaChange, quotaOn } from '@/habits/quota';
import { addDays, type Day } from '@/time';

import { type HabitWeekInput, reviewWeeks, shownWeek, weekRows } from './week';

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

describe('which week', () => {
  // The bug: first habit on Tue 13 Oct, opened Wed 21 Oct. The review opened on last week
  // ("Week 1") until Sunday and its later arrow stopped there, so week 2 never showed.
  const firstHabit = habit({ createdDay: '2026-10-13' });
  const range = reviewWeeks({ habits: [firstHabit], weekStartsOn: 1, today: '2026-10-21' });

  test('opens on this week, so far, mid-week', () => {
    expect(range).toEqual({ first: '2026-10-12', latest: '2026-10-19' });
    expect(shownWeek(range, null)).toBe('2026-10-19');
  });

  test('browses back to the first week and forward to this week, no further', () => {
    expect(shownWeek(range, '2026-10-12')).toBe('2026-10-12');
    expect(shownWeek(range, '2026-10-19')).toBe('2026-10-19');
    expect(shownWeek(range, '2026-10-26')).toBe('2026-10-19');
    expect(shownWeek(range, '2026-10-05')).toBe('2026-10-19');
  });

  test('rolls into the new week on its first day', () => {
    const monday = reviewWeeks({ habits: [firstHabit], weekStartsOn: 1, today: '2026-10-26' });
    expect(shownWeek(monday, null)).toBe('2026-10-26');
  });

  test('a Sunday start, and no habits yet', () => {
    expect(reviewWeeks({ habits: [firstHabit], weekStartsOn: 0, today: '2026-10-21' })).toEqual({
      first: '2026-10-11',
      latest: '2026-10-18',
    });
    expect(reviewWeeks({ habits: [], weekStartsOn: 1, today: '2026-10-21' })).toEqual({
      first: '2026-10-19',
      latest: '2026-10-19',
    });
  });
});

describe('week rows', () => {
  test('timed: minutes so far against the week of quotas', () => {
    const h = habit({ type: 'timed', quota: 30 });
    // Mon–Fri logged 20m a day; the week's target is 7 × 30m.
    const [row] = weekRows(input([h], { [h.id]: days(THIS_WEEK, 5, 20) }), THIS_WEEK);
    expect(row).toMatchObject({ total: 100, target: 210 });
  });

  test('count and check habits; days after today count toward the target only', () => {
    const pages = habit({ type: 'count', quota: 20, unit: 'pages' });
    const gym = habit({ type: 'check', schedule: { kind: 'days', days: 0b0010101 } });
    const rows = weekRows(
      input([pages, gym], {
        [pages.id]: { '2026-10-12': 25, '2026-10-17': 40 },
        [gym.id]: { '2026-10-12': 1, '2026-10-14': 1 },
      }),
      THIS_WEEK,
    );
    expect(rows.map((r) => [r.habit.id, r.total, r.target])).toEqual([
      [pages.id, 25, 140],
      [gym.id, 2, 3],
    ]);
  });

  test('growth habits only: no maintenance, routines or protocols', () => {
    const water = habit({ name: 'Water', category: 'maintenance', routineId: 4 });
    const ai = habit({ name: 'AI course', type: 'timed', quota: 60 });
    const protocol = habit({ name: 'No Junk', type: 'avoid', autoCheck: 'no_junk_until_work' });
    const rows = weekRows(input([ai, protocol, water], {}), THIS_WEEK);
    expect(rows.map((r) => r.habit.name)).toEqual(['AI course']);
  });

  test('a habit made after the week has no row; one made mid-week counts from then', () => {
    const later = habit({ createdDay: '2026-10-20' });
    const midWeek = habit({ type: 'timed', quota: 30, createdDay: '2026-10-15' });
    const rows = weekRows(input([later, midWeek], {}), THIS_WEEK);
    expect(rows.map((r) => [r.habit.id, r.target])).toEqual([[midWeek.id, 4 * 30]]);
  });

  test('sick days leave every habit out; a day off only work', () => {
    const focus = habit({ type: 'timed', quota: 60, isFocus: true });
    const reading = habit({ type: 'timed', quota: 30 });
    const marked = new Map([
      ['2026-10-13', 'sick' as const],
      ['2026-10-14', 'off' as const],
    ]);
    const rows = weekRows(input([focus, reading], {}, { marked }), THIS_WEEK);
    expect(rows.map((r) => r.target)).toEqual([5 * 60, 6 * 30]);
  });

  test('each day by the quota in force then; a weekly habit by its count', () => {
    const h = habit({ type: 'timed', quota: 30 });
    const changes: QuotaChange[] = [{ id: 1, habitId: h.id, fromDay: '2026-10-15', quota: 20 }];
    expect(weekRows(input([h], {}, { changes }), THIS_WEEK)[0].target).toBe(3 * 30 + 4 * 20);
    const weekly = habit({ schedule: { kind: 'weekly', timesPerWeek: 3 } });
    const row = weekRows(
      input([weekly], { [weekly.id]: { '2026-10-12': 1, '2026-10-13': 1 } }),
      THIS_WEEK,
    )[0];
    expect(row).toMatchObject({ total: 2, target: 3 });
  });

  test('last week is whole', () => {
    const h = habit({ type: 'timed', quota: 30 });
    const [row] = weekRows(input([h], { [h.id]: days(LAST_WEEK, 7, 30) }), LAST_WEEK);
    expect(row).toMatchObject({ total: 210, target: 210 });
  });
});

describe('7-dot strip', () => {
  test('done, partial, missed, paused and open, Mon–Sun', () => {
    // Fri 16 is today. Mon done, Tue partial, Wed nothing (missed), Thu sick (paused), Fri open
    // (today, nothing yet), Sat and Sun to come.
    const h = habit({ type: 'timed', quota: 30 });
    const marked = new Map([['2026-10-15', 'sick' as const]]);
    const [row] = weekRows(
      input([h], { [h.id]: { '2026-10-12': 30, '2026-10-13': 10 } }, { marked }),
      THIS_WEEK,
    );
    expect(row.days).toEqual(['done', 'partial', 'missed', 'paused', 'open', 'open', 'open']);
  });

  test('a day off pauses only work habits; days before the habit and unscheduled days are open', () => {
    const focus = habit({ type: 'timed', quota: 60, isFocus: true });
    const gym = habit({
      type: 'check',
      schedule: { kind: 'days', days: 0b0001001 },
      createdDay: '2026-10-13',
    });
    const marked = new Map([['2026-10-13', 'off' as const]]);
    const rows = weekRows(input([focus, gym], {}, { marked }), THIS_WEEK);
    expect(rows.map((r) => r.days.slice(0, 5))).toEqual([
      ['missed', 'paused', 'missed', 'missed', 'open'],
      // Gym is Mondays and Thursdays, made on Tuesday: only Thursday was asked for.
      ['open', 'open', 'open', 'missed', 'open'],
    ]);
  });

  test('a weekly habit is never missed on a given day; a day goes by its quota then', () => {
    const h = habit({ type: 'timed', quota: 30, schedule: { kind: 'weekly', timesPerWeek: 3 } });
    const changes: QuotaChange[] = [{ id: 1, habitId: h.id, fromDay: '2026-10-14', quota: 20 }];
    const [row] = weekRows(
      input([h], { [h.id]: { '2026-10-13': 20, '2026-10-14': 20 } }, { changes }),
      THIS_WEEK,
    );
    expect(row.days.slice(0, 5)).toEqual(['open', 'partial', 'done', 'open', 'open']);
  });
});
