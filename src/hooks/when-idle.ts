/**
 * requestIdleCallback that always runs: an idle callback queued from inside another one can be
 * dropped on React Native (the Review's week then never finished deriving on a cold open), so
 * each request also has a timeout that forces it.
 */
const IDLE_TIMEOUT_MS = 150;

export function whenIdle(callback: () => void): number {
  return requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
}
