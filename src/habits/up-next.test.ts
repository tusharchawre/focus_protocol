import { describe, expect, test } from 'bun:test';

import type { HabitDayState } from './model';
import { pickUpNext } from './up-next';

let nextId = 1;
const habit = (overrides: Partial<HabitDayState>): HabitDayState => ({
  id: nextId++,
  name: 'Habit',
  type: 'timed',
  category: 'growth',
  pillar: null,
  routineId: null,
  sortOrder: 0,
  schedule: { kind: 'days', days: 127 },
  quota: 60,
  whenThen: null,
  unit: null,
  checkAt: null,
  autoCheck: null,
  isFocus: false,
  archived: false,
  createdDay: '2026-10-01',
  value: 0,
  target: 60,
  done: false,
  missed: false,
  paused: false,
  lastLogTs: null,
  recent: [],
  streak: null,
  week: null,
  ...overrides,
});

describe('up next', () => {
  test('timed before counts, started before untouched', () => {
    const count = habit({ name: 'Pages', type: 'count', value: 8, sortOrder: 0 });
    const fresh = habit({ name: 'Music', sortOrder: 1 });
    const started = habit({ name: 'AI course', value: 30, sortOrder: 2 });
    expect(pickUpNext([count, fresh, started])?.name).toBe('AI course');
    expect(pickUpNext([count, fresh])?.name).toBe('Music');
    expect(pickUpNext([count])?.name).toBe('Pages');
  });

  test('skips done, weekly targets met, maintenance and checks', () => {
    const list = [
      habit({ name: 'Done', done: true }),
      habit({ name: 'Weekly met', week: { done: 2, target: 2 } }),
      habit({ name: 'Upkeep', category: 'maintenance' }),
      habit({ name: 'Gym', type: 'check' }),
    ];
    expect(pickUpNext(list)).toBeNull();
  });
});
