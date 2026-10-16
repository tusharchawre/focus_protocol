import { describe, expect, test } from 'bun:test';

import { focusOf, type FocusSession, type Session } from '@/db/repos/sessions';
import { streakOf } from '@/habits/progress';
import { defaultSettings } from '@/settings/model';

import {
  chillCredit,
  type DayInput,
  firstChill,
  noJunkUntilWorkVerdict,
  retroPromptAt,
} from './derive';
import {
  type Confirmation,
  confirmedFocus,
  type DayMark,
  dayTypeOf,
  decisionsInForce,
  focusWindows,
  restSuggestion,
} from './focus';
import { averages, dayStats, hourBars } from './report';
import type { AppClass, TrackingEvent } from './types';

// UTC keeps wall times readable. 15 Oct: asleep 03:50–11:20, phone in use until noon, then
// sick in bed 12:00–19:00 with the phone face down.
const config = { boundaryHour: 4, timeZone: 'UTC' };
const DAY = '2026-10-15';
const MIN = 60_000;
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
const session = (from: string, to: string, source: FocusSession['source'] = 'timer') => ({
  start: at(from),
  end: at(to),
  minutes: (at(to) - at(from)) / MIN,
  source,
});

const YT = 'com.google.android.youtube';
const CHAT = 'com.whatsapp';
const rules = new Map<string, AppClass>([[YT, 'junk']]);
const settings = { ...defaultSettings(), timeZone: 'UTC' };

const sickDayEvents: TrackingEvent[] = [
  ...inApp(CHAT, '03:30', '03:40'),
  ev('shutdown', '03:50'),
  ev('startup', '11:20'),
  ...inApp(CHAT, '11:20', '12:00'),
  ...inApp(YT, '19:00', '19:30'),
];

let nextId = 1;
const answer = (
  decision: Confirmation['decision'],
  from: string,
  to: string,
  extra: Partial<Confirmation> = {},
): Confirmation => ({
  id: nextId++,
  day: DAY,
  start: at(from),
  end: at(to),
  decision,
  minutes: null,
  createdAt: nextId,
  reversesId: null,
  ...extra,
});

/** A day as load.ts builds it: sessions plus confirmed focus, answers in force. */
function day({
  sessions = [],
  answers = [],
  events = sickDayEvents,
  now = '19:40',
  dayType,
}: {
  sessions?: FocusSession[];
  answers?: Confirmation[];
  events?: TrackingEvent[];
  now?: string;
  dayType?: DayInput['dayType'];
} = {}): DayInput {
  const confirmations = decisionsInForce(answers);
  return {
    day: DAY,
    config,
    events,
    rules,
    focus: [...sessions, ...confirmedFocus(confirmations, sessions)],
    now: at(now),
    confirmations,
    dayType,
  };
}

const sum = (bars: ReturnType<typeof hourBars>, key: 'focus' | 'unconfirmed' | 'off') =>
  Math.round(bars.reduce((s, b) => s + b[key], 0));

/** Everything that reads focus, from one input. */
function everything(input: DayInput) {
  const windows = focusWindows(input, settings);
  const stats = dayStats(input, settings);
  return {
    windows,
    stats,
    bars: hourBars(input, stats.wake.status === 'awake' ? stats.wake.at : null, windows),
    credit: chillCredit(input, {
      perFocusHour: settings.chillCreditPerFocusHour,
      freeBlock: settings.freeBlock,
    }),
    chill: firstChill(input, settings),
  };
}

describe('what made 12:00–19:00 green', () => {
  test('a timer paused all afternoon is its worked minutes, not its wall time', () => {
    const paused: Session = {
      id: 1,
      habitId: 1,
      tagId: null,
      goal: null,
      start: at('12:00'),
      end: null,
      pausedMs: 0,
      pausedAt: at('12:01'),
      energy: null,
      note: null,
      goalResult: null,
      source: 'timer',
    };
    const focus = focusOf(paused, at('19:00'));
    expect(focus).toEqual({ start: at('12:00'), end: at('12:01'), minutes: 1, source: 'timer' });

    // Timeline and FOCUS stat agree: 1 minute, the rest of the afternoon is Unconfirmed.
    const { stats, bars, windows } = everything(day({ sessions: [focus] }));
    expect(stats.focus).toBe(1);
    expect(sum(bars, 'focus')).toBe(1);
    expect(windows.unconfirmed).toEqual([{ start: at('12:01'), end: at('18:00') }]);
  });
});

describe('focus needs evidence', () => {
  test('idle 12–19 with no answer: 0 focus everywhere, the work block is Unconfirmed', () => {
    const { stats, bars, windows, credit, chill } = everything(day());
    expect(stats.focus).toBe(0);
    expect(sum(bars, 'focus')).toBe(0);
    expect(credit.earned).toBe(0);
    // 18:00–19:00 is idle too, but no work block covers it.
    expect(windows.unconfirmed).toEqual([{ start: at('12:00'), end: at('18:00') }]);
    expect(sum(bars, 'unconfirmed')).toBe(360);
    // No focus counted, so the verdict uses the no-focus rule (19:00 is past wake + 2h).
    expect(chill).toMatchObject({ status: 'earned', rule: { kind: 'time' } });
  });

  test('confirmed focus counts everywhere: stat, Timeline, credit, verdict', () => {
    const { stats, bars, windows, credit, chill } = everything(
      day({ answers: [answer('focus', '12:00', '18:00')] }),
    );
    expect(stats.focus).toBe(360);
    expect(sum(bars, 'focus')).toBe(360);
    expect(sum(bars, 'unconfirmed')).toBe(0);
    expect(windows.answered).toHaveLength(1);
    expect(credit.earned).toBe(90);
    expect(chill).toMatchObject({
      status: 'earned',
      rule: { kind: 'focus', minutes: 360, source: 'logged' },
    });
  });

  test('partial 120 of a 380-minute window: exactly 120, the rest Off', () => {
    const events = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '11:20'),
      ...inApp(CHAT, '11:20', '12:00'),
      ...inApp(CHAT, '18:00', '19:00'),
      ...inApp(YT, '22:00', '22:30'),
    ];
    // Idle 12:00–18:00 (360) and 19:00–22:00 (180) in work blocks; take a 380-minute one by
    // answering a window stored from an earlier sync.
    const input = day({
      events,
      now: '23:00',
      answers: [answer('partial', '12:00', '18:20', { minutes: 120 })],
    });
    expect(input.focus.reduce((s, f) => s + f.minutes, 0)).toBe(120);
    const { stats, bars } = everything(input);
    expect(stats.focus).toBe(120);
    expect(sum(bars, 'focus')).toBe(120);
    expect(sum(bars, 'off')).toBe(240);
  });

  test('not focus is Off; undo makes it Unconfirmed again', () => {
    const not = answer('not', '12:00', '18:00');
    const off = everything(day({ answers: [not] }));
    expect(off.stats.focus).toBe(0);
    expect(off.windows.unconfirmed).toEqual([]);
    expect(sum(off.bars, 'off')).toBe(360);

    const undo = answer('not', '12:00', '18:00', { reversesId: not.id });
    const back = everything(day({ answers: [not, undo] }));
    expect(back.windows.unconfirmed).toEqual([{ start: at('12:00'), end: at('18:00') }]);
    expect(sum(back.bars, 'off')).toBe(0);
  });

  test('the latest answer for a window wins', () => {
    const first = answer('not', '12:00', '18:00');
    const later = answer('focus', '12:00', '18:00');
    expect(decisionsInForce([first, later])).toEqual([later]);
  });

  test('a window that shifts after a sync still matches its answer (≥ 80% overlap)', () => {
    // Answered as 12:00–18:00; a late event now makes the window 12:15–18:00 (96%).
    const shifted = [...sickDayEvents, ...inApp(CHAT, '12:10', '12:15')];
    const matched = everything(
      day({ events: shifted, answers: [answer('focus', '12:00', '18:00')] }),
    );
    expect(matched.windows.unconfirmed).toEqual([]);
    expect(matched.windows.answered).toHaveLength(1);

    // Under 80%: a different window, still to answer.
    const moved = [...sickDayEvents, ...inApp(CHAT, '15:00', '15:05')];
    const other = everything(day({ events: moved, answers: [answer('focus', '12:00', '15:00')] }));
    expect(other.windows.unconfirmed).toEqual([{ start: at('15:05'), end: at('18:00') }]);
  });

  test('idle inside Downtime is never Unconfirmed', () => {
    // Asleep 03:50 → 13:40: the night runs into the PriceLabs block.
    const events = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '13:40'),
      ...inApp(CHAT, '13:40', '14:00'),
    ];
    const { windows } = everything(day({ events, now: '19:00' }));
    expect(windows.unconfirmed).toEqual([{ start: at('14:00'), end: at('18:00') }]);
  });

  test('a timer inside an idle window is not counted twice', () => {
    const timer = session('14:00', '15:00');
    const fresh = everything(day({ sessions: [timer] }));
    expect(fresh.windows.unconfirmed).toEqual([
      { start: at('12:00'), end: at('14:00') },
      { start: at('15:00'), end: at('18:00') },
    ]);

    // The whole afternoon answered "focus" before the timer was logged: 360, not 420.
    const both = everything(
      day({ sessions: [timer], answers: [answer('focus', '12:00', '18:00')] }),
    );
    expect(both.stats.focus).toBe(360);
    expect(sum(both.bars, 'focus')).toBe(360);
  });

  test('Retro Focus never credits minutes without an answer', () => {
    const input = day();
    const { stats } = everything(input);
    const asked = retroPromptAt({
      night: stats.wake.status === 'awake' ? stats.wake.sleep : null,
      focus: input.focus,
      chill: { status: 'notYet', utilityAt: null },
      dismissed: false,
      dayStart: at('04:00'),
      now: input.now,
    });
    expect(asked).toBe(at('11:20'));
    expect(input.focus).toEqual([]);
    expect(stats.focus).toBe(0);
  });
});

describe('day type', () => {
  const mark = (type: DayMark['type'], id: number, extra: Partial<DayMark> = {}): DayMark => ({
    id,
    day: DAY,
    type,
    createdAt: id,
    reversesId: null,
    ...extra,
  });

  test('the latest standing mark wins; undo restores the one before', () => {
    expect(dayTypeOf([], DAY)).toBe('normal');
    const marks = [mark('rest', 1), mark('sick', 2)];
    expect(dayTypeOf(marks, DAY)).toBe('sick');
    expect(dayTypeOf([...marks, mark('sick', 3, { reversesId: 2 })], DAY)).toBe('rest');
  });

  test('a sick day: no Slip, no verdict, no debt, no Unconfirmed rows', () => {
    const { chill, credit, windows } = everything(day({ dayType: 'sick' }));
    expect(chill).toEqual({ status: 'excused', type: 'sick', at: at('19:00'), app: YT });
    expect(noJunkUntilWorkVerdict(chill, true)).toBeNull();
    expect(credit.spent).toBe(30);
    expect(credit.balance).toBe(0);
    expect(windows.unconfirmed).toEqual([]);
  });

  test('a sick day still earns credit for focus logged', () => {
    const { credit } = everything(
      day({ dayType: 'sick', sessions: [session('20:00', '22:00')], now: '23:00' }),
    );
    expect(credit.earned).toBe(30);
  });

  test('a sick day is left out of the averages', () => {
    const normal = dayStats(day({ answers: [answer('focus', '12:00', '18:00')] }), settings);
    const sick = dayStats(day({ dayType: 'sick' }), settings);
    expect(averages([normal, sick])).toMatchObject({ days: 1, focus: 360 });
  });

  test('streaks skip it without using the freeze', () => {
    const habit = {
      type: 'check' as const,
      quota: null,
      schedule: { kind: 'days' as const, days: 0b1111111 },
      createdDay: '2026-10-01',
    };
    // Weeks start Monday. Done 9–14 Oct and 16 Oct; Thu 15 Oct (sick) not done; 8 Oct missed.
    const totals = new Map(
      [
        '2026-10-09',
        '2026-10-10',
        '2026-10-11',
        '2026-10-12',
        '2026-10-13',
        '2026-10-14',
        '2026-10-16',
      ].map((d) => [d, 1]),
    );
    const skipped = new Set([DAY]);
    expect(streakOf(habit, totals, '2026-10-16', 1, skipped)).toBe(7);
    // Tue 13 Oct missed too. The skip left this week's freeze unused, so it covers Tuesday;
    // without the skip, the sick day takes the freeze and Tuesday breaks the streak.
    const missedTuesday = new Map(totals);
    missedTuesday.delete('2026-10-13');
    expect(streakOf(habit, missedTuesday, '2026-10-16', 1, skipped)).toBe(6);
    expect(streakOf(habit, missedTuesday, '2026-10-16', 1)).toBe(2);
  });

  test('rest-day suggestion: after 15:00, no focus, idle 4h+; never on a marked day', () => {
    expect(restSuggestion(day({ now: '14:30' }), settings)).toBeNull();
    expect(restSuggestion(day({ now: '16:00' }), settings)).toBe(240);
    expect(
      restSuggestion(day({ now: '16:00', sessions: [session('15:00', '15:30')] }), settings),
    ).toBeNull();
    expect(restSuggestion(day({ now: '16:00', dayType: 'rest' }), settings)).toBeNull();
  });
});

describe('a stretch is asked once, when it ends', () => {
  test('still idle now: nothing yet; picked up: the whole stretch', () => {
    const base = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '11:20'),
      ...inApp(CHAT, '11:20', '11:30'),
    ];
    expect(focusWindows(day({ events: base, now: '13:30' }), settings).unconfirmed).toEqual([]);
    const pickedUp = [...base, ...inApp(CHAT, '13:30', '13:35')];
    expect(focusWindows(day({ events: pickedUp, now: '13:40' }), settings).unconfirmed).toEqual([
      { start: at('12:00'), end: at('13:30') },
    ]);
  });

  test('opening this app ends the stretch, so it can be answered there', () => {
    const base = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '11:20'),
      ...inApp(CHAT, '11:20', '11:30'),
      // Picked up at 13:00, straight into Focus Protocol, still in it.
      ev('screen_on', '13:00'),
      ev('app_fg', '13:00', 'com.tushar.focusprotocol'),
    ];
    expect(focusWindows(day({ events: base, now: '13:05' }), settings).unconfirmed).toEqual([
      { start: at('12:00'), end: at('13:00') },
    ]);
  });

  test('this app left open with the screen on for long: asked up to now', () => {
    const base = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '11:20'),
      ...inApp(CHAT, '11:20', '11:30'),
      ev('screen_on', '12:51'),
      ev('app_fg', '12:51', 'com.tushar.focusprotocol'),
    ];
    // 3 minutes in: still in hand, asked up to the pick-up.
    expect(focusWindows(day({ events: base, now: '12:54' }), settings).unconfirmed).toEqual([
      { start: at('12:00'), end: at('12:51') },
    ]);
    // 70 minutes on: it was put down; the whole stretch to now.
    expect(focusWindows(day({ events: base, now: '14:01' }), settings).unconfirmed).toEqual([
      { start: at('12:00'), end: at('14:01') },
    ]);
  });

  test('20 minutes is enough; 19 is not', () => {
    const base = [...inApp(CHAT, '11:20', '12:00')];
    const twenty = [...base, ...inApp(CHAT, '12:20', '12:25')];
    const nineteen = [...base, ...inApp(CHAT, '12:19', '12:25')];
    const w = (events: TrackingEvent[]) =>
      focusWindows(
        day({ events: [...sickDayEvents.slice(0, 4), ...events], now: '12:30' }),
        settings,
      ).unconfirmed;
    expect(w(twenty)).toEqual([{ start: at('12:00'), end: at('12:20') }]);
    expect(w(nineteen)).toEqual([]);
  });
});

describe('days before windows could be answered', () => {
  test('ask nothing; answers there still count', () => {
    const later = { ...settings, unconfirmedFromDay: '2026-10-16' };
    const before = focusWindows(day({}), later);
    expect(before.unconfirmed).toEqual([]);
    expect(focusWindows(day({}), settings).unconfirmed.length).toBeGreaterThan(0);
    const answered = focusWindows(day({ answers: [answer('focus', '12:00', '18:00')] }), later);
    expect(answered.answered).toHaveLength(1);
  });
});

describe('answered time splits a stretch', () => {
  test('answered 12:00–12:40, idle went on to 14:00: only 12:40–14:00 is asked', () => {
    const events = [
      ...inApp(CHAT, '03:30', '03:40'),
      ev('shutdown', '03:50'),
      ev('startup', '11:20'),
      ...inApp(CHAT, '11:20', '11:30'),
      ...inApp(CHAT, '14:00', '14:05'),
    ];
    const result = focusWindows(
      day({ events, now: '14:10', answers: [answer('focus', '12:00', '12:40')] }),
      settings,
    );
    expect(result.answered.map((a) => a.window)).toEqual([
      { start: at('12:00'), end: at('12:40') },
    ]);
    expect(result.unconfirmed).toEqual([{ start: at('12:40'), end: at('14:00') }]);
  });
});

describe('time in this app is not phone use', () => {
  const FOCUS_APP = 'com.tushar.focusprotocol';
  const LAUNCHER = 'com.android.launcher3';
  // Up at 11:20 (WhatsApp until 11:30), then nothing until the cases below.
  const base = [
    ...inApp(CHAT, '03:30', '03:40'),
    ev('shutdown', '03:50'),
    ev('startup', '11:20'),
    ...inApp(CHAT, '11:20', '11:30'),
  ];
  // The phone picked up at 13:30 ends the stretch, so it's asked.
  const windows = (events: TrackingEvent[]) =>
    focusWindows(
      day({ events: [...events, ...inApp(CHAT, '13:30', '13:35')], now: '13:40' }),
      settings,
    ).unconfirmed;

  test('logging in the app mid-block keeps the window whole', () => {
    const events = [
      ...base,
      // Home screen, then 6 minutes in Focus Protocol at 12:40.
      ev('screen_on', '12:40'),
      ev('app_fg', '12:40', LAUNCHER),
      ev('app_bg', '12:40', LAUNCHER),
      ev('app_fg', '12:40', FOCUS_APP),
      ev('app_bg', '12:46', FOCUS_APP),
      ev('screen_off', '12:46'),
    ];
    expect(windows(events)).toEqual([{ start: at('12:00'), end: at('13:30') }]);
  });

  test('another app still splits it, and a long look at the lock screen counts', () => {
    expect(windows([...base, ...inApp(CHAT, '12:40', '12:46')])).toEqual([
      { start: at('12:00'), end: at('12:40') },
      { start: at('12:46'), end: at('13:30') },
    ]);
    const lockScreen = [...base, ev('screen_on', '12:40'), ev('screen_off', '12:46')];
    expect(windows(lockScreen)).toEqual([
      { start: at('12:00'), end: at('12:40') },
      { start: at('12:46'), end: at('13:30') },
    ]);
  });
});
