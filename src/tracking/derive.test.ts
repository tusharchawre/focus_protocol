import { describe, expect, test } from 'bun:test';

import type { FocusSession } from '@/db/repos/sessions';

import {
  appMinutes,
  bedtimeVerdict,
  chillCredit,
  type DayInput,
  firstChill,
  normalizeEvents,
  offUntilWorkVerdict,
  overnightOff,
  rangeInDay,
  retroPromptAt,
  timeline,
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
const use = (app: string, from: string, to: string) => [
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
const settings = { focusMinutesBeforeChill: 60, earnedAfterTime: '13:00' };

const input = (events: TrackingEvent[], extra: Partial<DayInput> = {}): DayInput => ({
  day: DAY,
  config,
  events,
  rules,
  focus: [],
  now: at('2026-10-14 23:00'),
  ...extra,
});

/** Off 3:50 AM → on 11:20 AM, the night before the 14th's logical day. */
const night = [ev('shutdown', '2026-10-14 03:50'), ev('startup', '2026-10-14 11:20')];

describe('overnight phone-off', () => {
  test('uses shutdown → startup around the boundary', () => {
    const off = overnightOff(night, DAY, config, 180);
    expect(off).toEqual({
      start: at('2026-10-14 03:50'),
      end: at('2026-10-14 11:20'),
      source: 'shutdown',
    });
  });

  test('falls back to the longest screen-off gap with no shutdown events', () => {
    const events = [
      ev('screen_off', '2026-10-14 02:00'),
      ev('screen_on', '2026-10-14 02:30'),
      ev('screen_off', '2026-10-14 04:10'),
      ev('unlock', '2026-10-14 10:55'),
    ];
    expect(overnightOff(events, DAY, config, 180)).toEqual({
      start: at('2026-10-14 04:10'),
      end: at('2026-10-14 10:55'),
      source: 'screen',
    });
  });

  test('phone never off: null', () => {
    const events = [ev('screen_off', '2026-10-14 05:00'), ev('screen_on', '2026-10-14 06:00')];
    expect(overnightOff(events, DAY, config, 180)).toBeNull();
  });
});

describe('first chill', () => {
  test('no events at all: no data', () => {
    expect(firstChill(input([]), settings).status).toBe('noData');
  });

  test('events but no junk yet: not yet', () => {
    expect(
      firstChill(input([...night, ...use(CHAT, '2026-10-14 11:30', '2026-10-14 11:40')]), settings)
        .status,
    ).toBe('notYet');
  });

  test('earned after enough timer focus', () => {
    const chill = firstChill(
      input([...night, ...use(YT, '2026-10-14 14:20', '2026-10-14 14:45')], {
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
      input([...night, ...use(YT, '2026-10-14 13:00', '2026-10-14 13:10')], {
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
      input([...night, ...use(YT, '2026-10-14 11:30', '2026-10-14 11:50')], {
        focus: [focus('2026-10-14 12:00', '2026-10-14 14:00')],
      }),
      settings,
    );
    expect(chill).toMatchObject({ status: 'slip', rule: { kind: 'focus', minutes: 0 } });
  });

  test('no focus that day: falls back to the earned-after time', () => {
    const early = firstChill(
      input([...night, ...use(YT, '2026-10-14 12:30', '2026-10-14 12:40')]),
      settings,
    );
    const late = firstChill(
      input([...night, ...use(YT, '2026-10-14 13:00', '2026-10-14 13:10')]),
      settings,
    );
    expect(early).toMatchObject({ status: 'slip', rule: { kind: 'time', time: '13:00' } });
    expect(late).toMatchObject({ status: 'earned', rule: { kind: 'time', time: '13:00' } });
  });

  test('utility phone-on is shown, not judged', () => {
    const events = [
      ...night,
      ev('utility_start', '2026-10-14 11:30', 'hotspot'),
      ...use(CHAT, '2026-10-14 11:31', '2026-10-14 11:40'),
      ev('utility_end', '2026-10-14 12:30', 'hotspot'),
      ...use(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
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
      ...use(YT, '2026-10-14 03:59', '2026-10-14 04:30'),
      ...use(YT, '2026-10-14 13:30', '2026-10-14 13:40'),
    ];
    expect(firstChill(input(events), settings)).toMatchObject({ at: at('2026-10-14 13:30') });
  });

  test('out-of-order and duplicate events give the same answer', () => {
    const events = [...night, ...use(YT, '2026-10-14 14:20', '2026-10-14 14:45')];
    const messy = [...events].reverse().concat(events);
    expect(normalizeEvents(messy)).toEqual(normalizeEvents(events));
    expect(firstChill(input(messy), settings)).toEqual(firstChill(input(events), settings));
  });
});

describe('timeline', () => {
  const minutesOf = (segments: { kind: string; start: number; end: number }[], kind: string) =>
    segments.filter((x) => x.kind === kind).reduce((sum, x) => sum + (x.end - x.start), 0) / 60_000;

  test('other apps is only time an app was open; an idle phone counts as off', () => {
    const segments = timeline(
      input(
        [
          ...night,
          ...use(CHAT, '2026-10-14 12:00', '2026-10-14 12:30'),
          ...use(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
        ],
        {
          now: at('2026-10-14 20:00'),
        },
      ),
      180,
    );
    expect(minutesOf(segments, 'other')).toBe(30);
    expect(minutesOf(segments, 'junk')).toBe(20);
    // 4 AM to 8 PM is 16 hours; everything not in an app is off.
    expect(minutesOf(segments, 'off')).toBe(16 * 60 - 50);
  });

  test('slivers under a minute merge into their neighbour', () => {
    // Two chat opens 20 seconds apart: one stretch of other apps, not other / off / other.
    const events = [
      { kind: 'app_fg' as const, ts: at('2026-10-14 12:00'), app: CHAT },
      { kind: 'app_bg' as const, ts: at('2026-10-14 12:10'), app: CHAT },
      { kind: 'app_fg' as const, ts: at('2026-10-14 12:10') + 20_000, app: CHAT },
      { kind: 'app_bg' as const, ts: at('2026-10-14 12:20'), app: CHAT },
    ];
    const segments = timeline(input(events, { now: at('2026-10-14 13:00') }));
    expect(segments.map((x) => x.kind)).toEqual(['off', 'other', 'off', 'later']);
  });

  test('a short junk open is kept, not folded away', () => {
    const quick = [
      { kind: 'app_fg' as const, ts: at('2026-10-14 12:00'), app: YT },
      { kind: 'app_bg' as const, ts: at('2026-10-14 12:00') + 30_000, app: YT },
    ];
    const segments = timeline(input(quick, { now: at('2026-10-14 13:00') }));
    expect(segments.map((x) => x.kind)).toEqual(['off', 'junk', 'off', 'later']);
  });

  test('off / work / junk, then later', () => {
    const segments = timeline(
      input([...night, ...use(YT, '2026-10-14 14:20', '2026-10-14 14:45')], {
        focus: [focus('2026-10-14 12:00', '2026-10-14 13:15')],
        now: at('2026-10-14 15:00'),
      }),
    );
    expect(segments.map((s) => s.kind)).toEqual(['off', 'work', 'off', 'junk', 'off', 'later']);
    // Asleep, then up but not on the phone, until the first focus block.
    expect(segments[0]).toMatchObject({
      start: at('2026-10-14 04:00'),
      end: at('2026-10-14 12:00'),
    });
    expect(segments.at(-1)).toMatchObject({
      start: at('2026-10-14 15:00'),
      end: at('2026-10-15 04:00'),
    });
  });

  test('junk during a focus session shows as junk', () => {
    const segments = timeline(
      input(use(YT, '2026-10-14 12:30', '2026-10-14 12:40'), {
        focus: [focus('2026-10-14 12:00', '2026-10-14 13:00')],
        now: at('2026-10-14 13:00'),
      }),
    );
    expect(
      segments.filter((s) => s.kind !== 'off' && s.kind !== 'later').map((s) => s.kind),
    ).toEqual(['work', 'junk', 'work']);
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
        ...use(YT, '2026-10-14 15:00', '2026-10-14 15:20'),
        ...use(YT, '2026-10-15 00:10', '2026-10-15 01:30'),
      ],
      [focus('2026-10-14 12:00', '2026-10-14 14:00')],
    );
    expect(result).toEqual({ earned: 30, spent: 20, balance: 10, insideFree: 80 });
  });

  test('can go negative', () => {
    expect(credit(use(YT, '2026-10-14 15:00', '2026-10-14 16:00'), []).balance).toBe(-60);
  });

  test('a Free block across the boundary covers both ends of the day', () => {
    const free = { start: '03:00', end: '05:00' };
    expect(rangeInDay(DAY, free, config)).toEqual([
      { start: at('2026-10-14 04:00'), end: at('2026-10-14 05:00') },
      { start: at('2026-10-15 03:00'), end: at('2026-10-15 04:00') },
    ]);
    const result = credit(
      [
        ...use(YT, '2026-10-14 04:10', '2026-10-14 04:40'),
        ...use(YT, '2026-10-15 03:10', '2026-10-15 03:30'),
      ],
      [],
      free,
    );
    expect(result.spent).toBe(0);
  });
});

describe('auto-checks', () => {
  const opts = { bedtime: '04:00', overnightMinMinutes: 180 };

  test('phone off by bedtime: kept when off before 4 AM', () => {
    const events = [ev('shutdown', '2026-10-15 03:40'), ev('startup', '2026-10-15 11:00')];
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 12:00') })).toBe(
      'kept',
    );
  });

  test('missed when off after 4 AM', () => {
    const events = [ev('shutdown', '2026-10-15 04:30'), ev('startup', '2026-10-15 11:00')];
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 12:00') })).toBe(
      'missed',
    );
  });

  test('missed when the phone never went off and was used after bedtime', () => {
    const events = use(YT, '2026-10-15 04:20', '2026-10-15 04:50');
    expect(bedtimeVerdict(events, DAY, config, { ...opts, now: at('2026-10-15 05:00') })).toBe(
      'missed',
    );
  });

  test('undecided before bedtime', () => {
    expect(bedtimeVerdict([], DAY, config, { ...opts, now: at('2026-10-15 01:00') })).toBeNull();
  });

  test('phone off until work is done follows First chill', () => {
    expect(
      offUntilWorkVerdict(
        {
          status: 'earned',
          at: 0,
          app: YT,
          rule: { kind: 'time', time: '13:00' },
          utilityAt: null,
        },
        false,
      ),
    ).toBe('kept');
    expect(
      offUntilWorkVerdict(
        { status: 'slip', at: 0, app: YT, rule: { kind: 'time', time: '13:00' }, utilityAt: null },
        false,
      ),
    ).toBe('missed');
    expect(offUntilWorkVerdict({ status: 'notYet', utilityAt: null }, false)).toBeNull();
    expect(offUntilWorkVerdict({ status: 'notYet', utilityAt: null }, true)).toBe('kept');
  });
});

test('app minutes this week, most used first', () => {
  const events = [
    ...use(CHAT, '2026-10-14 12:00', '2026-10-14 12:10'),
    ...use(YT, '2026-10-14 13:00', '2026-10-14 13:30'),
  ];
  expect(
    appMinutes(events, at('2026-10-14 00:00'), at('2026-10-15 00:00'), at('2026-10-14 23:00')),
  ).toEqual([
    { app: YT, minutes: 30 },
    { app: CHAT, minutes: 10 },
  ]);
});

describe('worked before phone-on?', () => {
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

  test('not after "No, not today", or with no phone-off window', () => {
    expect(ask({ dismissed: true })).toBeNull();
    expect(ask({ night: null })).toBeNull();
  });
});
