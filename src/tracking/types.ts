// The tracking contract. Screens and derived queries only ever see these types, so swapping
// the mock for the Android module later changes nothing else.

export type EventKind =
  | 'shutdown'
  | 'startup'
  | 'unlock'
  | 'screen_on'
  | 'screen_off'
  | 'app_fg'
  | 'app_bg'
  | 'window'
  | 'utility_start'
  | 'utility_end';

/**
 * One raw event. `app` is a package name, or 'call' / 'hotspot' for utility windows. A phone
 * browser's site lookup (through the blocker's VPN) is a 'window' event with the browser as `app`
 * and the site's domain, or a private site's fingerprint, as `site`.
 */
export type TrackingEvent = {
  kind: EventKind;
  ts: number;
  app: string | null;
  site?: string | null;
};

export type AppClass = 'growth' | 'neutral' | 'junk';

export type AppInfo = {
  packageName: string;
  name: string;
  /** Image URI (data: or file:), or null to show a letter. */
  icon: string | null;
};

/** Phone-on for these is utility: shown, never judged. */
export type UtilityState = { call: boolean; hotspot: boolean };

export interface TrackingSource {
  /** Stored with every event, so data from different sources never mixes. */
  readonly device: string;
  /** False where phone tracking can't exist (iPhone, or before the Android module lands). */
  readonly available: boolean;
  /**
   * The Mac app: the phone's events arrive by sync. Shown like the phone's, but never imported,
   * written or auto-marked here (the phone does that; doing it twice would duplicate it).
   */
  readonly mirror?: boolean;
  hasPermission(): Promise<boolean>;
  /** Opens the system screen (Android: Usage access). Re-check `hasPermission` on return. */
  requestPermission(): Promise<void>;
  /** Events with from <= ts < to, in any order; duplicates are fine. */
  queryEvents(from: number, to: number): Promise<TrackingEvent[]>;
  getApps(packageNames: string[]): Promise<AppInfo[]>;
  getUtilityState(): Promise<UtilityState>;
}
