import { describe, expect, test } from 'bun:test';

import { EVERY_DAY } from './model';
import { dayName, pastDays } from './past-days';

// 2026-10-30 is a Friday.
const today = '2026-10-30';

describe('pastDays', () => {
  test('the last week, newest first, without today', () => {
    const habit = {
      schedule: { kind: 'days', days: EVERY_DAY } as const,
      createdDay: '2026-01-01',
    };
    expect(pastDays(habit, today)).toEqual([
      '2026-10-29',
      '2026-10-28',
      '2026-10-27',
      '2026-10-26',
      '2026-10-25',
      '2026-10-24',
      '2026-10-23',
    ]);
  });

  test('stops at the day the habit was created', () => {
    const habit = {
      schedule: { kind: 'days', days: EVERY_DAY } as const,
      createdDay: '2026-10-28',
    };
    expect(pastDays(habit, today)).toEqual(['2026-10-29', '2026-10-28']);
    expect(pastDays({ ...habit, createdDay: today }, today)).toEqual([]);
  });

  test('skips days the habit was not scheduled on', () => {
    // Monday (bit 0) and Wednesday (bit 2).
    const habit = { schedule: { kind: 'days', days: 0b101 } as const, createdDay: '2026-01-01' };
    expect(pastDays(habit, today)).toEqual(['2026-10-28', '2026-10-26']);
  });

  test('weekly habits can be fixed on any day', () => {
    const habit = {
      schedule: { kind: 'weekly', timesPerWeek: 3 } as const,
      createdDay: '2026-01-01',
    };
    expect(pastDays(habit, today)).toHaveLength(7);
  });
});

describe('dayName', () => {
  test('today, yesterday, then the date', () => {
    expect(dayName(today, today)).toBe('Today');
    expect(dayName('2026-10-29', today)).toBe('Yesterday');
    expect(dayName('2026-10-28', today)).toBe('Wed, 28 Oct');
  });
});
