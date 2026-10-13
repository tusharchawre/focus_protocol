import { describe, expect, test } from 'bun:test';

import { isRoutineLater, routineStartTime } from './routine-window';

const settings = {
  dayBoundaryHour: 4,
  timeZone: 'Asia/Kolkata',
  wakeTarget: '11:00',
  wakeRoutineOpenHours: 4,
  bedtimeProtocol: '04:00',
  nightRoutineLeadMinutes: 120,
};

/** Epoch ms for an IST wall-clock time. */
const ist = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);

describe('isRoutineLater', () => {
  test('night routine is later all day, until its 2 AM window', () => {
    expect(isRoutineLater('night', ist('2026-10-13', '04:30'), settings)).toBe(true);
    expect(isRoutineLater('night', ist('2026-10-13', '22:00'), settings)).toBe(true);
    expect(isRoutineLater('night', ist('2026-10-14', '01:59'), settings)).toBe(true);
    expect(isRoutineLater('night', ist('2026-10-14', '02:00'), settings)).toBe(false);
    expect(isRoutineLater('night', ist('2026-10-14', '03:30'), settings)).toBe(false);
  });

  test('wake-up opens at the day boundary, so it is never later', () => {
    expect(isRoutineLater('wake_up', ist('2026-10-13', '04:00'), settings)).toBe(false);
    expect(isRoutineLater('wake_up', ist('2026-10-13', '20:00'), settings)).toBe(false);
  });

  test('earlier bedtime moves the window before midnight', () => {
    const early = { ...settings, bedtimeProtocol: '00:30' };
    expect(isRoutineLater('night', ist('2026-10-13', '22:29'), early)).toBe(true);
    expect(isRoutineLater('night', ist('2026-10-13', '22:30'), early)).toBe(false);
  });

  test('custom routines have no window', () => {
    expect(isRoutineLater('custom', ist('2026-10-13', '10:00'), settings)).toBe(false);
  });
});

describe('routineStartTime', () => {
  test('window start as HH:MM', () => {
    expect(routineStartTime('night', settings)).toBe('02:00');
    expect(routineStartTime('night', { ...settings, bedtimeProtocol: '00:30' })).toBe('22:30');
    expect(routineStartTime('custom', settings)).toBeNull();
  });
});
