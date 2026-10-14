import { type Href, router } from 'expo-router';

/**
 * Back one screen, or to `fallback` when there's nothing to go back to (the screen was
 * opened from a link or after a reload), so a Back button never does nothing.
 */
export function goBack(fallback: Href = '/') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/** A second push within this window is a double tap, not a new navigation. */
const PUSH_COOLDOWN_MS = 600;
let lastPushAt = 0;

/** router.push that ignores the second tap of a double tap, so a screen never opens twice. */
export function push(href: Href) {
  const now = Date.now();
  if (now - lastPushAt < PUSH_COOLDOWN_MS) return;
  lastPushAt = now;
  router.push(href);
}
