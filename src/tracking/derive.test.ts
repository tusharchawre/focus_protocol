import { describe, expect, test } from 'bun:test';

import type { FocusSession } from '@/db/repos/sessions';
import { defaultSettings } from '@/settings/model';

import {
  appMinutes,
  bedtimeVerdict,
  chillCredit,
  type DayInput,
  firstChill,
  normalizeEvents,
  noJunkUntilWorkVerdict,
  rangeInDay,
  retroPromptAt,
  tailUses,
  wakeFor,
} from './derive';
import type { AppClass, TrackingEvent } from './types';

// UTC keeps wall times readable: '2026-10-14 13:40' is 1:40 PM.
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
const focus = (from: string, to: string, source: FocusSession['source'] = 'timer') => ({
  start: at(from),
  end: at(to),
  minutes: (at(to) - at(from)) / 60_000,
  source,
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

/** Up until 3:40, phone off 3:50 → on 11:20, then in use: the night before the 14th. */
const night = [
  ...inApp(CHAT, '2026-10-14 03:30', '2026-10-14 03:40'),
  ev('shutdown', '2026-10-14 03:50'),
  ev('startup', '2026-10-14 11:20'),
  ev('unlock', '2026-10-14 11:20'),
];

/** Every 40 minutes, 20 minutes of `app`, from `from` until `to` (same date, UTC). */
const allNight = (app: string, from: string, to: string) => {
  const events: TrackingEvent[] = [];
  for (let t = at(from); t < at(to); t += 40 * 60_000) {
    events.push({ kind: 'app_fg', ts: t, app }, { kind: 'app_bg', ts: t + 20 * 60_000, app });
  }
  return events;
};

describe('wake', () => {
  const wake = (events: TrackingEvent[], now = '2026-10-14 23:00') =>
    wakeFor(input(events, { now: at(now) }), settings);

  test('power off overnight: no events count as idle, waking is the first real use', () => {
    expect(wake(night)).toMatchObject({
      status: 'awake',
      at: at('2026-10-14 11:20'),
      sleep: { start: at('2026-10-14 03:40'), end: at('2026-10-14 11:20') },
      settled: true,
    });
  });

  test('a 23:30 bedtime is a night, not sleepless', () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 22:50', '2026-10-13 23:30'),
      ...inApp(CHAT, '2026-10-14 09:00', '2026-10-14 09:10'),
    ];
    expect(wake(events)).toMatchObject({ status: 'awake', at: at('2026-10-14 09:00') });
  });

  test('a 5-minute check at 04:15 between two sleeps: the longer sleep wins', () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 21:00', '2026-10-14 00:30'),
      ...inApp(YT, '2026-10-14 04:15', '2026-10-14 04:20'),
      ...inApp(CHAT, '2026-10-14 10:00', '2026-10-14 10:10'),
      ...inApp(YT, '2026-10-14 15:00', '2026-10-14 15:10'),
    ];
    expect(wake(events)).toMatchObject({ status: 'awake', at: at('2026-10-14 10:00') });
    // The check is last night's tail, not the first Junk; it still counts as Junk.
    const day = input(events);
    expect(firstChill(day, settings)).toMatchObject({ at: at('2026-10-14 15:00') });
    expect(tailUses(day, settings)).toEqual([
      { app: YT, start: at('2026-10-14 04:15'), end: at('2026-10-14 04:20') },
    ]);
  });

  test("a 90-second glance at 04:30 doesn't end the night, but is still Tail Junk", () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 21:00', '2026-10-14 01:30'),
      ev('app_fg', '2026-10-14 04:30', YT),
      { kind: 'app_bg' as const, ts: at('2026-10-14 04:30') + 90_000, app: YT },
      ...inApp(CHAT, '2026-10-14 06:00', '2026-10-14 06:30'),
    ];
    // 01:30 → 06:00 is one night: the glance at 04:30 is under 2 minutes.
    expect(wake(events)).toMatchObject({
      status: 'awake',
      sleep: { start: at('2026-10-14 01:30'), end: at('2026-10-14 06:00') },
    });
    expect(tailUses(input(events), settings)).toHaveLength(1);
  });

  test("an afternoon nap isn't a new day", () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 21:00', '2026-10-14 02:10'),
      ...inApp(CHAT, '2026-10-14 10:00', '2026-10-14 14:00'),
      ...inApp(CHAT, '2026-10-14 19:00', '2026-10-14 19:10'),
    ];
    expect(wake(events)).toMatchObject({ status: 'awake', at: at('2026-10-14 10:00') });
  });

  test('awake 05:00–06:30, back to sleep until 11:00: the wake moves until it settles', () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 21:00', '2026-10-14 02:00'),
      ...inApp(YT, '2026-10-14 05:00', '2026-10-14 05:20'),
      ...inApp(CHAT, '2026-10-14 05:20', '2026-10-14 06:30'),
      ...inApp(CHAT, '2026-10-14 11:00', '2026-10-14 11:30'),
      ...inApp(YT, '2026-10-14 13:30', '2026-10-14 13:50'),
    ];
    // At 06:00 the 3h night ending at 05:00 is all there is, and it can still change.
    expect(wake(events, '2026-10-14 06:00')).toMatchObject({
      status: 'awake',
      at: at('2026-10-14 05:00'),
      settled: false,
    });
    expect(firstChill(input(events, { now: at('2026-10-14 06:00') }), settings)).toMatchObject({
      status: 'slip',
      at: at('2026-10-14 05:00'),
    });
    // Asleep again at 09:00: still open (the idle stretch overlaps the window and is growing).
    expect(wake(events, '2026-10-14 09:00')).toMatchObject({ settled: false });
    // By 14:00 the 4.5h sleep won and nothing can change it. 05:00 was Tail; 13:30 is 2.5h
    // after waking, so with no focus it's earned.
    expect(wake(events, '2026-10-14 14:00')).toMatchObject({
      status: 'awake',
      at: at('2026-10-14 11:00'),
      settled: true,
    });
    const later = input(events, { now: at('2026-10-14 14:00') });
    expect(firstChill(later, settings)).toMatchObject({
      status: 'earned',
      at: at('2026-10-14 13:30'),
    });
    expect(tailUses(later, settings)).toHaveLength(1);
  });

  test('in use all night: sleepless once the window is over, then first Junk after 04:00', () => {
    const events = [
      ...allNight(CHAT, '2026-10-13 21:00', '2026-10-14 04:00'),
      ...allNight(YT, '2026-10-14 04:10', '2026-10-14 09:00'),
    ];
    expect(wake(events, '2026-10-14 07:00')).toEqual({ status: 'pending', settled: false });
    expect(wake(events, '2026-10-14 12:00')).toEqual({
      status: 'sleepless',
      at: at('2026-10-14 11:00'),
      settled: true,
    });
    const chill = firstChill(input(events, { now: at('2026-10-14 12:00') }), settings);
    // Judged from the wake target (11:00): 04:10 is well before 13:00.
    expect(chill).toMatchObject({
      status: 'slip',
      at: at('2026-10-14 04:10'),
      rule: { kind: 'time', assumedWake: true },
    });
  });

  test('a wake locked in by the caller is used as is', () => {
    const locked = {
      status: 'awake' as const,
      at: at('2026-10-14 09:00'),
      sleep: { start: at('2026-10-14 02:00'), end: at('2026-10-14 09:00') },
      settled: true,
    };
    expect(wakeFor(input(night, { wake: locked }), settings)).toBe(locked);
  });
});

describe('first chill', () => {
  test('no events at all: no data', () => {
    expect(firstChill(input([]), settings).status).toBe('noData');
  });

  test('events but no junk yet: not yet', () => {
    expect(
      firstChill(
        input([...night, ...inApp(CHAT, '2026-10-14 11:30', '2026-10-14 11:40')]),
        settings,
      ).status,
    ).toBe('notYet');
  });

  test('earned after enough timer focus', () => {
    const chill = firstChill(
      input([...night, ...inApp(YT, '2026-10-14 14:20', '2026-10-14 14:45')], {
        focus: [focus('2026-10-14 12:00', '2026-10-14 13:15')],
      }),
      settings,
    );
    expect(chill).toMatchObject({
      status: 'earned',
      at: at('2026-10-14 14:20'),
      rule: { kind: 'focus', minutes: 75, source: 'timer' },
    });
  });

  test('a retro log counts and is reported as logged', () => {
    const chill = firstChill(
      input([...night, ...inApp(YT, '2026-10-14 13:00', '2026-10-14 13:10')], {
        focus: [focus('2026-10-14 09:50', '2026-10-14 11:20', 'retro')],
      }),
      settings,
    );
    expect(chill).toMatchObject({
      status: 'earned',
      rule: { kind: 'focus', minutes: 90, source: 'logged' },
    });
  });

  test('slip when focus that day came after the junk use', () => {
    const chill = firstChill(
      input([...night, ...inApp(YT, '2026-10-14 11:30', '2026-10-14 11:50')], {
        focus: [focus('2026-10-14 12:00', '2026-10-14 14:00')],
      }),
      settings,
    );
    expect(chill).toMatchObject({ status: 'slip', rule: { kind: 'focus', minutes: 0 } });
  });

  test('no focus that day: earned 2h or more after waking', () => {
    // Up at 11:20.
    const rule = { kind: 'time', afterWakeMin: 120, wakeAt: at('2026-10-14 11:20') };
    const early = firstChill(
      input([...night, ...inApp(YT, '2026-10-14 13:10', '2026-10-14 13:20')]),
      settings,
    );
    const late = firstChill(
      input([...night, ...inApp(YT, '2026-10-14 13:20', '2026-10-14 13:30')]),
      settings,
    );
    expect(early).toMatchObject({ status: 'slip', rule });
    expect(late).toMatchObject({ status: 'earned', rule });
  });

  test('a late wake moves the limit: up at 14:00, Junk at 15:00 is a slip', () => {
    const events = [
      ...inApp(CHAT, '2026-10-13 22:00', '2026-10-14 05:00'),
      ...inApp(CHAT, '2026-10-14 14:00', '2026-10-14 14:10'),
      ...inApp(YT, '2026-10-14 15:00', '2026-10-14 15:10'),
    ];
    expect(firstChill(input(events), settings)).toMatchObject({ status: 'slip' });
  });

  test('utility phone-on is shown, not judged', () => {
    const events = [
      ...night,
      ev('utility_start', '2026-10-14 11:30', 'hotspot'),
      ...inApp(CHAT, '2026-10-14 11:31', '2026-10-14 11:40'),
      ev('utility_end', '2026-10-14 12:30', 'hotspot'),
      ...inApp(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
    ];
    const chill = firstChill(input(events), settings);
    expect(chill).toMatchObject({
      status: 'earned',
      at: at('2026-10-14 15:00'),
      utilityAt: at('2026-10-14 11:30'),
    });
  });

  test('4 AM boundary: junk at 3:59 belongs to the day before', () => {
    const events = [
      ...inApp(YT, '2026-10-14 03:59', '2026-10-14 04:30'),
      ...inApp(YT, '2026-10-14 13:30', '2026-10-14 13:40'),
    ];
    expect(firstChill(input(events), settings)).toMatchObject({ at: at('2026-10-14 13:30') });
  });

  test('out-of-order and duplicate events give the same answer', () => {
    const events = [...night, ...inApp(YT, '2026-10-14 14:20', '2026-10-14 14:45')];
    const messy = [...events].reverse().concat(events);
    expect(normalizeEvents(messy)).toEqual(normalizeEvents(events));
    expect(firstChill(input(messy), settings)).toEqual(firstChill(input(events), settings));
  });
});

describe('chill credit', () => {
  const credit = (
    events: TrackingEvent[],
    focusList: FocusSession[],
    freeBlock = { start: '00:00', end: '02:00' },
  ) =>
    chillCredit(input(events, { focus: focusList, now: at('2026-10-15 03:00') }), {
      perFocusHour: 15,
      freeBlock,
    });

  test('+15 per focus hour, minus junk outside the Free block', () => {
    const result = credit(
      [
        ...inApp(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
        ...inApp(YT, '2026-10-15 00:10', '2026-10-15 01:30'),
      ],
      [focus('2026-10-14 12:00', '2026-10-14 14:00')],
    );
    expect(result).toEqual({ earned: 30, spent: 20, balance: 10, insideFree: 80 });
  });

  test('can go negative', () => {
    expect(credit(inApp(YT, '2026-10-14 15:00', '2026-10-14 16:00'), []).balance).toBe(-60);
  });

  test('a Free block across the boundary covers both ends of the day', () => {
    const free = { start: '03:00', end: '05:00' };
    expect(rangeInDay(DAY, free, config)).toEqual([
      { start: at('2026-10-14 04:00'), end: at('2026-10-14 05:00') },
      { start: at('2026-10-15 03:00'), end: at('2026-10-15 04:00') },
    ]);
    const result = credit(
      [
        ...inApp(YT, '2026-10-14 04:10', '2026-10-14 04:40'),
        ...inApp(YT, '2026-10-15 03:10', '2026-10-15 03:30'),
      ],
      [],
      free,
    );
    expect(result.spent).toBe(0);
  });
});

describe('auto-checks', () => {
  const TIME_RULE = { kind: 'time', afterWakeMin: 120, wakeAt: 0, assumedWake: false } as const;

  const opts = { ...settings, bedtime: '04:00' };

  test('phone off by bedtime: kept when off before 4 AM', () => {
    const events = [
      ...inApp(YT, '2026-10-14 21:00', '2026-10-15 03:35'),
      ev('shutdown', '2026-10-15 03:40'),
      ev('startup', '2026-10-15 11:00'),
    ];
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 12:00') })).toBe(
      'kept',
    );
  });

  test('missed when off after 4 AM', () => {
    const events = [
      ...inApp(YT, '2026-10-14 21:00', '2026-10-15 04:25'),
      ev('shutdown', '2026-10-15 04:30'),
      ev('startup', '2026-10-15 11:00'),
    ];
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 12:00') })).toBe(
      'missed',
    );
  });

  test('missed when the phone never went off and was used after bedtime', () => {
    const events = inApp(YT, '2026-10-14 21:00', '2026-10-15 04:50');
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 05:00') })).toBe(
      'missed',
    );
  });

  test('undecided before bedtime', () => {
    expect(bedtimeVerdict([], DAY, config, { ...opts, now: at('2026-10-15 01:00') })).toBeNull();
  });

  test('no Junk until work is done follows First Junk', () => {
    const judged = (wouldSlip: boolean, reason: 'work' | 'groggy' | 'bored' | null = null) =>
      ({
        status: wouldSlip && reason !== 'work' ? 'slip' : 'earned',
        at: 0,
        app: YT,
        rule: TIME_RULE,
        wouldSlip,
        reason,
        utilityAt: null,
      }) as const;
    // Earned by the rule: kept at once.
    expect(noJunkUntilWorkVerdict(judged(false), false)).toBe('kept');
    // A would-be Slip waits for the day's end, whatever its reason so far.
    expect(noJunkUntilWorkVerdict(judged(true), false)).toBeNull();
    expect(noJunkUntilWorkVerdict(judged(true, 'work'), false)).toBeNull();
    expect(noJunkUntilWorkVerdict(judged(true, 'groggy'), false)).toBeNull();
    // At the day's end: WORK kept; GROGGY, BORED or no answer missed.
    expect(noJunkUntilWorkVerdict(judged(true, 'work'), true)).toBe('kept');
    expect(noJunkUntilWorkVerdict(judged(true, 'groggy'), true)).toBe('missed');
    expect(noJunkUntilWorkVerdict(judged(true, 'bored'), true)).toBe('missed');
    expect(noJunkUntilWorkVerdict(judged(true), true)).toBe('missed');
    expect(noJunkUntilWorkVerdict({ status: 'notYet', utilityAt: null }, false)).toBeNull();
    expect(noJunkUntilWorkVerdict({ status: 'notYet', utilityAt: null }, true)).toBe('kept');
  });

});

test('app minutes this week, most used first', () => {
  const events = [
    ...inApp(CHAT, '2026-10-14 12:00', '2026-10-14 12:10'),
    ...inApp(YT, '2026-10-14 13:00', '2026-10-14 13:30'),
  ];
  expect(
    appMinutes(events, at('2026-10-14 00:00'), at('2026-10-15 00:00'), at('2026-10-14 23:00')),
  ).toEqual([
    { app: YT, minutes: 30 },
    { app: CHAT, minutes: 10 },
  ]);
});

describe('retro focus', () => {
  const nightOff = {
    start: at('2026-10-14 03:50'),
    end: at('2026-10-14 11:20'),
    source: 'shutdown' as const,
  };
  const ask = (extra: Partial<Parameters<typeof retroPromptAt>[0]> = {}) =>
    retroPromptAt({
      night: nightOff,
      focus: [],
      chill: { status: 'notYet', utilityAt: null },
      dismissed: false,
      dayStart: at('2026-10-14 04:00'),
      now: at('2026-10-14 11:30'),
      ...extra,
    });

  test('asks with the phone-on time', () => {
    expect(ask()).toBe(at('2026-10-14 11:20'));
  });

  test('not once First chill is decided', () => {
    const chill = {
      status: 'earned' as const,
      at: 0,
      app: YT,
      rule: { kind: 'focus' as const, minutes: 75, source: 'timer' as const },
      utilityAt: null,
    };
    expect(ask({ chill })).toBeNull();
  });

  test('not when any focus session overlaps the phone-off window', () => {
    expect(ask({ focus: [focus('2026-10-14 09:00', '2026-10-14 10:30', 'past')] })).toBeNull();
    expect(ask({ focus: [focus('2026-10-14 09:50', '2026-10-14 11:20', 'retro')] })).toBeNull();
  });

  test('still asks when focus came only after phone-on', () => {
    expect(ask({ focus: [focus('2026-10-14 12:00', '2026-10-14 13:00')] })).toBe(
      at('2026-10-14 11:20'),
    );
  });

  test('not after "Skip today", or with no night', () => {
    expect(ask({ dismissed: true })).toBeNull();
    expect(ask({ night: null })).toBeNull();
  });
});
