import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type ReactNode, use, useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { getSettings } from '@/db/repos/settings';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';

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

/**
 * Owns the tracking source. Syncs on app open, on every return to the foreground and when the
 * source changes (a new mock scenario), and re-checks permission each time, since it's granted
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
    if (source.device === 'phone') registerBackgroundSync();
  }, [source]);

  useEffect(() => {
    let alive = true;
    const run = () =>
      sync().then((ok) => {
        if (alive && ok !== undefined) setPermitted(ok);
      });
    run();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => {
      alive = false;
      subscription.remove();
    };
  }, [sync]);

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
