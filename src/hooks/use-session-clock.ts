import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { activeMs, type Session } from '@/db/repos/sessions';

/** Fire just after the second turns, so a slightly early timer can't show the old second. */
const AFTER_BOUNDARY_MS = 5;

/**
 * Whole seconds the session has been running, read straight from the session on every
 * render, so pausing or resuming shows the right value at once. While running it re-renders
 * exactly when the next second turns (timeouts aligned to the session, not a free-running
 * interval), so every second is shown once: no repeats, no skips.
 * `frozenAt` stops the clock at that time (the end sheet is open).
 */
export function useSessionClock(session: Session | null, frozenAt: number | null = null) {
  const running = session !== null && session.pausedAt === null && frozenAt === null;

  const subscribe = useCallback(
    (onTick: () => void) => {
      if (!session || !running) return () => {};
      let timer: ReturnType<typeof setTimeout>;
      const schedule = () => {
        const ms = activeMs(session, Date.now());
        timer = setTimeout(
          () => {
            onTick();
            schedule();
          },
          1000 - (ms % 1000) + AFTER_BOUNDARY_MS,
        );
      };
      schedule();
      // Timers don't run in the background; catch up when the app comes back.
      const appState = AppState.addEventListener('change', (state) => {
        if (state === 'active') onTick();
      });
      return () => {
        clearTimeout(timer);
        appState.remove();
      };
    },
    [session, running],
  );

  const getSeconds = useCallback(
    () => (session ? Math.floor(activeMs(session, frozenAt ?? Date.now()) / 1000) : 0),
    [session, frozenAt],
  );

  return useSyncExternalStore(subscribe, getSeconds);
}
