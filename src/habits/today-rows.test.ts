import { describe, expect, test } from 'bun:test';

import type { HabitDayState } from './model';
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

describe('Today rows', () => {
  test('wake-up routine, then growth quotas; no protocols, no other maintenance', () => {
    const rows = todayRows(
      [
        habit({ name: 'AI course', type: 'timed', category: 'growth', value: 20, target: 60 }),
        habit({ name: 'Water', routineId: 7, value: 1, done: true }),
        habit({ name: 'Hair care', routineId: 8 }),
        habit({ name: 'No Junk until work', type: 'avoid', category: 'growth' }),
        habit({ name: 'Pages', type: 'count', category: 'growth', unit: 'pages', target: 20 }),
      ],
      7,
    );
    expect(rows.map((r) => `${r.name} · ${r.amount}`)).toEqual([
      'Water · 1 / 1',
      'AI course · 20 / 60m',
      'Pages · 0 / 20 pages',
    ]);
    expect(rows.map((r) => r.done)).toEqual([true, false, false]);
  });

  test('a growth habit in the wake-up routine shows once', () => {
    const rows = todayRows([habit({ name: 'Walk', category: 'growth', routineId: 7 })], 7);
    expect(rows).toHaveLength(1);
  });
});
