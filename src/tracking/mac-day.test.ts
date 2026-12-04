import { describe, expect, test } from 'bun:test';

import { macClass, macDay } from './mac-day';
import type { AppClass, TrackingEvent } from './types';

const MIN = 60_000;
const at = (m: number) => 1_000_000 + m * MIN;
const fg = (m: number, app: string): TrackingEvent => ({ kind: 'app_fg', ts: at(m), app });
const off = (m: number): TrackingEvent => ({ kind: 'screen_off', ts: at(m), app: null });

describe('macClass', () => {
  const rules = new Map<string, AppClass>([
    ['youtube.com', 'junk'],
    ['github.com', 'growth'],
  ]);
  test('own tag, then a parent domain, then the blocking list, then neutral', () => {
    expect(macClass('github.com', rules, [])).toBe('growth');
    expect(macClass('www.youtube.com', rules, [])).toBe('junk');
    expect(macClass('old.reddit.com', rules, ['reddit.com'])).toBe('junk');
    expect(macClass('com.apple.Music', rules, ['reddit.com'])).toBe('neutral');
    expect(macClass('Finder', rules, [])).toBe('neutral');
    // The phone's tag on its Brave app doesn't make the Mac's Brave Junk.
    expect(macClass('com.brave.Browser', new Map([['com.brave.browser', 'junk']]), [])).toBe(
      'neutral',
    );
  });
});

describe('macDay', () => {
  test('screen and Junk minutes, the first Junk, the top apps', () => {
    const events = [
      fg(0, 'github.com'),
      fg(30, 'youtube.com'),
      fg(50, 'com.apple.Music'),
      off(60),
      fg(120, 'youtube.com'),
    ];
    const rules = new Map<string, AppClass>([['youtube.com', 'junk']]);
    const day = macDay([events], rules, [], at(0), at(24 * 60), at(130));
    expect(day.screenMinutes).toBe(70);
    expect(day.junkMinutes).toBe(30);
    expect(day.firstJunk).toEqual({ at: at(30), app: 'youtube.com' });
    expect(day.top[0]).toEqual({ app: 'github.com', minutes: 30, junk: false });
    expect(day.top[1]).toEqual({ app: 'youtube.com', minutes: 30, junk: true });
  });

  test('a Junk site open for seconds (blocked, or a glance) is not the first Junk', () => {
    const blink = { kind: 'app_fg' as const, ts: at(30) + 5_000, app: 'github.com' };
    const events = [
      fg(0, 'github.com'),
      fg(30, 'youtube.com'),
      blink,
      fg(60, 'youtube.com'),
      off(90),
    ];
    const day = macDay([events], new Map(), ['youtube.com'], at(0), at(24 * 60), at(100), 3 * MIN);
    expect(day.firstJunk).toEqual({ at: at(60), app: 'youtube.com' });
    expect(day.junkMinutes).toBe(30);
  });

  test('the lock screen is idle time, not use', () => {
    const day = macDay(
      [[fg(0, 'com.apple.loginwindow'), fg(60, 'github.com'), off(70)]],
      new Map(),
      [],
      at(0),
      at(24 * 60),
      at(90),
    );
    expect(day.screenMinutes).toBe(10);
    expect(day.top.map((t) => t.app)).toEqual(['github.com']);
  });

  test('only the day counts', () => {
    const day = macDay(
      [[fg(0, 'youtube.com'), off(60)]],
      new Map(),
      ['youtube.com'],
      at(30),
      at(45),
      at(90),
    );
    expect(day.screenMinutes).toBe(15);
    expect(day.firstJunk).toEqual({ at: at(30), app: 'youtube.com' });
  });
});

describe('macDay with a video playing behind another app', () => {
  test('the video counts, each moment once', () => {
    // Front: Warp for 2 h (idle half of it). Playing: YouTube for the whole 2 h.
    const front = [
      fg(0, 'dev.warp.Warp-Stable'),
      off(60),
      fg(90, 'dev.warp.Warp-Stable'),
      off(120),
    ];
    const media = [
      fg(0, 'youtube.com'),
      { kind: 'app_bg' as const, ts: at(120), app: 'youtube.com' },
    ];
    const rules = new Map<string, AppClass>([['youtube.com', 'junk']]);
    const day = macDay([front, media], rules, [], at(0), at(24 * 60), at(200));
    expect(day.junkMinutes).toBe(120);
    expect(day.screenMinutes).toBe(120);
    expect(day.top[0]).toEqual({ app: 'youtube.com', minutes: 120, junk: true });
    expect(day.top[1]).toEqual({ app: 'dev.warp.Warp-Stable', minutes: 90, junk: false });
  });
});
