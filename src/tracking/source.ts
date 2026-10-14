import type { DayConfig } from '@/time';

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
let mock: { key: string; source: MockTrackingSource } | null = null;

/**
 * The tracking source in use: the mock while a mock scenario is on (on its scratch database),
 * otherwise none until the Android module exists. One instance per scenario run, so a granted
 * mock permission survives re-renders.
 */
export function trackingSource(mode: MockMode | null, config: DayConfig): TrackingSource {
  if (!mode) return none;
  const key = `${mode.database}:${mode.scenario}`;
  if (mock?.key !== key) mock = { key, source: new MockTrackingSource(mode.scenario, config) };
  return mock.source;
}

export function isMockSource(source: TrackingSource): source is MockTrackingSource {
  return source instanceof MockTrackingSource;
}
