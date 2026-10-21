import { describe, expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';
import type { DayInput } from '@/tracking/derive';
import type { AppClass, TrackingEvent } from '@/tracking/types';

import { recoveryDamage } from './recovery';

const DAY = '2026-10-15';
const at = (iso: string) => Date.parse(`${iso}:00Z`);
const use = (app: string, from: string, to: string): TrackingEvent[] => [
  { kind: 'screen_on', ts: at(from), app: null },
  { kind: 'app_fg', ts: at(from), app },
  { kind: 'app_bg', ts: at(to), app },
  { kind: 'screen_off', ts: at(to), app: null },
];
const IG = 'com.instagram.android';
const settings = { ...defaultSettings(), timeZone: 'UTC' };
const input = (events: TrackingEvent[]): DayInput => ({
  day: DAY,
  config: { boundaryHour: 4, timeZone: 'UTC' },
  events: [
    { kind: 'shutdown', ts: at('2026-10-15T03:50'), app: null },
    { kind: 'startup', ts: at('2026-10-15T11:20'), app: null },
    ...events,
  ],
  rules: new Map<string, AppClass>([[IG, 'junk']]),
  focus: [],
  now: at('2026-10-16T13:00'),
});
const clock = (ts: number) => new Date(ts).toISOString().slice(11, 16);

describe('recovery damage', () => {
  test('No Junk until work: the Slip and the day’s Junk', () => {
    const damage = recoveryDamage(
      'no_junk_until_work',
      input([
        ...use(IG, '2026-10-15T11:40', '2026-10-15T12:00'),
        ...use(IG, '2026-10-15T20:00', '2026-10-15T21:00'),
      ]),
      settings,
    );
    expect(damage.junkMinutes).toBe(80);
    // Unanswered it's Unknown, never missed; a missed one was answered GROGGY or BORED.
    const missed = recoveryDamage(
      'no_junk_until_work',
      {
        ...input([
          ...use(IG, '2026-10-15T11:40', '2026-10-15T12:00'),
          ...use(IG, '2026-10-15T20:00', '2026-10-15T21:00'),
        ]),
        junkReason: 'groggy',
      },
      settings,
    );
    expect(missed.line(clock, () => 'Instagram')).toBe('Slip · 11:40 · Instagram · 1h 20m Junk');
  });

  test('Phone off by 04:00: in use until 04:40, 40m of it Junk', () => {
    const damage = recoveryDamage(
      'bedtime_off',
      input([
        ...use('com.whatsapp', '2026-10-15T23:00', '2026-10-15T23:30'),
        ...use(IG, '2026-10-16T03:30', '2026-10-16T04:40'),
        ...use('com.whatsapp', '2026-10-16T11:00', '2026-10-16T11:10'),
      ]),
      settings,
    );
    expect(damage.junkMinutes).toBe(40);
    expect(damage.line(clock, () => '')).toBe('Phone on past 04:00 · until 04:40 · 40m Junk');
  });
});
