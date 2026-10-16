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

  // First-Junk watcher (a foreground service that decides natively).
  /** JSON WatcherConfig; starts the service when enabled, stops it when not. */
  configureWatcher(json: string): void;
  /** JSON WatcherDay: today's wake, focus, day type and whether First Junk is decided. */
  pushWatcherDay(json: string): void;
  /** JSON array of { day, app, sessionStart } from "Not Junk" on a nudge, oldest first. */
  peekPendingNotJunk(): string;
  /** Drops the first `count` of them once saved (taps added since stay). */
  ackPendingNotJunk(count: number): void;
  watcherStats(): {
    enabled: boolean;
    day: string | null;
    pollsToday: number;
    idleDay: string | null;
  };
  hasNotificationPermission(): boolean;
  requestNotificationPermission(): void;
};

export const UsageTracker = requireOptionalNativeModule<UsageTrackerModule>('UsageTracker');
