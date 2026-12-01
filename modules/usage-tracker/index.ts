// Typed wrapper for the Android usage tracker. Null wherever the native module isn't built in
// (Expo Go, iOS, web), so callers fall back to the mock or "Not tracked" instead of crashing.
import { requireOptionalNativeModule } from 'expo';

export type NativeEventKind =
  'app_fg' | 'app_bg' | 'screen_on' | 'screen_off' | 'unlock' | 'shutdown' | 'startup';

export type NativeEvent = { kind: NativeEventKind; ts: number; package: string | null };

export type NativeApp = {
  packageName: string;
  label: string;
  /** data:image/png;base64,… (96 px), or null if the icon couldn't be drawn. */
  icon: string | null;
};

type UsageTrackerModule = {
  hasUsageAccess(): boolean;
  /** Opens Settings → Usage access (this app's switch where the phone supports it). */
  openUsageAccessSettings(): void;
  /** Events with fromMs <= ts < toMs, read a day at a time off the main thread. */
  queryEvents(fromMs: number, toMs: number): Promise<NativeEvent[]>;
  /** Launchable apps only; others are left out. */
  getApps(packages: string[]): Promise<NativeApp[]>;
  /** Sampled now. Neither needs a runtime permission. */
  getUtilityState(): { hotspot: boolean; call: boolean };
  /**
   * The blocker (BlockerService): the saved state (JSON, null until first saved), when the service
   * first ran (0: never), its last sign of life, whether it's switched on in Accessibility, and
   * recent blocks as a JSON array of [timestamp, site].
   */
  getBlocker(): {
    state: string | null;
    armedAt: number;
    aliveAt: number;
    enabled: boolean;
    /** WRITE_SECURE_SETTINGS was granted over adb: the app can switch the blocker on itself. */
    canSwitch: boolean;
    hits: string;
  };
  setBlockerState(json: string): void;
  /** Apps with a launcher icon (not this one), by label: for the blocked-apps picker. */
  listApps(): Promise<{ packageName: string; label: string }[]>;
  /** Switches the blocker on directly (needs WRITE_SECURE_SETTINGS); false if it can't. */
  turnOnBlocker(): boolean;
  /** The Accessibility settings list. */
  openBlockerSettings(): void;
};

export const UsageTracker = requireOptionalNativeModule<UsageTrackerModule>('UsageTracker');
