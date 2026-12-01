// The Mac's own day, for the "This Mac" card on the Mac's Today: screen time, Junk time, the
// first Junk and the top apps and sites, from the Mac's events (device 'mac', written by
// mac/activity.ts; a site in a browser is its own "app", named by its host).
import { parseUrl, siteMatches } from '@/blocker/model';

import { appUses } from './derive';
import type { AppClass, TrackingEvent } from './types';

export type MacDay = {
  screenMinutes: number;
  junkMinutes: number;
  firstJunk: { at: number; app: string } | null;
  top: { app: string; minutes: number; junk: boolean }[];
};

const MINUTE = 60_000;

/** The lock screen and screen saver: the Mac is idle, not in use (older events have them). */
export const MAC_IDLE_APPS = new Set(['com.apple.loginwindow', 'com.apple.ScreenSaver.Engine']);

/**
 * A Mac app or site's class: its own App tag (a site also by its parent domains, so a tag on
 * youtube.com covers www.youtube.com); else a site on the blocking list counts as Junk; else
 * Neutral.
 */
export function macClass(app: string, rules: Map<string, AppClass>, blocked: string[]): AppClass {
  // Exact only: the phone's Android tags (com.brave.browser) never match Mac bundle ids, so a
  // browser counts by the site in it, not as Junk itself.
  const own = rules.get(app);
  if (own) return own;
  if (!app.includes('.')) return 'neutral';
  const parts = app.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = rules.get(parts.slice(i).join('.'));
    if (parent) return parent;
  }
  const url = parseUrl(`https://${app}/`);
  return url && blocked.some((site) => siteMatches(site, url)) ? 'junk' : 'neutral';
}

export function macDay(
  events: TrackingEvent[],
  rules: Map<string, AppClass>,
  blocked: string[],
  from: number,
  to: number,
  now: number,
): MacDay {
  const totals = new Map<string, number>();
  let junkMs = 0;
  let firstJunk: MacDay['firstJunk'] = null;
  const classOf = new Map<string, AppClass>();
  const cls = (app: string) => {
    let c = classOf.get(app);
    if (!c) classOf.set(app, (c = macClass(app, rules, blocked)));
    return c;
  };
  for (const use of appUses(events, Math.min(now, to))) {
    if (MAC_IDLE_APPS.has(use.app)) continue;
    const start = Math.max(use.start, from);
    const ms = Math.min(use.end, to) - start;
    if (ms <= 0) continue;
    totals.set(use.app, (totals.get(use.app) ?? 0) + ms);
    if (cls(use.app) === 'junk') {
      junkMs += ms;
      if (!firstJunk || start < firstJunk.at) firstJunk = { at: start, app: use.app };
    }
  }
  const screenMs = [...totals.values()].reduce((a, b) => a + b, 0);
  const top = [...totals]
    .map(([app, ms]) => ({ app, minutes: Math.round(ms / MINUTE), junk: cls(app) === 'junk' }))
    .filter((t) => t.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 4);
  return {
    screenMinutes: Math.round(screenMs / MINUTE),
    junkMinutes: Math.round(junkMs / MINUTE),
    firstJunk,
    top,
  };
}
