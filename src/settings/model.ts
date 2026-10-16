// Every user-tunable value lives here, stored in the `settings` table. Pure TS.

import { type DayConfig, deviceTimeZone, type WeekStartsOn } from '../time';

/** Local time of day, 'HH:MM' (24h). */
export type TimeOfDay = string;

export type TimeRange = { start: TimeOfDay; end: TimeOfDay };

/** Why the phone came out before work was done (phone-on check). */
export type PhoneOnReason = 'groggy' | 'habit' | 'bored' | 'real';
/** What the check offers instead. */
export type Replacement = 'wake_routine' | 'walk' | 'session' | 'not_junk';

export type Settings = {
  /** Shown in the greeting on Today ("Afternoon, Tushar"). Empty: no name. */
  name: string;
  /** Anchor statement under the greeting. Empty: hidden. */
  anchor: string;
  /** Local hour a new day starts. The day runs wake → this hour. */
  dayBoundaryHour: number;
  /** IANA timezone used for all day math. */
  timeZone: string;
  /** Assumed wake time on a sleepless day. */
  wakeTarget: TimeOfDay;
  /** The wake-up routine stays open on Habits for this many hours after wakeTarget. */
  wakeRoutineOpenHours: number;
  /** The night routine opens on Habits this many minutes before bedtimeProtocol. */
  nightRoutineLeadMinutes: number;
  /** A focus session counts as a focus block from this many minutes… */
  focusBlockMinMinutes: number;
  /** …and at least this % on task. */
  focusBlockOnTaskPct: number;
  /** Minutes of entertainment credit earned per focus hour. */
  chillCreditPerFocusHour: number;
  freeBlock: TimeRange;
  /** Phone off by this time. */
  bedtimeProtocol: TimeOfDay;
  /** PriceLabs work block. Idle time inside a work block is Unconfirmed until answered. */
  priceLabsBlock: TimeRange;
  /** Vessify work block (capped). */
  vessifyCap: TimeRange;
  weekStartsOn: WeekStartsOn;
  /** Automatic daily backups kept in the app's documents folder. */
  dailyBackupsToKeep: number;
  /** First Junk is EARNED after this many minutes of focus that day (timer or retro log). */
  focusMinutesBeforeChill: number;
  /** No focus logged at all that day: First Junk is EARNED this many minutes after waking or later. */
  earnedAfterWakeMin: number;
  /** An idle stretch this long that overlaps the sleep window is the night; its end is waking. */
  overnightMinMinutes: number;
  /** Phone use shorter than this doesn't break the night's idle stretch (glances at notifications). */
  glanceMaxMinutes: number;
  /** The night's idle stretch has to overlap this window, so an afternoon nap isn't a new day. */
  sleepWindow: TimeRange;
  /** No phone use for at least this long inside a work block: an Unconfirmed window. */
  unconfirmedMinMin: number;
  /**
   * Days before this one ask nothing (no Unconfirmed rows): set to the day the windows could
   * first be answered, so the usage history imported at setup doesn't come back as questions.
   * Empty: no limit.
   */
  unconfirmedFromDay: string;
  /** From this time, a day with no focus and a lot of idle time suggests a rest day. */
  suggestRestAfter: TimeOfDay;
  /** Idle minutes (after waking) that make the rest-day suggestion show. */
  suggestRestIdleMin: number;
  /** The rest-day suggestion was dismissed for this day. */
  restSuggestDismissedDay: string | null;
  /** The First-Junk watcher looks at the app in front this often (seconds), screen on only. */
  firstJunkPollSec: number;
  /** A browser session counts as Junk only after this many continuous minutes. */
  junkGraceMin: number;
  /** The First-Junk nudge and the phone-on check. */
  phoneOnCheckEnabled: boolean;
  /** What the phone-on check offers for each reason. */
  phoneOnReplacements: Record<PhoneOnReason, Replacement>;
  /** My own lines for a missed protocol, shown on every mess-up recovery. */
  recoveryScript: string;
  /** The weekly review's One change, applied or skipped, per week start. */
  reviewChoices: Record<string, 'applied' | 'skipped'>;
  /** The "Worked before this?" card was dismissed for this day. */
  retroPromptDismissedDay: string | null;
  /** Phone tracking pulled up to here, per device (epoch ms). */
  trackingLastSync: Record<string, number>;
};

export type SettingKey = keyof Settings;

/** Defaults written on first run. timeZone comes from the device at that moment. */
export function defaultSettings(): Settings {
  return {
    name: 'Tushar',
    anchor: 'I want to be incredibly powerful.',
    dayBoundaryHour: 4,
    timeZone: deviceTimeZone(),
    wakeTarget: '11:00',
    wakeRoutineOpenHours: 4,
    nightRoutineLeadMinutes: 120,
    focusBlockMinMinutes: 45,
    focusBlockOnTaskPct: 70,
    chillCreditPerFocusHour: 15,
    freeBlock: { start: '00:00', end: '02:00' },
    bedtimeProtocol: '04:00',
    priceLabsBlock: { start: '12:00', end: '18:00' },
    vessifyCap: { start: '19:00', end: '22:00' },
    weekStartsOn: 1,
    dailyBackupsToKeep: 7,
    focusMinutesBeforeChill: 60,
    earnedAfterWakeMin: 120,
    overnightMinMinutes: 180,
    glanceMaxMinutes: 2,
    sleepWindow: { start: '00:00', end: '08:00' },
    unconfirmedMinMin: 20,
    unconfirmedFromDay: '',
    suggestRestAfter: '15:00',
    suggestRestIdleMin: 240,
    restSuggestDismissedDay: null,
    firstJunkPollSec: 10,
    junkGraceMin: 3,
    phoneOnCheckEnabled: true,
    phoneOnReplacements: {
      groggy: 'wake_routine',
      habit: 'walk',
      bored: 'session',
      real: 'not_junk',
    },
    recoveryScript: '',
    reviewChoices: {},
    retroPromptDismissedDay: null,
    trackingLastSync: {},
  };
}

/** The work blocks, in order: idle time inside them needs an answer before it counts. */
export function workBlocks(settings: Pick<Settings, 'priceLabsBlock' | 'vessifyCap'>): TimeRange[] {
  return [settings.priceLabsBlock, settings.vessifyCap];
}

/**
 * Whether two settings are the same for everything the screens show. `trackingLastSync` is left
 * out: sync bookkeeping, rewritten on every sync and read straight from the database by sync.
 */
export function sameSettings(a: Settings, b: Settings) {
  const keys = Object.keys(a) as SettingKey[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) => key === 'trackingLastSync' || JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );
}

/**
 * Settings no derivation reads (app state and display): changing one shouldn't throw away
 * days of derived tracking (an Apply in Review, a dismissed hint, a new script).
 */
const NOT_DERIVED = new Set<SettingKey>([
  'name',
  'anchor',
  'dailyBackupsToKeep',
  'recoveryScript',
  'reviewChoices',
  'retroPromptDismissedDay',
  'restSuggestDismissedDay',
  'trackingLastSync',
]);
const derivedKeys = new WeakMap<Settings, string>();

/** Whether two settings derive the same tracking numbers (caches keyed on settings use this). */
export function sameForDerivation(a: Settings, b: Settings) {
  if (a === b) return true;
  const key = (s: Settings) => {
    let k = derivedKeys.get(s);
    if (k === undefined) {
      k = JSON.stringify(
        (Object.keys(s) as SettingKey[])
          .filter((x) => !NOT_DERIVED.has(x))
          .sort()
          .map((x) => [x, s[x]]),
      );
      derivedKeys.set(s, k);
    }
    return k;
  };
  return key(a) === key(b);
}

export function dayConfig(settings: Pick<Settings, 'dayBoundaryHour' | 'timeZone'>): DayConfig {
  return { boundaryHour: settings.dayBoundaryHour, timeZone: settings.timeZone };
}
