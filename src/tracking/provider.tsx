import { useSQLiteContext } from 'expo-sqlite';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';

import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';

import { useMockModeValue } from './mock-mode';

import { registerBackgroundSync } from './background';
import { trackingSource } from './source';
import { syncTracking } from './sync';
import type { TrackingSource } from './types';

type Tracking = {
  source: TrackingSource;
  /** undefined while checking. */
  permitted: boolean | undefined;
  /** Asks for access, then re-checks and syncs. */
  grant: () => Promise<void>;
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

  // Latest settings without re-running the effect: a sync writes settings itself.
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  });

  const refresh = useCallback(async () => {
    try {
      const ok = await syncTracking(db, source, settingsRef.current);
      setPermitted(ok);
    } catch (error) {
      console.warn('Tracking sync failed', error);
    }
  }, [db, source]);

  useEffect(() => {
    if (source.device === 'phone') registerBackgroundSync();
  }, [source]);

  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const grant = async () => {
    await source.requestPermission();
    await refresh();
  };

  return <TrackingContext value={{ source, permitted, grant }}>{children}</TrackingContext>;
}

export function useTracking(): Tracking {
  const tracking = use(TrackingContext);
  if (!tracking) throw new Error('useTracking must be used inside <TrackingProvider>');
  return tracking;
}
