// Tiny change signal: repo writes call notifyDbChanged(topic), useDbQuery re-runs. A query can
// list the topics it depends on, so a habit check doesn't reload two weeks of tracking.

export type DbTopic =
  /** Answers to Unconfirmed windows, and day types (sick, off). */
  | 'answers'
  /** Reasons picked on a First Junk Slip. */
  | 'reasons'
  | 'habits'
  /** Journal entries. */
  | 'journal'
  | 'logs'
  | 'routines'
  | 'sessions'
  | 'settings'
  | 'tags'
  | 'tracking'
  /**
   * Tracking for days before yesterday: app tags, Not Junk, or a sync reaching that far back
   * (first import). A routine sync only says 'tracking'.
   */
  | 'history'
  /** Everything may have changed (migration, restore, seed). */
  | 'all';

type Listener = (topic: DbTopic) => void;

const listeners = new Set<Listener>();

export function subscribeDbChanges(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyDbChanged(topic: DbTopic = 'all') {
  listeners.forEach((listener) => listener(topic));
}
