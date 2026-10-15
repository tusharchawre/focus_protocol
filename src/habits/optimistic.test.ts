import { expect, test } from 'bun:test';

import type { HabitDayState } from './model';
import { withTotal } from './optimistic';

const habit = (over: Partial<HabitDayState>): HabitDayState =>
  ({
    id: 1,
    name: 'Read',
    type: 'check',
    quota: null,
    value: 0,
    target: 1,
    done: false,
    missed: false,
    streak: 4,
    week: null,
    recent: [
      { day: '2026-10-14', value: 1 },
      { day: '2026-10-15', value: 0 },
    ],
    ...over,
  }) as HabitDayState;

test('a check shows done at once, with the streak and recent day updated', () => {
  const checked = withTotal(habit({}), 1);
  expect(checked).toMatchObject({ value: 1, done: true, streak: 5 });
  expect(checked.recent.at(-1)).toEqual({ day: '2026-10-15', value: 1 });
});

test('unchecking takes today back off the streak', () => {
  expect(withTotal(habit({ value: 1, done: true, streak: 5 }), 0)).toMatchObject({
    done: false,
    streak: 4,
  });
});

test('a count reaching its target is done; a protocol at −1 is missed', () => {
  expect(withTotal(habit({ type: 'count', quota: 20, target: 20, value: 15 }), 20)).toMatchObject({
    done: true,
  });
  expect(withTotal(habit({ type: 'avoid' }), -1)).toMatchObject({ missed: true, done: false });
});

test('the same total changes nothing', () => {
  const h = habit({});
  expect(withTotal(h, 0)).toBe(h);
});
