import { describe, expect, test } from 'bun:test';

import {
  addDays,
  clockParts,
  dayOf,
  daysBetween,
  formatClock,
  formatDayLabel,
  formatMinutes,
  formatTimeOfDay,
  isLaterToday,
  isWithinMinutes,
  minuteOfDay,
  parseTimeOfDay,
  timestampAt,
  weekdayOf,
  weekStart,
} from './time';

const IST = { boundaryHour: 4, timeZone: 'Asia/Kolkata' }; // UTC+5:30, no DST

/** Epoch ms for a wall-clock time at a fixed UTC offset ("+05:30"). */
const at = (iso: string, offset: string) => Date.parse(`${iso}${offset}`);

describe('dayOf, 4 AM boundary in IST', () => {
  test('3:59 AM belongs to the previous day', () => {
    expect(dayOf(at('2026-10-13T03:59:00', '+05:30'), IST)).toBe('2026-10-12');
  });

  test('4:00 AM starts the new day', () => {
    expect(dayOf(at('2026-10-13T04:00:00', '+05:30'), IST)).toBe('2026-10-13');
  });

  test('11 PM is the same day', () => {
    expect(dayOf(at('2026-10-12T23:00:00', '+05:30'), IST)).toBe('2026-10-12');
  });

  test('midnight belongs to the previous day', () => {
    expect(dayOf(at('2026-10-13T00:00:00', '+05:30'), IST)).toBe('2026-10-12');
  });

  test('uses the local date, not the UTC date', () => {
    // 2026-01-01 10:30 IST is 05:00 UTC; 2026-01-01 02:00 IST is 2025-12-31 20:30 UTC.
    expect(dayOf(at('2026-01-01T10:30:00', '+05:30'), IST)).toBe('2026-01-01');
    expect(dayOf(at('2026-01-01T02:00:00', '+05:30'), IST)).toBe('2025-12-31');
  });
});

describe('dayOf, other settings', () => {
  test('2 AM boundary', () => {
    const config = { boundaryHour: 2, timeZone: 'Asia/Kolkata' };
    expect(dayOf(at('2026-10-13T01:59:00', '+05:30'), config)).toBe('2026-10-12');
    expect(dayOf(at('2026-10-13T02:00:00', '+05:30'), config)).toBe('2026-10-13');
    expect(dayOf(at('2026-10-13T03:00:00', '+05:30'), config)).toBe('2026-10-13');
  });

  test('midnight boundary behaves like a normal calendar day', () => {
    const config = { boundaryHour: 0, timeZone: 'Asia/Kolkata' };
    expect(dayOf(at('2026-10-13T00:00:00', '+05:30'), config)).toBe('2026-10-13');
    expect(dayOf(at('2026-10-12T23:59:00', '+05:30'), config)).toBe('2026-10-12');
  });

  test('another timezone: same instant, different day', () => {
    // 2026-10-13 06:00 IST = 2026-10-12 20:30 in New York (EDT, -04:00).
    const ts = at('2026-10-13T06:00:00', '+05:30');
    expect(dayOf(ts, IST)).toBe('2026-10-13');
    expect(dayOf(ts, { boundaryHour: 4, timeZone: 'America/New_York' })).toBe('2026-10-12');
  });

  test('DST: uses wall-clock hour on the spring-forward day', () => {
    // New York jumps 02:00 → 03:00 on 2026-03-08. 03:30 EDT is still before 4 AM.
    const ny = { boundaryHour: 4, timeZone: 'America/New_York' };
    expect(dayOf(at('2026-03-08T03:30:00', '-04:00'), ny)).toBe('2026-03-07');
    expect(dayOf(at('2026-03-08T04:00:00', '-04:00'), ny)).toBe('2026-03-08');
  });
});

describe('day helpers', () => {
  test('addDays crosses months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  test('daysBetween', () => {
    expect(daysBetween('2026-10-01', '2026-10-13')).toBe(12);
    expect(daysBetween('2026-10-13', '2026-10-01')).toBe(-12);
  });

  test('weekdayOf is Monday-based', () => {
    expect(weekdayOf('2026-10-12')).toBe(0); // Monday
    expect(weekdayOf('2026-10-18')).toBe(6); // Sunday
  });

  test('weekStart with Monday start', () => {
    expect(weekStart('2026-10-15', 1)).toBe('2026-10-12');
    expect(weekStart('2026-10-12', 1)).toBe('2026-10-12');
    expect(weekStart('2026-10-18', 1)).toBe('2026-10-12');
  });

  test('weekStart with Sunday start', () => {
    expect(weekStart('2026-10-15', 0)).toBe('2026-10-11');
    expect(weekStart('2026-10-18', 0)).toBe('2026-10-18');
  });
});

describe('formatTimeOfDay', () => {
  test('formats 24h times for display', () => {
    expect(formatTimeOfDay('04:00')).toBe('4 AM');
    expect(formatTimeOfDay('00:00')).toBe('12 AM');
    expect(formatTimeOfDay('12:00')).toBe('12 PM');
    expect(formatTimeOfDay('19:30')).toBe('7:30 PM');
  });
});

describe('time-of-day helpers', () => {
  test('minuteOfDay uses the given timezone', () => {
    const ts = at('2026-10-13T02:30:00', '+05:30');
    expect(minuteOfDay(ts, 'Asia/Kolkata')).toBe(150);
    expect(minuteOfDay(ts, 'UTC')).toBe(21 * 60);
  });

  test('parseTimeOfDay', () => {
    expect(parseTimeOfDay('04:00')).toBe(240);
    expect(parseTimeOfDay('19:30')).toBe(1170);
  });

  test('isWithinMinutes handles windows that wrap past midnight', () => {
    expect(isWithinMinutes(600, 240, 900)).toBe(true);
    expect(isWithinMinutes(900, 240, 900)).toBe(false);
    // 23:00–02:00
    expect(isWithinMinutes(30, 1380, 120)).toBe(true);
    expect(isWithinMinutes(1400, 1380, 120)).toBe(true);
    expect(isWithinMinutes(600, 1380, 120)).toBe(false);
  });
});

describe('timestampAt', () => {
  test('evening time on a logical day, IST', () => {
    expect(timestampAt('2026-10-13', '22:00', IST)).toBe(at('2026-10-13T22:00:00', '+05:30'));
  });

  test('times before the boundary land on the next calendar date', () => {
    expect(timestampAt('2026-10-13', '01:30', IST)).toBe(at('2026-10-14T01:30:00', '+05:30'));
    expect(dayOf(timestampAt('2026-10-13', '01:30', IST), IST)).toBe('2026-10-13');
  });

  test('other timezone and boundary', () => {
    const ny = { boundaryHour: 2, timeZone: 'America/New_York' };
    expect(timestampAt('2026-07-15', '10:00', ny)).toBe(at('2026-07-15T10:00:00', '-04:00'));
    expect(timestampAt('2026-01-15', '10:00', ny)).toBe(at('2026-01-15T10:00:00', '-05:00'));
  });

  test('round-trips through minuteOfDay', () => {
    const ts = timestampAt('2026-10-13', '07:45', IST);
    expect(minuteOfDay(ts, 'Asia/Kolkata')).toBe(7 * 60 + 45);
  });
});

describe('formatDayLabel', () => {
  test('short weekday, day, month', () => {
    expect(formatDayLabel('2026-10-13')).toBe('Tue, 13 Oct');
    expect(formatDayLabel('2027-01-03')).toBe('Sun, 3 Jan');
  });
});

describe('isLaterToday', () => {
  test('evening check time is later in the morning, not after it passes', () => {
    expect(isLaterToday('22:00', at('2026-10-13T10:00:00', '+05:30'), IST)).toBe(true);
    expect(isLaterToday('22:00', at('2026-10-13T22:30:00', '+05:30'), IST)).toBe(false);
  });

  test('times after midnight still belong to tonight', () => {
    // 2 AM check, it's 11 PM: still ahead within the logical day (boundary 4 AM).
    expect(isLaterToday('02:00', at('2026-10-13T23:00:00', '+05:30'), IST)).toBe(true);
    expect(isLaterToday('02:00', at('2026-10-14T03:00:00', '+05:30'), IST)).toBe(false);
  });

  test('a check time on the boundary is the end of the day', () => {
    expect(isLaterToday('04:00', at('2026-10-13T10:00:00', '+05:30'), IST)).toBe(true);
    expect(isLaterToday('04:00', at('2026-10-14T03:59:00', '+05:30'), IST)).toBe(true);
  });
});

describe('formatting', () => {
  test('clock parts', () => {
    expect(clockParts(Date.parse('2026-10-14T13:40:00Z'), 'UTC')).toEqual({
      time: '1:40',
      period: 'PM',
    });
    expect(formatClock(Date.parse('2026-10-14T00:05:00Z'), 'UTC')).toBe('12:05 AM');
  });

  test('minutes', () => {
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(75)).toBe('1h 15m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatMinutes(90, { halfHours: true })).toBe('1.5h');
    expect(formatMinutes(75, { halfHours: true })).toBe('1h 15m');
  });
});
