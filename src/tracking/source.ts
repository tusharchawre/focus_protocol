import { Platform } from 'react-native';

import type { DayConfig } from '@/time';

import { androidSource } from './android';
import { MockTrackingSource } from './mock';
import type { MockMode } from './mode';
import type { AppInfo, TrackingEvent, TrackingSource, UtilityState } from './types';

/** Real data with no tracking module yet: nothing to read, nothing to ask for. */
class NoTrackingSource implements TrackingSource {
  readonly device = 'none';
  readonly available = false;
  async hasPermission() {
    return false;
  }
  async requestPermission() {}
  async queryEvents(): Promise<TrackingEvent[]> {
    return [];
  }
  async getApps(packageNames: string[]): Promise<AppInfo[]> {
    return packageNames.map((packageName) => ({ packageName, name: packageName, icon: null }));
  }
  async getUtilityState(): Promise<UtilityState> {
    return { call: false, hotspot: false };
  }
}

const none = new NoTrackingSource();

/** The Mac app (web): the phone's events, as they arrive by sync. Nothing to read or ask here. */
class SyncedPhoneSource implements TrackingSource {
  readonly device = 'phone';
  readonly available = true;
  readonly mirror = true;
  async hasPermission() {
    return true;
  }
  async requestPermission() {}
  async queryEvents(): Promise<TrackingEvent[]> {
    return [];
  }
  async getApps(packageNames: string[]): Promise<AppInfo[]> {
    return packageNames.map((packageName) => ({ packageName, name: packageName, icon: null }));
  }
  async getUtilityState(): Promise<UtilityState> {
    return { call: false, hotspot: false };
  }
}

const syncedPhone = new SyncedPhoneSource();
/** Created once: null in Expo Go and on iOS, where the module isn't built in. */
const android = androidSource();
let mock: { key: string; source: MockTrackingSource } | null = null;

/**
 * The tracking source in use. This is the single plug-in point:
 * - a mock scenario is on (scratch database): the mock, in any build;
 * - Android build with the usage-tracker module: the phone's real usage events;
 * - otherwise (Expo Go, iOS): none, and Today says "Not tracked".
 * One mock instance per scenario run, so a granted mock permission survives re-renders.
 */
export function trackingSource(mode: MockMode | null, config: DayConfig): TrackingSource {
  if (!mode) return android ?? (Platform.OS === 'web' ? syncedPhone : none);
  const key = `${mode.database}:${mode.scenario}`;
  if (mock?.key !== key) mock = { key, source: new MockTrackingSource(mode.scenario, config) };
  return mock.source;
}
