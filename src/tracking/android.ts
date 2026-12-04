import { UsageTracker } from '../../modules/usage-tracker';

import type { AppInfo, TrackingEvent, TrackingSource, UtilityState } from './types';

type Native = NonNullable<typeof UsageTracker>;

/** The phone's own usage events, through the local usage-tracker module (dev/release builds). */
class AndroidTrackingSource implements TrackingSource {
  readonly device = 'phone';
  readonly available = true;

  constructor(private readonly native: Native) {}

  async hasPermission() {
    return this.native.hasUsageAccess();
  }

  async requestPermission() {
    // Opens Settings; the provider re-checks when the app comes back to the foreground.
    this.native.openUsageAccessSettings();
  }

  /** Usage events, plus the sites the browsers looked up (as 'window' events with a site). */
  async queryEvents(from: number, to: number): Promise<TrackingEvent[]> {
    const [events, sites] = await Promise.all([
      this.native.queryEvents(from, to),
      this.native.getSiteLookups(from, to),
    ]);
    return [
      ...events.map((e) => ({ kind: e.kind, ts: e.ts, app: e.package })),
      ...sites.map((s) => ({ kind: 'window' as const, ts: s.ts, app: s.package, site: s.site })),
    ].sort((a, b) => a.ts - b.ts);
  }

  async getApps(packageNames: string[]): Promise<AppInfo[]> {
    const apps = await this.native.getApps(packageNames);
    return apps.map((a) => ({ packageName: a.packageName, name: a.label, icon: a.icon }));
  }

  async getUtilityState(): Promise<UtilityState> {
    return this.native.getUtilityState();
  }
}

/** The Android source when the native module is built in, else null (Expo Go, iOS, web). */
export function androidSource(): AndroidTrackingSource | null {
  return UsageTracker ? new AndroidTrackingSource(UsageTracker) : null;
}
