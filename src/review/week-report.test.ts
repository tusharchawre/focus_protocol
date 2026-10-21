import { describe, expect, test } from 'bun:test';

import { addDays, type Day } from '@/time';
import type { DayProfile } from '@/tracking/day-cache';
import type { FirstChill } from '@/tracking/derive';
import type { DayStats } from '@/tracking/report';

import { type WeekDayData, weekReport, weekWindow } from './week-report';

// 2026-10-16 is a Friday; its week starts Monday 2026-10-12.
const TODAY = '2026-10-16';
const WEEK = '2026-10-12';

const judged = (status: 'earned' | 'slip' | 'unknown'): FirstChill => ({
  status,
  at: 0,
  app: 'brave',
  rule: { kind: 'focus', minutes: 0, source: 'timer' },
  wouldSlip: status !== 'earned',
  reason: null,
  utilityAt: null,
});

function stats(day: Day, overrides: Partial<DayStats> = {}): DayStats {
  return {
    day,
    hasData: true,
    chill: judged('earned'),
    firstJunk: { at: 0, app: 'brave' },
    firstJunkMinute: 480,
    firstJunkAfterWake: 150,
    wake: { status: 'awake', at: 0, sleep: { start: 0, end: 0 }, settled: true } as DayStats['wake'],
    tail: 0,
    focusBefore: 60,
    focus: 120,
    junk: 60,
    other: 30,
    screen: 90,
    pickups: 40,
    dayType: 'normal',
    ...overrides,
  };
}

const hours = (at: number, minutes: number) =>
  Array.from({ length: 24 }, (_, h) => (h === at ? minutes : 0));

function data(s: DayStats, heat = hours(18, 30), profile: DayProfile | null = null): WeekDayData {
  return { day: s.day, stats: s, heat, profile };
}

describe('week window', () => {
  test('14 days ending on the week’s last day, or today in this week', () => {
    expect(weekWindow(WEEK, TODAY)).toHaveLength(14);
    expect(weekWindow(WEEK, TODAY)[0]).toBe(TODAY);
    expect(weekWindow(WEEK, TODAY).at(-1)).toBe(addDays(TODAY, -13));
    expect(weekWindow('2026-10-05', TODAY)[0]).toBe('2026-10-11');
  });
});

describe('stat line', () => {
  test('totals over normal days so far; Clean counts as Earned; marked days left out', () => {
    const days = [
      data(stats('2026-10-12', { focus: 100, junk: 50 })),
      data(stats('2026-10-13', { chill: judged('slip'), focus: 20, junk: 200 })),
      data(stats('2026-10-14', { chill: judged('unknown'), focus: 0, junk: 90 })),
      // Clean: no Junk all day.
      data(
        stats('2026-10-15', {
          chill: { status: 'notYet', utilityAt: null },
          firstJunk: null,
          focus: 60,
          junk: 0,
        }),
      ),
      // Today, no Junk yet: not judged.
      data(stats(TODAY, { chill: { status: 'notYet', utilityAt: null }, focus: 30, junk: 0 })),
      // Last week's Sunday is outside the week.
      data(stats('2026-10-11', { focus: 999 })),
    ];
    const sick = data(
      stats('2026-10-13', { dayType: 'sick', chill: judged('slip'), focus: 5, junk: 500 }),
    );
    expect(weekReport(WEEK, TODAY, days, 120).totals).toEqual({
      focus: 210,
      junk: 340,
      earned: 2,
      slip: 1,
      unknown: 1,
      judged: 4,
      marked: 0,
    });
    const withSick = weekReport(WEEK, TODAY, [...days.filter((d) => d.day !== '2026-10-13'), sick], 120);
    expect(withSick.totals).toMatchObject({ focus: 190, junk: 140, slip: 0, judged: 3, marked: 1 });
  });

  test('days to come are empty rows; nothing loaded reads as no data', () => {
    const report = weekReport(WEEK, TODAY, [data(stats('2026-10-12'))], 120);
    expect(report.trend.map((t) => t.stats?.day ?? null)).toEqual([
      '2026-10-12',
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(report.heat).toHaveLength(7);
    expect(report.heat[4]).toMatchObject({ day: TODAY, today: true });
  });
});

describe('heatmap', () => {
  test('peak over normal days only; marked rows muted', () => {
    const days = [
      data(stats('2026-10-12'), hours(18, 40)),
      data(stats('2026-10-13'), hours(19, 40)),
      data(stats('2026-10-14', { dayType: 'off' }), hours(2, 60)),
    ];
    const report = weekReport(WEEK, TODAY, days, 120);
    expect(report.heat.map((r) => r.muted).slice(0, 3)).toEqual([false, false, true]);
    expect(report.cluster).toMatchObject({ startHour: 16, share: 1 });
  });
});

describe('First-Junk Impact', () => {
  test('14 days to the week’s end; sleepless and Unknown hollow; marked left out', () => {
    const days = Array.from({ length: 14 }, (_, i) => {
      const day = addDays(TODAY, -i);
      return data(
        stats(day, {
          firstJunkAfterWake: i % 2 ? 30 : 200,
          junk: i % 2 ? 300 : 60,
          chill: judged(i === 3 ? 'unknown' : 'earned'),
          dayType: i === 5 ? 'sick' : 'normal',
        }),
      );
    });
    const report = weekReport(WEEK, TODAY, days, 120);
    expect(report.impact.points).toHaveLength(13);
    expect(report.impact.points.filter((p) => p.hollow)).toHaveLength(1);
    expect(report.impact.points.filter((p) => p.today)).toHaveLength(1);
    // Before +2h: days 1, 7, 9, 11, 13 (3 is Unknown, 5 sick); after: 0, 2, 4, 6, 8, 10, 12.
    expect(report.impact.earlyCost).toEqual({ before: 300, after: 60, beforeDays: 5, afterDays: 7 });
  });
});

describe('session profile', () => {
  test('the week’s buckets and triggers summed, marked days and days outside left out', () => {
    const profile = (n: number): DayProfile => ({
      buckets: [
        { label: '< 1m', count: n, minutes: 0 },
        { label: '1–5m', count: 1, minutes: 3 },
        { label: '5–15m', count: 0, minutes: 0 },
        { label: '15m +', count: 0, minutes: 0 },
      ],
      leads: [
        { app: 'fresh', count: n },
        { app: 'whatsapp', count: 1 },
      ],
    });
    const days = [
      data(stats('2026-10-12'), undefined, profile(2)),
      data(stats('2026-10-13'), undefined, profile(3)),
      data(stats('2026-10-14', { dayType: 'sick' }), undefined, profile(9)),
      data(stats('2026-10-11'), undefined, profile(9)),
    ];
    const { buckets, leads } = weekReport(WEEK, TODAY, days, 120).profile;
    expect(buckets.map((b) => [b.count, b.minutes])).toEqual([
      [5, 0],
      [2, 6],
      [0, 0],
      [0, 0],
    ]);
    expect(leads).toEqual([
      { app: 'fresh', count: 5 },
      { app: 'whatsapp', count: 2 },
    ]);
  });
});
