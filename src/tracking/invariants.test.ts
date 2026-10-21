// Property test: random days (phone use, focus sessions that may overlap or run past `now`,
// day types) must keep the invariants every screen relies on.

import { describe, expect, test } from 'bun:test';

import type { FocusSession } from '@/db/repos/sessions';
import { defaultSettings } from '@/settings/model';

import { appUses, chillCredit, dayWindow, type DayInput, junkTest } from './derive';
import { type DayType, unionFocus } from './focus';
import { dayStats, elapsed, hourBars } from './report';
import type { AppClass, TrackingEvent } from './types';

const config = { boundaryHour: 4, timeZone: 'UTC' };
const DAY = '2026-10-14';
const MIN = 60_000;
const settings = { ...defaultSettings(), timeZone: 'UTC' };
const APPS = ['ig', 'yt', 'chat', 'notes', 'brave'];
const rules = new Map<string, AppClass>([
  ['ig', 'junk'],
  ['yt', 'junk'],
  ['brave', 'junk'],
  ['notes', 'growth'],
]);

/** Small seeded PRNG (mulberry32), so a failure can be replayed by its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDay(seed: number): DayInput {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const window = dayWindow(DAY, config);
  // From the evening before (where the night is looked for) to the morning after.
  const from = window.start - 8 * 60 * MIN;
  const to = window.end + 6 * 60 * MIN;
  const events: TrackingEvent[] = [];
  let t = from + int(0, 120) * MIN;
  while (t < to) {
    const length = int(1, 50) * MIN;
    const app = APPS[int(0, APPS.length - 1)];
    events.push({ kind: 'screen_on', ts: t, app: null });
    events.push({ kind: 'app_fg', ts: t + 1000, app });
    events.push({ kind: 'app_bg', ts: t + length, app });
    events.push({ kind: 'screen_off', ts: t + length + 1000, app: null });
    // Long gaps sometimes, so there are nights and idle work blocks.
    t += length + (r() < 0.15 ? int(120, 600) : int(1, 90)) * MIN;
  }
  const now = window.start + int(60, 26 * 60) * MIN;
  const focus: FocusSession[] = [];
  for (let i = int(0, 6); i > 0; i--) {
    // Sessions may overlap each other and cross the day's start or end, never run past now.
    const start = window.start + int(-120, 25 * 60) * MIN;
    if (start >= now - 5 * MIN) continue;
    const end = Math.min(start + int(5, 180) * MIN, now);
    const minutes = Math.round((end - start) / MIN);
    focus.push({ start, end, minutes, source: r() < 0.5 ? 'timer' : 'retro' });
  }
  const types: DayType[] = ['normal', 'normal', 'normal', 'sick', 'off'];
  return {
    day: DAY,
    config,
    events,
    rules,
    // Built the way loadTrackingDays builds it: one list, overlaps merged.
    focus: unionFocus(focus),
    now,
    dayType: types[int(0, types.length - 1)],
    browsers: new Set(['brave']),
    junkGraceMin: 3,
  };
}

const minutes = (list: { start: number; end: number }[]) =>
  list.reduce((sum, i) => sum + (i.end - i.start), 0) / MIN;

describe('invariants over 300 random days', () => {
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

  test.each(seeds)('seed %i', (seed) => {
    const input = randomDay(seed);
    const stats = dayStats(input, settings);
    const span = elapsed(input);
    const elapsedMin = (span.end - span.start) / MIN;

    // Focus fits in the day so far, and in the time after waking.
    expect(stats.focus).toBeLessThanOrEqual(Math.ceil(elapsedMin));
    // No double counting: never more than the focus intervals' union, clipped to the day.
    const clipped = input.focus
      .map((f) => ({ start: Math.max(f.start, span.start), end: Math.min(f.end, span.end) }))
      .filter((f) => f.end > f.start);
    expect(stats.focus).toBeLessThanOrEqual(Math.ceil(minutes(clipped)) + 1);

    // Timeline sums = stats: every hour's minutes add up to the day's numbers.
    const bars = hourBars(input);
    for (const bar of bars) {
      const total = bar.junk + bar.focus + bar.utility + bar.other + bar.unconfirmed + bar.off;
      expect(total).toBeLessThanOrEqual(60.5);
    }
    const sum = (key: 'junk' | 'focus' | 'other') => bars.reduce((s, b) => s + b[key], 0);
    expect(Math.abs(sum('junk') - stats.junk)).toBeLessThanOrEqual(1);
    // Junk wins a minute that is also focus, so the Timeline's focus is focus minus that overlap.
    const isJunk = junkTest(input);
    const junk = appUses(input.events, input.now).filter(
      (u) => u.end > span.start && u.start < span.end && isJunk(u),
    );
    const overlap =
      clipped.reduce(
        (s, f) =>
          s +
          junk.reduce(
            (t, u) =>
              t +
              Math.max(
                0,
                Math.min(f.end, u.end, span.end) - Math.max(f.start, u.start, span.start),
              ),
            0,
          ),
        0,
      ) / MIN;
    expect(Math.abs(sum('focus') + overlap - stats.focus)).toBeLessThanOrEqual(2);

    // Credit = earned − counted Junk (Junk inside the Free block shown, not counted).
    const credit = chillCredit(input, { perFocusHour: 15, freeBlock: settings.freeBlock });
    expect(credit.earned).toBe(Math.round((stats.focus * 15) / 60));
    expect(Math.abs(credit.spent + credit.insideFree - stats.junk)).toBeLessThanOrEqual(1);
    const normal = (input.dayType ?? 'normal') === 'normal';
    expect(credit.balance).toBe(
      normal ? credit.earned - credit.spent : Math.max(0, credit.earned - credit.spent),
    );
  });
});

describe('unionFocus', () => {
  test('overlapping sessions count once; separate ones stay separate', () => {
    const f = (s: number, e: number): FocusSession => ({
      start: s * MIN,
      end: e * MIN,
      minutes: e - s,
      source: 'timer',
    });
    expect(unionFocus([f(0, 60), f(30, 90), f(120, 150), f(140, 145)])).toEqual([
      { ...f(0, 90), minutes: 90 },
      f(120, 150),
    ]);
    expect(unionFocus([])).toEqual([]);
  });
});
