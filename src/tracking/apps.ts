import type { AppClass } from './types';

/** Tagged Junk out of the box; every other app starts Neutral. */
export const DEFAULT_JUNK_APPS = [
  'com.brave.browser',
  'com.google.android.youtube',
  'com.instagram.android',
  'com.twitter.android',
  'com.reddit.frontpage',
];

/**
 * Browsers: Junk only after a few continuous minutes (junkGraceMin), since a browser is also
 * used for quick lookups. Brave is the one tagged Junk out of the box; the others count once
 * they're tagged Junk.
 */
export const KNOWN_BROWSERS = [
  'com.brave.browser',
  'com.android.chrome',
  'org.mozilla.firefox',
  'com.microsoft.emmx',
  'com.opera.browser',
  'com.opera.mini.native',
  'com.sec.android.app.sbrowser',
  'com.duckduckgo.mobile.android',
  'com.vivaldi.browser',
  'com.kiwibrowser.browser',
];

export function classOf(app: string | null, rules: Map<string, AppClass>): AppClass {
  if (!app) return 'neutral';
  return rules.get(app) ?? (DEFAULT_JUNK_APPS.includes(app) ? 'junk' : 'neutral');
}
