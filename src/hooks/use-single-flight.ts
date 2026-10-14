import { useRef, useState } from 'react';

/**
 * Wraps an async action so a second tap while it's still running is ignored. A ref, not
 * state, does the blocking: two taps can land before React re-renders with `busy`.
 */
export function useSingleFlight() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { run, busy };
}
