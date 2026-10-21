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
};

export const UsageTracker = requireOptionalNativeModule<UsageTrackerModule>('UsageTracker');
