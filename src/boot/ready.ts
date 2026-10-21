// Whether launch work is done: the database is open (migrated) and Today has drawn its first
// data (the saved snapshot or the first report). The boot splash waits on it.

let ready = false;
const listeners = new Set<() => void>();

/** Called by Today once its card and rows have data. Idempotent. */
export function markBootReady() {
  if (ready) return;
  ready = true;
  listeners.forEach((l) => l());
}

export function isBootReady() {
  return ready;
}

/** Calls `listener` once launch work is done (at once if it already is). */
export function onBootReady(listener: () => void) {
  if (ready) {
    listener();
    return () => undefined;
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
