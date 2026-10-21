import { describe, expect, test } from 'bun:test';

import type { HabitDayState, Routine } from './model';
import { todayRows } from './today-rows';

let nextId = 1;
const habit = (h: Partial<HabitDayState>): HabitDayState => ({
  id: nextId++,
  name: 'Habit',
  type: 'check',
  category: 'maintenance',
  pillar: null,
  routineId: null,
  sortOrder: 0,
  schedule: { kind: 'days', days: 0b1111111 },
  quota: null,
  whenThen: null,
  unit: null,
  checkAt: null,
  autoCheck: null,
  isFocus: false,
  archived: false,
  createdDay: '2026-10-01',
  value: 0,
  target: 1,
  done: false,
  missed: false,
  paused: false,
  lastLogTs: null,
  recent: [],
  streak: null,
  week: null,
  ...h,
});

const routine = (id: number, trigger: Routine['trigger'], name = 'Routine'): Routine => ({
  id,
  name,
  sortOrder: id,
  trigger,
});

describe('Today rows', () => {
  const routines = [routine(7, 'wake_up'), routine(8, 'night'), routine(9, 'custom', 'Gym prep')];

  test('every habit today, each routine one row, protocols left out', () => {
    const rows = todayRows(
      [
        habit({ name: 'AI course', type: 'timed', category: 'growth', value: 20, target: 60 }),
        habit({ name: 'Water', routineId: 7, value: 1, done: true }),
        habit({ name: 'Vitamin', routineId: 7 }),
        habit({ name: 'Hair care', routineId: 8 }),
        habit({ name: 'Shoes', routineId: 9, done: true }),
        habit({ name: 'Floss' }),
        habit({ name: 'No Junk until work', type: 'avoid', category: 'growth' }),
        habit({ name: 'Pages', type: 'count', category: 'growth', unit: 'pages', target: 20 }),
      ],
      routines,
    );
    expect(rows.map((r) => `${r.name} · ${r.amount}`)).toEqual([
      'Wake-up · 1 / 2',
      'AI course · 20 / 60m',
      'Floss · 0 / 1',
      'Pages · 0 / 20 pages',
      'Gym prep · 1 / 1',
      'Night · 0 / 1',
    ]);
    expect(rows.map((r) => r.done)).toEqual([false, false, false, false, true, false]);
  });

  test('a routine with nothing today has no row; one all paused shows paused', () => {
    const rows = todayRows([habit({ name: 'Water', routineId: 7, paused: true })], routines);
    expect(rows).toEqual([
      { key: 'routine:7', name: 'Wake-up', amount: '0 / 0', done: false, paused: true },
    ]);
  });
});
