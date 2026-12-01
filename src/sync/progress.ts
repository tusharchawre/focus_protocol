// How far a sync with the Mac has got, for the progress bar. The phone sets it as it syncs; the
// Mac window asks its server (which counts what the phone pulls and pushes).
export type SyncProgress = { done: number; total: number; full: boolean };

/** Smaller syncs finish before a bar would be any use. */
export const SHOW_FROM = 30;

let current: SyncProgress | null = null;
const listeners = new Set<() => void>();

export function setSyncProgress(progress: SyncProgress | null) {
  current = progress;
  for (const listener of listeners) listener();
}

export const subscribeSyncProgress = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const syncProgressNow = () => current;
