import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

const TICK_MS = 60_000;

/** Current time, refreshed every minute and when the app comes back to the foreground. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const interval = setInterval(tick, TICK_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(interval);
      appState.remove();
    };
  }, []);

  return now;
}
