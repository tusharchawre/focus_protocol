import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { readBlocker } from '@/blocker/store';
import { subscribeDbChanges } from '@/db/events';
import { deviceTimeZone } from '@/time';

import { UsageTracker } from '../../modules/usage-tracker';

import { rememberDeviceName } from './device-name';
import { getPairing, syncWithMac } from './engine';
import { giveToPageos, takeFromPageos } from './pageos';

const EVERY_MS = 60_000;
const AFTER_CHANGE_MS = 5_000;

/**
 * Keeps the phone in sync with the paired Mac while the app is open: at once, on returning to
 * the app, every minute, a few seconds after any change (at once if the app is left first). Not
 * on the Mac itself (web): its server is the other end.
 */
export function useMacSync() {
  const db = useSQLiteContext();
  rememberDeviceName();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      // The blocker asks the Mac on its own (a pass ended there reaches it without the app).
      void getPairing(db).then((code) =>
        UsageTracker?.setMacPairing?.(code ? JSON.stringify(code) : null),
      );
      void (async () => {
        // PageOS (the reading app) around the Mac sync: its new rows go to the Mac in this sync,
        // the Mac's come back to it right after.
        await takeFromPageos(db).catch(() => 0);
        const result = await syncWithMac(db);
        // The Mac's blocker edits reach the phone's service (readBlocker copies the newer over).
        if (result.state === 'ok' && result.received) void readBlocker(db, deviceTimeZone());
        await giveToPageos(db).catch(() => {});
      })();
    };
    sync();
    const every = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, EVERY_MS);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
      // Leaving with a change still waiting (a pass just ended): send it now, while the app
      // can still run, not the next time it's opened.
      else if (soon !== undefined) {
        clearTimeout(soon);
        soon = undefined;
        sync();
      }
    });
    const changes = subscribeDbChanges(() => {
      clearTimeout(soon);
      soon = setTimeout(() => {
        soon = undefined;
        sync();
      }, AFTER_CHANGE_MS);
    });
    return () => {
      clearTimeout(soon);
      clearInterval(every);
      app.remove();
      changes();
    };
  }, [db]);
}
