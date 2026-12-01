import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { readBlocker } from '@/blocker/store';
import { subscribeDbChanges } from '@/db/events';
import { deviceTimeZone } from '@/time';

import { rememberDeviceName } from './device-name';
import { syncWithMac } from './engine';

const EVERY_MS = 60_000;
const AFTER_CHANGE_MS = 5_000;

/**
 * Keeps the phone in sync with the paired Mac while the app is open: at once, on returning to
 * the app, every minute, and a few seconds after any change. Not on the Mac itself (web): its
 * server is the other end.
 */
export function useMacSync() {
  const db = useSQLiteContext();
  rememberDeviceName();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      void syncWithMac(db).then((result) => {
        // The Mac's blocker edits reach the phone's service (readBlocker copies the newer over).
        if (result.state === 'ok' && result.received) void readBlocker(db, deviceTimeZone());
      });
    };
    sync();
    const every = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, EVERY_MS);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const changes = subscribeDbChanges(() => {
      clearTimeout(soon);
      soon = setTimeout(sync, AFTER_CHANGE_MS);
    });
    return () => {
      clearTimeout(soon);
      clearInterval(every);
      app.remove();
      changes();
    };
  }, [db]);
}
