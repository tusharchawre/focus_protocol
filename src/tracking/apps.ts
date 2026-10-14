import type { AppClass } from './types';

/** Tagged Junk out of the box; every other app starts Neutral. */
export const DEFAULT_JUNK_APPS = [
  'com.brave.browser',
  'com.google.android.youtube',
  'com.instagram.android',
  'com.twitter.android',
  'com.reddit.frontpage',
];

export function classOf(app: string | null, rules: Map<string, AppClass>): AppClass {
  if (!app) return 'neutral';
  return rules.get(app) ?? (DEFAULT_JUNK_APPS.includes(app) ? 'junk' : 'neutral');
}
