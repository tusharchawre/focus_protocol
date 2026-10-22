import { describe, expect, test } from 'bun:test';

import type { FocusSession } from '@/db/repos/sessions';
import { defaultSettings } from '@/settings/model';

import type { DayInput } from './derive';
import {
  appRows,
  asOfSameTime,
  appSessions,
  averages,
  dayStats,
  earlyJunkCost,
  hourBars,
  junkBuckets,
  junkDuring,
  junkCluster,
  medianScreenSession,
  type DayStats,
} from './report';
import type { AppClass, TrackingEvent } from './types';

const config = { boundaryHour: 4, timeZone: 'UTC' };
const DAY = '2026-10-14';
const at = (when: string) => Date.parse(`${when.replace(' ', 'T')}:00Z`);
const ev = (kind: TrackingEvent['kind'], when: string, app: string | null = null) => ({
  kind,
  ts: at(when),
  app,
});
const inApp = (app: string, from: string, to: string) => [
  ev('app_fg', from, app),
  ev('app_bg', to, app),
];
const focus = (from: string, to: string): FocusSession => ({
  start: at(from),
  end: at(to),
  minutes: (at(to) - at(from)) / 60_000,
  source: 'timer',
});

const YT = 'com.google.android.youtube';
const CHAT = 'com.whatsapp';
const rules = new Map<string, AppClass>([[YT, 'junk']]);
const settings = { ...defaultSettings(), timeZone: 'UTC' };
const input = (events: TrackingEvent[], extra: Partial<DayInput> = {}): DayInput => ({
  day: DAY,
  config,
  events,
  rules,
  focus: [],
  now: at('2026-10-14 23:00'),
  ...extra,
});

describe('hour bars', () => {
  test('each minute counts once: junk over focus over calls over other apps', () => {
    const events = [
      ...inApp(CHAT, '2026-10-14 12:00', '2026-10-14 12:20'),
      ev('utility_start', '2026-10-14 12:10', 'call'),
      ev('utility_end', '2026-10-14 12:30', 'call'),
      ...inApp(YT, '2026-10-14 12:40', '2026-10-14 13:20'),
    ];
    const bars = hourBars(
      input(events, { focus: [focus('2026-10-14 12:30', '2026-10-14 12:50')] }),
    );
    // 12 PM is hour 8 after the 4 AM start.
    expect(bars[8]).toMatchObject({ utility: 20, focus: 10, other: 10, junk: 20, tail: 0 });
    expect(bars[9]).toMatchObject({ utility: 0, focus: 0, other: 0, junk: 20, tail: 0 });
    for (const bar of bars)
      expect(bar.utility + bar.focus + bar.other + bar.junk).toBeLessThanOrEqual(60);
  });

  test('junk before waking is also counted as tail', () => {
    const bars = hourBars(
      input(inApp(YT, '2026-10-14 10:30', '2026-10-14 11:30')),
      at('2026-10-14 11:00'),
    );
    expect(bars[6]).toMatchObject({ junk: 30, tail: 30 });
    expect(bars[7]).toMatchObject({ junk: 30, tail: 0 });
  });

  test('hours after now stay empty', () => {
    const bars = hourBars(
      input(inApp(CHAT, '2026-10-14 12:00', '2026-10-14 18:00'), { now: at('2026-10-14 13:00') }),
    );
    expect(bars[8].other).toBe(60);
    expect(bars[9].other).toBe(0);
  });
});

describe('day stats', () => {
  test('first junk, focus before it, screen and pickups', () => {
    const events = [
      ev('unlock', '2026-10-14 11:00'),
      ...inApp(CHAT, '2026-10-14 11:01', '2026-10-14 11:31'),
      ev('screen_off', '2026-10-14 11:31'),
      ev('unlock', '2026-10-14 14:00'),
      ...inApp(YT, '2026-10-14 14:01', '2026-10-14 14:46'),
    ];
    const stats = dayStats(
      input(events, {
        focus: [
          focus('2026-10-14 12:00', '2026-10-14 13:15'),
          focus('2026-10-14 15:00', '2026-10-14 15:30'),
        ],
      }),
      settings,
    );
    expect(stats).toMatchObject({
      hasData: true,
      firstJunk: { at: at('2026-10-14 14:01'), app: YT },
      firstJunkMinute: 10 * 60 + 1,
      focusBefore: 75,
      focus: 105,
      junk: 45,
      other: 30,
      screen: 75,
      pickups: 2,
    });
  });

  test('before any junk, focus before is the focus so far', () => {
    const stats = dayStats(
      input(inApp(CHAT, '2026-10-14 11:00', '2026-10-14 11:10'), {
        focus: [focus('2026-10-14 12:00', '2026-10-14 12:40')],
      }),
      settings,
    );
    expect(stats.firstJunk).toBeNull();
    expect(stats.focusBefore).toBe(40);
  });

  test('averages skip days without data and time-of-day without junk', () => {
    const day = (over: Partial<DayStats>): DayStats => ({
      day: DAY,
      hasData: true,
      chill: { status: 'notYet', utilityAt: null },
      firstJunk: null,
      firstJunkMinute: null,
      firstJunkAfterWake: null,
      wake: { status: 'pending', settled: false },
      tail: 0,
      focusBefore: 0,
      focus: 0,
      junk: 0,
      other: 0,
      screen: 0,
      pickups: 0,
      dayType: 'normal',
      ...over,
    });
    const avg = averages([
      day({ firstJunkMinute: 600, junk: 60, focus: 120 }),
      day({ firstJunkMinute: 400, junk: 120, focus: 0 }),
      day({ junk: 0 }),
      day({ hasData: false, junk: 999 }),
    ]);
    expect(avg).toMatchObject({ days: 3, firstJunkMinute: 500, junk: 60, focus: 40 });
  });
});

describe('sessions and junk', () => {
  test('same-app uses under a minute apart are one session', () => {
    const uses = [
      { app: YT, start: 0, end: 60_000 },
      { app: YT, start: 90_000, end: 120_000 },
      { app: CHAT, start: 130_000, end: 140_000 },
      { app: YT, start: 400_000, end: 500_000 },
    ];
    expect(appSessions(uses).map((s) => [s.app, s.start, s.end])).toEqual([
      [YT, 0, 120_000],
      [CHAT, 130_000, 140_000],
      [YT, 400_000, 500_000],
    ]);
  });

  test('junk sessions by length', () => {
    const events = [
      ev('app_fg', '2026-10-14 13:00', YT),
      { kind: 'app_bg' as const, ts: at('2026-10-14 13:00') + 30_000, app: YT },
      ...inApp(YT, '2026-10-14 14:00', '2026-10-14 14:03'),
      ...inApp(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
    ];
    expect(junkBuckets(input(events)).map((b) => [b.label, b.count, b.minutes])).toEqual([
      ['< 1m', 1, 1],
      ['1–5m', 1, 3],
      ['5–15m', 0, 0],
      ['15m +', 1, 20],
    ]);
  });

  test('a session bridging a short detour counts only its time in the app', () => {
    // YouTube 14:00–14:04:40, 40 s in WhatsApp, YouTube again to 14:10: one 9m20s session.
    const events = [
      ev('app_fg', '2026-10-14 14:00', YT),
      { kind: 'app_fg' as const, ts: at('2026-10-14 14:04') + 40_000, app: CHAT },
      { kind: 'app_fg' as const, ts: at('2026-10-14 14:05') + 20_000, app: YT },
      ev('app_bg', '2026-10-14 14:10', YT),
    ];
    const day = input(events);
    const buckets = junkBuckets(day);
    expect(buckets.map((b) => b.count)).toEqual([0, 0, 1, 0]);
    expect(buckets.reduce((sum, b) => sum + b.minutes, 0)).toBe(dayStats(day, settings).junk);
  });

  test('Junk during a span: clipped to it, top app first, browser grace applies', () => {
    const events = [
      ...inApp(YT, '2026-10-14 13:50', '2026-10-14 14:05'),
      ...inApp(CHAT, '2026-10-14 14:10', '2026-10-14 14:20'),
      ...inApp(YT, '2026-10-14 14:30', '2026-10-14 14:32'),
    ];
    const day = input(events);
    // A session from 14:00 to 15:00: 5 + 2 minutes of YouTube; WhatsApp isn't Junk.
    expect(junkDuring(day, at('2026-10-14 14:00'), at('2026-10-14 15:00'))).toEqual({
      minutes: 7,
      top: { app: YT, minutes: 7 },
    });
    expect(junkDuring(day, at('2026-10-14 15:00'), at('2026-10-14 16:00'))).toEqual({
      minutes: 0,
      top: null,
    });
  });

  test('median screen session', () => {
    const events = [
      ev('unlock', '2026-10-14 11:00'),
      ev('screen_off', '2026-10-14 11:02'),
      ev('unlock', '2026-10-14 12:00'),
      ev('screen_off', '2026-10-14 12:10'),
      ev('unlock', '2026-10-14 13:00'),
      ev('screen_off', '2026-10-14 13:04'),
    ];
    expect(medianScreenSession(input(events))).toBe(4 * 60_000);
  });
});

describe('apps and week', () => {
  test('apps table: today, opens and change against earlier days', () => {
    const today = input([
      ...inApp(YT, '2026-10-14 12:00', '2026-10-14 12:30'),
      ...inApp(YT, '2026-10-14 14:00', '2026-10-14 14:10'),
    ]);
    const yesterday = input(inApp(YT, '2026-10-13 12:00', '2026-10-13 13:00'), {
      day: '2026-10-13',
      now: at('2026-10-14 23:00'),
    });
    expect(appRows(today, [yesterday])).toEqual([
      { app: YT, cls: 'junk', minutes: 40, opens: 2, vsAvg: -20 },
    ]);
  });

  test('the heaviest 4-hour stretch of junk, wrapping past midnight', () => {
    const row = Array(24).fill(0);
    row[18] = 30; // 10 PM
    row[19] = 40;
    row[20] = 20;
    row[21] = 10; // 1 AM
    row[5] = 10;
    expect(junkCluster([row, row])).toEqual({ startHour: 18, endHour: 22, share: 200 / 220 });
    expect(junkCluster([Array(24).fill(1)].map((r) => r.map(() => 0)))).toBeNull();
  });

  test('early first junk comparison needs 5 days on each side', () => {
    const wake = { status: 'awake', at: 0, sleep: { start: 0, end: 0 }, settled: true } as const;
    const day = (
      afterWake: number,
      junk: number,
      status: 'awake' | 'sleepless' = 'awake',
      chill: 'earned' | 'unknown' = 'earned',
    ) =>
      ({
        firstJunkAfterWake: afterWake,
        junk,
        wake: status === 'awake' ? wake : { status, at: 0, settled: true },
        dayType: 'normal',
        chill: { status: chill },
      }) as DayStats;
    const early = Array.from({ length: 5 }, () => day(30, 240));
    const late = Array.from({ length: 4 }, () => day(180, 120));
    // A sleepless day never counts: its wake is a guess.
    const sleepless = day(300, 600, 'sleepless');
    // Nor does an Unknown day (a would-be Slip never answered).
    const unknown = day(200, 500, 'awake', 'unknown');
    expect(earlyJunkCost([...early, ...late, sleepless, unknown], 120)).toBeNull();
    expect(earlyJunkCost([...early, ...late, sleepless, unknown, day(120, 140)], 120)).toEqual({
      before: 240,
      after: 124,
      beforeDays: 5,
      afterDays: 5,
    });
  });
});

test('earlier days compared at the same time of day', () => {
  const yesterday: DayInput = {
    day: '2026-10-13',
    config,
    events: [
      ...inApp(YT, '2026-10-13 12:00', '2026-10-13 12:30'),
      ...inApp(YT, '2026-10-13 20:00', '2026-10-13 21:00'),
    ],
    rules,
    focus: [focus('2026-10-13 12:30', '2026-10-13 14:30')],
    now: at('2026-10-15 09:00'),
  };
  const todayAtOne = input([], { now: at('2026-10-14 13:00') });
  const soFar = dayStats(asOfSameTime(yesterday, todayAtOne), settings);
  // By 1 PM yesterday: 30m of Junk (not the evening hour) and 30m of the 2h focus session.
  expect(soFar.junk).toBe(30);
  expect(soFar.focus).toBe(30);
});
