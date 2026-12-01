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

type Span = [number, number];

/** Total length of possibly overlapping spans, each moment counted once. */
function unionMs(spans: Span[]): number {
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

/**
 * The Mac's day from its tracks: the app in front ('mac') and what a browser is playing
 * ('mac-media'), which can overlap (YouTube playing in one window while typing in another).
 * Each moment counts once for screen and Junk time, and once per app.
 */
export function macDay(
  tracks: TrackingEvent[][],
  rules: Map<string, AppClass>,
  blocked: string[],
  from: number,
  to: number,
  now: number,
): MacDay {
  const byApp = new Map<string, Span[]>();
  const classOf = new Map<string, AppClass>();
  const cls = (app: string) => {
    let c = classOf.get(app);
    if (!c) classOf.set(app, (c = macClass(app, rules, blocked)));
    return c;
  };
  for (const events of tracks) {
    for (const use of appUses(events, Math.min(now, to))) {
      if (MAC_IDLE_APPS.has(use.app)) continue;
      const span: Span = [Math.max(use.start, from), Math.min(use.end, to)];
      if (span[1] <= span[0]) continue;
      const list = byApp.get(use.app) ?? [];
      list.push(span);
      byApp.set(use.app, list);
    }
  }
  const all: Span[] = [];
  const junk: Span[] = [];
  let firstJunk: MacDay['firstJunk'] = null;
  for (const [app, spans] of byApp) {
    all.push(...spans);
    if (cls(app) !== 'junk') continue;
    junk.push(...spans);
    for (const [start] of spans) {
      if (!firstJunk || start < firstJunk.at) firstJunk = { at: start, app };
    }
  }
  const top = [...byApp]
    .map(([app, spans]) => ({
      app,
      minutes: Math.round(unionMs(spans) / MINUTE),
      junk: cls(app) === 'junk',
    }))
    .filter((t) => t.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 4);
  return {
    screenMinutes: Math.round(unionMs(all) / MINUTE),
    junkMinutes: Math.round(unionMs(junk) / MINUTE),
    firstJunk,
    top,
  };
}
