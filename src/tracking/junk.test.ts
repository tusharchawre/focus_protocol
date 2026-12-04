import { describe, expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';

import { type DayInput, firstChill, noJunkUntilWorkVerdict } from './derive';
import { dayStats } from './report';
import type { AppClass, TrackingEvent } from './types';

const config = { boundaryHour: 4, timeZone: 'UTC' };
const DAY = '2026-10-16';
const at = (time: string) => Date.parse(`${DAY}T${time}:00Z`);
const ev = (kind: TrackingEvent['kind'], time: string, app: string | null = null) => ({
  kind,
  ts: at(time),
  app,
});
const inApp = (app: string, from: string, to: string) => [
  ev('screen_on', from),
  ev('app_fg', from, app),
  ev('app_bg', to, app),
  ev('screen_off', to),
];

const BRAVE = 'com.brave.browser';
const IG = 'com.instagram.android';
const YT = 'com.google.android.youtube';
const rules = new Map<string, AppClass>([
  [BRAVE, 'junk'],
  [IG, 'junk'],
  [YT, 'junk'],
]);
const settings = { ...defaultSettings(), timeZone: 'UTC' };

/** Asleep 03:50 → 11:20, then whatever `day` adds. */
const morning = [
  ev('shutdown', '03:50'),
  ev('startup', '11:20'),
  ...inApp('com.whatsapp', '11:20', '11:30'),
];

const input = (events: TrackingEvent[], extra: Partial<DayInput> = {}): DayInput => ({
  day: DAY,
  config,
  events: [...morning, ...events],
  rules,
  focus: [],
  now: at('20:00'),
  browsers: new Set([BRAVE]),
  junkGraceMin: 3,
  ...extra,
});

describe('browser grace', () => {
  test('Brave under 3 minutes is Other apps, not Junk, and not First Junk', () => {
    const day = input(inApp(BRAVE, '12:00', '12:02'));
    expect(firstChill(day, settings)).toMatchObject({ status: 'notYet' });
    expect(dayStats(day, settings)).toMatchObject({ junk: 0, other: 12 });
  });

  test('crossing 3 minutes makes the whole session Junk, from its start', () => {
    const day = input(inApp(BRAVE, '12:00', '12:04'));
    expect(firstChill(day, settings)).toMatchObject({
      status: 'unknown',
      wouldSlip: true,
      at: at('12:00'),
      app: BRAVE,
    });
    expect(dayStats(day, settings).junk).toBe(4);
  });

  test('switching screens inside Brave is one session', () => {
    // 2 min, 20 s in another app, 1m40s more: one Brave session of 3m40s plus the gap.
    const day = input([
      ev('screen_on', '12:00'),
      ev('app_fg', '12:00', BRAVE),
      { kind: 'app_fg', ts: at('12:02'), app: 'com.whatsapp' },
      { kind: 'app_fg', ts: at('12:02') + 20_000, app: BRAVE },
      ev('app_bg', '12:04', BRAVE),
      ev('screen_off', '12:04'),
    ]);
    expect(firstChill(day, settings)).toMatchObject({
      status: 'unknown',
      wouldSlip: true,
      at: at('12:00'),
    });
  });

  test('a session still under the grace now becomes Junk once it passes it', () => {
    const open = [ev('screen_on', '12:00'), ev('app_fg', '12:00', BRAVE)];
    expect(firstChill(input(open, { now: at('12:02') }), settings)).toMatchObject({
      status: 'notYet',
    });
    expect(firstChill(input(open, { now: at('12:03') }), settings)).toMatchObject({
      status: 'unknown',
      wouldSlip: true,
      at: at('12:00'),
    });
  });

  test('other Junk apps count at once', () => {
    const day = input(inApp(IG, '12:00', '12:01'));
    expect(firstChill(day, settings)).toMatchObject({
      status: 'unknown',
      wouldSlip: true,
      app: IG,
    });
  });
});

describe('Not Junk', () => {
  const events = [...inApp(IG, '12:00', '12:10'), ...inApp(YT, '15:00', '15:30')];

  test('moves First Junk to the next qualifying open; undo restores it', () => {
    expect(firstChill(input(events), settings)).toMatchObject({ app: IG, at: at('12:00') });
    const overridden = input(events, { overrides: [{ app: IG, start: at('12:00') }] });
    expect(firstChill(overridden, settings)).toMatchObject({ app: YT, at: at('15:00') });
    expect(dayStats(overridden, settings).junk).toBe(30);
    // Undone: the override no longer stands, so it's back.
    expect(firstChill(input(events, { overrides: [] }), settings)).toMatchObject({ app: IG });
  });

  test('an override matches its session even if the start moved a few seconds', () => {
    const overridden = input(events, { overrides: [{ app: IG, start: at('12:00') + 20_000 }] });
    expect(firstChill(overridden, settings)).toMatchObject({ app: YT });
  });
});

describe('No Junk until work is done', () => {
  test('Earned or Clean is kept, Slip is missed, Unknown and a sick day are skipped', () => {
    const late = input(inApp(IG, '15:00', '15:10'));
    expect(noJunkUntilWorkVerdict(firstChill(late, settings), true)).toBe('kept');
    expect(noJunkUntilWorkVerdict(firstChill(input([]), settings), true)).toBe('kept');
    const early = input(inApp(IG, '12:00', '12:10'), {
      junkReasons: [{ reason: 'bored', junkAt: at('12:00'), app: IG }],
    });
    expect(noJunkUntilWorkVerdict(firstChill(early, settings), true)).toBe('missed');
    const unanswered = input(inApp(IG, '12:00', '12:10'));
    expect(noJunkUntilWorkVerdict(firstChill(unanswered, settings), true)).toBeNull();
    const sick = input(inApp(IG, '12:00', '12:10'), { dayType: 'sick' });
    expect(noJunkUntilWorkVerdict(firstChill(sick, settings), true)).toBeNull();
  });

  test('the phone being on, with no Junk, is never judged', () => {
    const phoneOn = input(inApp('com.whatsapp', '11:30', '13:00'));
    expect(firstChill(phoneOn, settings)).toMatchObject({ status: 'notYet' });
    expect(noJunkUntilWorkVerdict(firstChill(phoneOn, settings), true)).toBe('kept');
  });
});

describe('reason chips on a would-be Slip', () => {
  // Wake 11:20, Instagram at 12:00 with no focus: under +2h, a Slip by the rule.
  const slipDay = (reason: 'work' | 'groggy' | 'bored' | null) =>
    input(inApp(IG, '12:00', '12:10'), {
      junkReasons: reason ? [{ reason, junkAt: at('12:00'), app: IG }] : [],
    });

  test('no answer: Unknown, never a Slip by default, and the chips are offered', () => {
    expect(firstChill(slipDay(null), settings)).toMatchObject({
      status: 'unknown',
      wouldSlip: true,
      reason: null,
    });
  });

  test('DID WORK FIRST makes it Earned; GROGGY and BORED make it a Slip', () => {
    expect(firstChill(slipDay('work'), settings)).toMatchObject({
      status: 'earned',
      wouldSlip: true,
      reason: 'work',
    });
    for (const reason of ['groggy', 'bored'] as const) {
      expect(firstChill(slipDay(reason), settings)).toMatchObject({ status: 'slip', reason });
    }
  });

  test('Earned by the rule has no chips, and a stray reason changes nothing', () => {
    // 14:00 is 2h40m after waking: Earned without any focus.
    const day = input(inApp(IG, '14:00', '14:10'), {
      junkReasons: [{ reason: 'bored', junkAt: at('14:00'), app: IG }],
    });
    expect(firstChill(day, settings)).toMatchObject({
      status: 'earned',
      wouldSlip: false,
      reason: null,
    });
    expect(noJunkUntilWorkVerdict(firstChill(day, settings), false)).toBe('kept');
  });

  test('the protocol waits for the day to end: WORK kept, GROGGY missed, unanswered skipped', () => {
    expect(noJunkUntilWorkVerdict(firstChill(slipDay('work'), settings), false)).toBeNull();
    expect(noJunkUntilWorkVerdict(firstChill(slipDay('groggy'), settings), false)).toBeNull();
    expect(noJunkUntilWorkVerdict(firstChill(slipDay('work'), settings), true)).toBe('kept');
    expect(noJunkUntilWorkVerdict(firstChill(slipDay('groggy'), settings), true)).toBe('missed');
    // Unknown: left out of the protocol's trial, never marked.
    expect(noJunkUntilWorkVerdict(firstChill(slipDay(null), settings), true)).toBeNull();
  });

  test('Not Junk on the first open moves First Junk, and its reason stays with that open', () => {
    // 12:00 Instagram answered GROGGY, then marked Not Junk: First Junk is 12:30 YouTube, also a
    // would-be Slip. The GROGGY was about Instagram: YouTube is Unknown until it's answered.
    const reasons = [{ reason: 'groggy' as const, junkAt: at('12:00'), app: IG }];
    const day = input([...inApp(IG, '12:00', '12:10'), ...inApp(YT, '12:30', '12:35')], {
      overrides: [{ app: IG, start: at('12:00') }],
      junkReasons: reasons,
    });
    expect(firstChill(day, settings)).toMatchObject({ status: 'unknown', app: YT, reason: null });
    const answered = {
      ...day,
      junkReasons: [...reasons, { reason: 'work' as const, junkAt: at('12:30'), app: YT }],
    };
    expect(firstChill(answered, settings)).toMatchObject({ status: 'earned', reason: 'work' });
  });

  test('the latest pick for the open counts; a cleared pick (null) clears it', () => {
    const mark = (reason: 'work' | 'groggy' | null) => ({ reason, junkAt: at('12:00'), app: IG });
    const day = (marks: ReturnType<typeof mark>[]) =>
      firstChill(input(inApp(IG, '12:00', '12:10'), { junkReasons: marks }), settings);
    expect(day([mark('work'), mark('groggy')])).toMatchObject({ status: 'slip', reason: 'groggy' });
    expect(day([mark('groggy'), mark(null)])).toMatchObject({ status: 'unknown', reason: null });
  });
});

describe('browser sites from the VPN', () => {
  const site = (time: string, domain: string): TrackingEvent => ({
    kind: 'window',
    ts: at(time),
    app: BRAVE,
    site: domain,
  });

  test('Brave on work sites is not Junk once its lookups are known', () => {
    const day = input([
      ...inApp(BRAVE, '12:00', '12:30'),
      site('12:00', 'tickertape.in'),
      site('12:05', 'github.com'),
    ]);
    expect(firstChill(day, settings)).toMatchObject({ status: 'notYet' });
    expect(dayStats(day, settings).junk).toBe(0);
  });

  test('a Junk site makes the session Junk from its first lookup', () => {
    const day = input(
      [
        ...inApp(BRAVE, '12:00', '12:30'),
        site('12:00', 'tickertape.in'),
        ev('app_bg', '12:10', BRAVE),
        ev('app_fg', '12:10', BRAVE),
        site('12:10', 'youtube.com'),
        site('12:10', 'googlevideo.com'),
      ].sort((a, b) => a.ts - b.ts),
      { blockedSites: ['youtube.com'] },
    );
    expect(firstChill(day, settings)).toMatchObject({ at: at('12:10'), app: BRAVE });
  });

  test('one lookup alone (a preload) is not enough', () => {
    const day = input([...inApp(BRAVE, '12:00', '12:30'), site('12:01', 'youtube.com')], {
      blockedSites: ['youtube.com'],
    });
    expect(firstChill(day, settings)).toMatchObject({ status: 'notYet' });
  });

  test('a site tagged Junk counts like a blocked one; a private site by its fingerprint', () => {
    const tagged = new Map(rules).set('7movies.ws', 'junk');
    const movies = input(
      [...inApp(BRAVE, '12:00', '12:30'), site('12:02', '7movies.ws'), site('12:03', '7movies.ws')],
      { rules: tagged },
    );
    expect(firstChill(movies, settings)).toMatchObject({ at: at('12:02'), app: BRAVE });
    const hidden = input(
      [...inApp(BRAVE, '12:00', '12:30'), site('12:04', '#abc'), site('12:05', '#abc')],
      { blockedSites: ['#abc'] },
    );
    expect(firstChill(hidden, settings)).toMatchObject({ at: at('12:04'), app: BRAVE });
  });

  test('a blocked app covered by the block page within seconds is not Junk', () => {
    const day = input([
      ev('screen_on', '12:00'),
      ev('app_fg', '12:00', YT),
      { kind: 'app_bg', ts: at('12:00') + 800, app: YT },
      { kind: 'app_fg', ts: at('12:00') + 800, app: BRAVE },
      ev('app_bg', '12:01', BRAVE),
      ev('screen_off', '12:01'),
    ]);
    expect(firstChill(day, settings)).toMatchObject({ status: 'notYet' });
  });
});

test('sessions before the first logged lookup keep the old rule (no rewriting the morning)', () => {
  const day = input([
    ...inApp(BRAVE, '12:00', '12:10'),
    ...inApp(BRAVE, '15:00', '15:30'),
    { kind: 'window', ts: at('15:01'), app: BRAVE, site: 'github.com' },
  ]);
  expect(firstChill(day, settings)).toMatchObject({ at: at('12:00'), app: BRAVE });
  expect(dayStats(day, settings).junk).toBe(10);
});
