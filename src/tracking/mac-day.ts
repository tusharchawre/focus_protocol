// The Mac's own day, for the "This Mac" card on the Mac's Today: screen time, Junk time, the
// first Junk and the top apps and sites, from the Mac's events (device 'mac', written by
// mac/activity.ts; a site in a browser is its own "app", named by its host).
import { appUses, mergeSessions } from './derive';
import { macClass } from './sites';
import type { AppClass, TrackingEvent } from './types';

export type MacDay = {
  screenMinutes: number;
  junkMinutes: number;
  firstJunk: { at: number; app: string } | null;
  top: { app: string; minutes: number; junk: boolean }[];
};

const MINUTE = 60_000;

/** The lock screen and screen saver: the Mac is idle, not in use (older events have them). */
export { macClass } from './sites';

export const MAC_IDLE_APPS = new Set(['com.apple.loginwindow', 'com.apple.ScreenSaver.Engine']);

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
 * Each moment counts once for screen and Junk time, and once per app. A Junk site visited for
 * less than `graceMs` in a row (opened and blocked at once, or a quick look) isn't Junk, as with
 * a phone browser.
 */
export function macDay(
  tracks: TrackingEvent[][],
  rules: Map<string, AppClass>,
  blocked: string[],
  from: number,
  to: number,
  now: number,
  graceMs = 0,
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
    const visits = mergeSessions(spans.map(([start, end]) => ({ app, start, end }))).filter(
      (v) => v.end - v.start >= graceMs,
    );
    for (const v of visits) {
      junk.push([v.start, v.end]);
      if (!firstJunk || v.start < firstJunk.at) firstJunk = { at: v.start, app };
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
