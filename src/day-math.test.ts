// Property tests for the logical day (04:00 → 04:00): dayOf, dayWindow and timestampAt must
// agree everywhere, including DST changes (an hour, or half an hour, gained or lost).

import { describe, expect, test } from 'bun:test';

import { addDays, dayOf, timestampAt, weekStart } from '@/time';
import { dayWindow } from '@/tracking/derive';

const ZONES = [
  'Asia/Kolkata',
  'UTC',
  'Europe/London',
  'America/New_York',
  'Australia/Lord_Howe', // 30-minute DST
  'Pacific/Chatham', // +12:45 / +13:45
];
const HOUR = 3_600_000;

describe.each(ZONES)('%s', (timeZone) => {
  for (const boundaryHour of [4, 0, 2]) {
    const config = { boundaryHour, timeZone };

    test(`boundary ${boundaryHour}: windows tile the year, and dayOf matches them`, () => {
      let day = '2026-01-01';
      for (let i = 0; i < 366; i++) {
        const w = dayWindow(day, config);
        const next = dayWindow(addDays(day, 1), config);
        // No gap, no overlap, 23–25 hours long.
        expect(w.end).toBe(next.start);
        expect(w.end - w.start).toBeGreaterThanOrEqual(23 * HOUR);
        expect(w.end - w.start).toBeLessThanOrEqual(25 * HOUR);
        // Every instant in the window is that day; the instant before is the day before.
        for (const ts of [w.start, w.start + 1, (w.start + w.end) / 2, w.end - 1]) {
          expect(dayOf(ts, config)).toBe(day);
        }
        expect(dayOf(w.start - 1, config)).toBe(addDays(day, -1));
        day = addDays(day, 1);
      }
    });
  }

  test('a time of day lands inside its logical day (03:30 is the night after)', () => {
    const config = { boundaryHour: 4, timeZone };
    for (let day = '2026-03-01'; day < '2026-12-01'; day = addDays(day, 1)) {
      const w = dayWindow(day, config);
      for (const time of ['04:00', '11:00', '23:59', '00:00', '01:30', '03:59']) {
        const ts = timestampAt(day, time, config);
        expect(ts).toBeGreaterThanOrEqual(w.start);
        expect(ts).toBeLessThan(w.end);
      }
    }
  });
});

test('weeks start on the configured weekday and are 7 days', () => {
  for (let day = '2026-01-01'; day < '2027-01-01'; day = addDays(day, 1)) {
    const monday = weekStart(day, 1);
    expect(new Date(`${monday}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(monday <= day && day < addDays(monday, 7)).toBe(true);
  }
});
