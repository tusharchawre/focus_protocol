import { describe, expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';

import type { DayInput } from './derive';
import { weekSlipStats } from './phone-on';
import type { DayStats } from './report';
import type { AppClass, TrackingEvent } from './types';
import { junkApps, watcherConfig, watcherDay } from './watcher-state';

const DAY = '2026-10-16';
const at = (time: string) => Date.parse(`${DAY}T${time}:00Z`);
const settings = { ...defaultSettings(), timeZone: 'UTC' };
const ev = (kind: TrackingEvent['kind'], time: string, app: string | null = null) => ({
  kind,
  ts: at(time),
  app,
});

describe('what the watcher is told', () => {
  test('Junk apps: tagged Junk plus the defaults nobody re-tagged', () => {
    const rules = new Map<string, AppClass>([
      ['com.instagram.android', 'neutral'],
      ['com.zhiliaoapp.musically', 'junk'],
    ]);
    const apps = junkApps(rules);
    expect(apps).toContain('com.zhiliaoapp.musically');
    expect(apps).toContain('com.google.android.youtube');
    expect(apps).not.toContain('com.instagram.android');
  });

  test('config carries the rules the Slip decision needs', () => {
    const config = watcherConfig(settings, new Map(), new Set(['com.brave.browser']));
    expect(config).toMatchObject({
      enabled: true,
      pollSec: 10,
      graceMin: 3,
      browsers: ['com.brave.browser'],
      boundaryHour: 4,
      wakeTarget: '11:00',
      freeBlock: { start: '00:00', end: '02:00' },
      focusMinutesBeforeChill: 60,
      earnedAfterWakeMin: 120,
    });
  });

  test('today: waking, focus, day type, and whether First Junk is decided', () => {
    const input: DayInput = {
      day: DAY,
      config: { boundaryHour: 4, timeZone: 'UTC' },
      events: [
        ev('shutdown', '03:50'),
        ev('startup', '11:20'),
        ev('screen_on', '11:20'),
        ev('app_fg', '11:20', 'com.whatsapp'),
        ev('app_bg', '11:30', 'com.whatsapp'),
        ev('screen_off', '11:30'),
      ],
      rules: new Map(),
      focus: [{ start: at('12:00'), end: at('13:00'), minutes: 60, source: 'timer' }],
      now: at('13:30'),
    };
    expect(watcherDay(input, settings)).toEqual({
      day: DAY,
      wakeAt: at('11:20'),
      focus: [{ end: at('13:00'), minutes: 60 }],
      dayType: 'normal',
      decided: false,
    });
  });
});

describe('week on the phone-on check', () => {
  const stats = (status: 'slip' | 'earned', junk: number, dayType = 'normal') =>
    ({ chill: { status }, junk, dayType }) as unknown as DayStats;

  test('Slip count and Junk on Slip days vs Earned days, judged days only', () => {
    expect(
      weekSlipStats([
        stats('slip', 240),
        stats('slip', 180),
        stats('earned', 60),
        stats('slip', 600, 'sick'),
      ]),
    ).toEqual({ slips: 2, slipJunk: 210, earnedJunk: 60 });
    expect(weekSlipStats([])).toEqual({ slips: 0, slipJunk: null, earnedJunk: null });
  });
});
