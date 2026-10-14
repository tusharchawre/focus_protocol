import { describe, expect, test } from 'bun:test';

import { activeMs, type Session } from './sessions';

const MIN = 60_000;

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 1,
    habitId: 1,
    tagId: null,
    goal: null,
    start: 0,
    end: null,
    pausedMs: 0,
    pausedAt: null,
    energy: null,
    note: null,
    goalResult: null,
    source: 'timer',
    ...overrides,
  };
}

describe('activeMs', () => {
  test('running session counts wall time', () => {
    expect(activeMs(session(), 30 * MIN)).toBe(30 * MIN);
  });

  test('finished pauses are subtracted', () => {
    expect(activeMs(session({ pausedMs: 5 * MIN }), 30 * MIN)).toBe(25 * MIN);
  });

  test('a running pause freezes the clock', () => {
    const paused = session({ pausedMs: 5 * MIN, pausedAt: 20 * MIN });
    expect(activeMs(paused, 30 * MIN)).toBe(15 * MIN);
    expect(activeMs(paused, 90 * MIN)).toBe(15 * MIN);
  });

  test('an ended session ignores now', () => {
    expect(activeMs(session({ end: 45 * MIN, pausedMs: 5 * MIN }), 200 * MIN)).toBe(40 * MIN);
  });
});
