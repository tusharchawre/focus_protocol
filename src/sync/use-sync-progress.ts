// The progress bar's data: the phone's own sync (src/sync/progress.ts), or on the Mac what its
// server has seen of the phone's.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { notifyDbChanged } from '@/db/events';

import { type SyncProgress, subscribeSyncProgress, syncProgressNow } from './progress';

/** The phone's own sync. */
function usePhoneProgress(): SyncProgress | null {
  return useSyncExternalStore(subscribeSyncProgress, syncProgressNow, syncProgressNow);
}

const POLL_MS = 1000;

/**
 * The Mac window: what its server has seen of the phone's sync, asked every second, and a
 * reload of every screen when the phone's changes arrive.
 */
function useMacProgress(): SyncProgress | null {
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  useEffect(() => {
    let live = true;
    let seen: number | null = null;
    const ask = async () => {
      try {
        const res = await fetch('/api/sync/progress');
        const body = (await res.json()) as { progress: SyncProgress | null; stamp?: number };
        if (!live) return;
        setProgress(body.progress);
        // The phone's changes landed in the Mac's database behind the window's back: every
        // screen reloads, as after an edit here.
        if (body.stamp != null) {
          if (seen !== null && body.stamp !== seen) notifyDbChanged('all');
          seen = body.stamp;
        }
      } catch {
        // The server is restarting: ask again next time.
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return progress;
}

export const useSyncProgress = Platform.OS === 'web' ? useMacProgress : usePhoneProgress;
