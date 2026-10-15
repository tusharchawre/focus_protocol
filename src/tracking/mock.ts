// Mock tracking until the Android module exists. Each scenario is a believable day, replayed
// for the last week with a few minutes of jitter so the numbers aren't identical day to day.

import type { FocusSession } from '@/db/repos/sessions';
import { addDays, type Day, type DayConfig, dayOf, timestampAt } from '@/time';

import type { MockScenario } from './mode';
import type { AppInfo, EventKind, TrackingEvent, TrackingSource, UtilityState } from './types';

const YOUTUBE = 'com.google.android.youtube';
const INSTAGRAM = 'com.instagram.android';
const BRAVE = 'com.brave.browser';
const REDDIT = 'com.reddit.frontpage';
const X = 'com.twitter.android';
const WHATSAPP = 'com.whatsapp';
const SPOTIFY = 'com.spotify.music';
const KINDLE = 'com.amazon.kindle';
const GMAIL = 'com.google.android.gm';
const MAPS = 'com.google.android.apps.maps';

const APP_NAMES: Record<string, string> = {
  [YOUTUBE]: 'YouTube',
  [INSTAGRAM]: 'Instagram',
  [BRAVE]: 'Brave',
  [REDDIT]: 'Reddit',
  [X]: 'X',
  [WHATSAPP]: 'WhatsApp',
  [SPOTIFY]: 'Spotify',
  [KINDLE]: 'Kindle',
  [GMAIL]: 'Gmail',
  [MAPS]: 'Maps',
};

/** [kind, time, app]. '+HH:MM' is after midnight on the next calendar day. */
type Step = [EventKind, string, string?];

/** The screen comes on, one app, the screen goes off: like the phone reports it. */
const inApp = (app: string, from: string, to: string): Step[] => [
  ['screen_on', from],
  ['app_fg', from, app],
  ['app_bg', to, app],
  ['screen_off', to],
];

/** Each scenario's day, from waking up to the phone going off for the night. */
const DAYS: Record<Exclude<MockScenario, 'noData' | 'noPermission'>, Step[]> = {
  good: [
    ['startup', '11:20'],
    ['unlock', '11:21'],
    ['utility_start', '11:35', 'call'],
    ['utility_end', '11:40', 'call'],
    ...inApp(WHATSAPP, '11:41', '11:50'),
    ...inApp(GMAIL, '11:52', '11:58'),
    ...inApp(YOUTUBE, '14:20', '14:45'),
    ...inApp(SPOTIFY, '18:00', '18:40'),
    ...inApp(INSTAGRAM, '19:30', '19:45'),
    ...inApp(YOUTUBE, '+00:10', '+01:30'),
    ...inApp(KINDLE, '+02:30', '+03:10'),
    ['screen_off', '+03:45'],
    ['shutdown', '+03:50'],
  ],
  slip: [
    ['startup', '10:40'],
    ['unlock', '10:41'],
    ...inApp(INSTAGRAM, '10:45', '11:05'),
    ...inApp(WHATSAPP, '11:06', '11:12'),
    ...inApp(MAPS, '15:00', '15:10'),
    ...inApp(YOUTUBE, '20:00', '20:40'),
    ...inApp(X, '22:15', '22:35'),
    ...inApp(YOUTUBE, '+00:30', '+02:40'),
    ['screen_off', '+04:25'],
    ['shutdown', '+04:30'],
  ],
  // 15 Oct: sick, asleep in the afternoon with the phone face down. Idle through PriceLabs.
  sick: [
    ['startup', '11:20'],
    ['unlock', '11:21'],
    ...inApp(WHATSAPP, '11:21', '12:00'),
    ...inApp(YOUTUBE, '19:00', '19:40'),
    ...inApp(YOUTUBE, '+00:30', '+01:30'),
    ['shutdown', '+03:50'],
  ],
  heavyJunk: [
    ['screen_on', '10:30'],
    ['unlock', '10:31'],
    ...inApp(YOUTUBE, '10:35', '12:40'),
    ...inApp(WHATSAPP, '12:45', '12:55'),
    ...inApp(BRAVE, '15:00', '16:30'),
    ...inApp(INSTAGRAM, '21:00', '22:00'),
    ...inApp(REDDIT, '22:10', '23:00'),
    ...inApp(YOUTUBE, '+00:30', '+03:30'),
    ['screen_off', '+05:30'],
  ],
};

/** Focus done on each scenario's day, so EARNED/SLIP can be seen without running timers. */
const WORK: Record<MockScenario, [string, string][]> = {
  good: [['12:00', '13:15']],
  slip: [['13:00', '14:00']],
  heavyJunk: [['17:00', '17:50']],
  sick: [],
  noData: [],
  noPermission: [],
};

/** Stable per-day jitter of up to ±6 minutes, the same every time for the same day. */
function jitter(day: Day) {
  let hash = 0;
  for (const ch of day) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(hash) % 13) - 6) * 60_000;
}

export class MockTrackingSource implements TrackingSource {
  readonly device: string;
  readonly available = true;
  private granted: boolean;

  constructor(
    readonly scenario: MockScenario,
    private readonly config: DayConfig,
  ) {
    this.device = `mock:${scenario}`;
    this.granted = scenario !== 'noPermission';
  }

  async hasPermission() {
    return this.granted;
  }

  async requestPermission() {
    // The real one opens Android's Usage access screen; the mock just says yes.
    this.granted = true;
  }

  private stamp(day: Day, time: string) {
    const nextDay = time.startsWith('+');
    const clock = nextDay ? time.slice(1) : time;
    // timestampAt puts times before the boundary on the next date already; '+' covers the rest.
    const base = timestampAt(day, clock, this.config);
    const wrapped = nextDay && base < timestampAt(day, '12:00', this.config);
    return base + (wrapped ? 24 * 60 * 60_000 : 0) + jitter(day);
  }

  async queryEvents(from: number, to: number): Promise<TrackingEvent[]> {
    const steps = this.scenario in DAYS ? DAYS[this.scenario as keyof typeof DAYS] : [];
    if (!this.granted || steps.length === 0) return [];
    const today = dayOf(Date.now(), this.config);
    const events: TrackingEvent[] = [];
    for (let back = 7; back >= 0; back--) {
      const day = addDays(today, -back);
      for (const [kind, time, app] of steps) {
        const ts = this.stamp(day, time);
        if (ts >= from && ts < to) events.push({ kind, ts, app: app ?? null });
      }
    }
    return events;
  }

  /** Demo focus sessions for `day`, cut off at `now`. Real sessions come from the database. */
  focusFor(day: Day, now: number): FocusSession[] {
    if (!this.granted) return [];
    return WORK[this.scenario]
      .map(([from, to]) => ({ start: this.stamp(day, from), end: this.stamp(day, to) }))
      .filter((s) => s.start < now)
      .map(({ start, end }) => {
        const until = Math.min(end, now);
        return {
          start,
          end: until,
          minutes: Math.round((until - start) / 60_000),
          source: 'timer',
        };
      });
  }

  async getApps(packageNames: string[]): Promise<AppInfo[]> {
    return packageNames.map((packageName) => ({
      packageName,
      name: APP_NAMES[packageName] ?? packageName.split('.').at(-1) ?? packageName,
      icon: null,
    }));
  }

  async getUtilityState(): Promise<UtilityState> {
    return { call: false, hotspot: false };
  }
}

export function isMockSource(source: TrackingSource): source is MockTrackingSource {
  return source instanceof MockTrackingSource;
}
