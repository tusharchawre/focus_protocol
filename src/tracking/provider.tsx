import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type ReactNode, use, useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { getSettings } from '@/db/repos/settings';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayOf } from '@/time';

import { registerBackgroundSync } from './background';
import { useMockModeValue } from './mock-mode';
import { trackingSource } from './source';
import { syncTracking } from './sync';
import type { TrackingSource } from './types';

type Tracking = {
  source: TrackingSource;
  /** undefined while checking. */
  permitted: boolean | undefined;
  /** Asks for access, then re-checks and syncs. */
  grant: () => Promise<void>;
  /** Sync now, e.g. right after a restore replaced the database. */
  refresh: () => Promise<void>;
};

const TrackingContext = createContext<Tracking | null>(null);

/** Back in the app within this long of the last sync: no new sync. */
const RESUME_SYNC_GAP_MS = 60_000;
/** How often an open app looks for the day boundary. */
const ROLLOVER_CHECK_MS = 60_000;

/**
 * Owns the tracking source. Syncs on app open, on every return to the foreground, at the day
 * boundary and when the source changes (a new mock scenario), and re-checks permission each time, since it's granted
 * in system settings outside the app. Never blocks rendering.
 */
export function TrackingProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const source = trackingSource(useMockModeValue(), dayConfig(settings));
  const [permitted, setPermitted] = useState<boolean | undefined>(undefined);

  /** Syncs; resolves to whether usage access is granted. Settings come straight from the
   *  database, since a sync (or a restore) may have just changed them. */
  const sync = useCallback(async () => {
    // The Mac shows the phone's synced events; the phone imports them (and auto-marks).
    if (source.mirror) return true;
    try {
      return await syncTracking(db, source, await getSettings(db));
    } catch (error) {
      console.warn('Tracking sync failed', error);
      return undefined;
    }
  }, [db, source]);

  const refresh = async () => {
    const ok = await sync();
    if (ok !== undefined) setPermitted(ok);
  };

  useEffect(() => {
    if (source.device === 'phone' && !source.mirror) registerBackgroundSync();
  }, [source]);

  const { dayBoundaryHour, timeZone } = settings;
  useEffect(() => {
    let alive = true;
    let lastSync = 0;
    let granted = false;
    const config = { boundaryHour: dayBoundaryHour, timeZone };
    let day = dayOf(Date.now(), config);
    const run = () =>
      sync().then((ok) => {
        lastSync = Date.now();
        granted = ok === true;
        if (alive && ok !== undefined) setPermitted(ok);
      });
    run();
    const subscription = AppState.addEventListener('change', (state) => {
      // A quick look at another app and back doesn't need a sync; without access, always
      // check again (it's granted in system settings, outside the app).
      if (state === 'active' && (!granted || Date.now() - lastSync > RESUME_SYNC_GAP_MS)) run();
    });
    // The day rolls over (04:00) with the app open: sync, so the day just over gets its
    // verdicts (a would-be Slip answered GROGGY or BORED is missed; one never answered stays
    // Unknown, with no mark).
    const rollover = setInterval(() => {
      const now = dayOf(Date.now(), config);
      if (now === day) return;
      day = now;
      run();
    }, ROLLOVER_CHECK_MS);
    return () => {
      alive = false;
      subscription.remove();
      clearInterval(rollover);
    };
  }, [sync, dayBoundaryHour, timeZone]);

  const grant = async () => {
    await source.requestPermission();
    await refresh();
  };

  return (
    <TrackingContext value={{ source, permitted, grant, refresh }}>{children}</TrackingContext>
  );
}

export function useTracking(): Tracking {
  const tracking = use(TrackingContext);
  if (!tracking) throw new Error('useTracking must be used inside <TrackingProvider>');
  return tracking;
}
