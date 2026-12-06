// Blocking: sites (in every browser) and apps blocked outside one open window a day. The phone's
// BlockerVpn (modules/usage-tracker, BlockRules.kt) enforces this same state and the same
// rules; src/blocker/cases.json is checked against both.
//
// Tightening works at once: adding a site or an app, narrowing the window, Strict on. Once the
// blocker has run (armed), loosening waits LOOSEN_DELAY_MS as a pending change: removing a site
// or an app, widening the window, Strict off. Pending changes are applied by whoever reads the state when they're due.
import {
  addDays,
  dayOf,
  isWithinMinutes,
  minuteOfDay,
  parseTimeOfDay,
  timestampAt,
  weekStart,
} from '@/time';

import { hiddenCandidates, hiddenSite, isHidden } from './hidden';

export type BlockWindow = { start: string; end: string };

/**
 * A pass opens every site and app from `at` until `until`. Quick: taken on the spot, after a
 * wait, 3 in any 7 days, up to 30 minutes. Planned (travel): set ahead, and once the blocker
 * has run it can only start 24 hours later, like any other loosening.
 */
export type Pass = {
  at: number;
  until: number;
  kind: 'quick' | 'planned';
  reason: string;
  /** When it was asked for. */
  made: number;
};

export type Pending =
  | { at: number; kind: 'remove'; site: string }
  | { at: number; kind: 'removeApp'; app: string }
  | { at: number; kind: 'window'; window: BlockWindow | null }
  | { at: number; kind: 'strict'; value: boolean };

export type BlockerState = {
  v: 1;
  /** Normalized: host (no www.) plus an optional path, e.g. 'youtube.com', 'youtube.com/shorts'. */
  sites: string[];
  /** Package names of apps blocked outside the window, e.g. com.google.android.youtube. */
  apps: string[];
  /**
   * A private site's first letter, by its fingerprint ('#…' in `sites`): the one hint shown in
   * the list. The name itself is never kept.
   */
  hints?: Record<string, string>;
  /** When the sites open each day; null: never. */
  window: BlockWindow | null;
  /** Mac: Quit is refused while sites are blocked. (The phone's guard needed Accessibility.) */
  strict: boolean;
  /** The window's time zone, kept from the first save. */
  tz: string;
  /** The app's day start (dayBoundaryHour), for the block page's day bar and count. */
  dayStart: number;
  /** When the lists were last edited, on either device: the newest edit wins in sync. */
  updatedAt: number;
  /** When a blocker first ran (phone or Mac); from then on, loosening waits a day. 0: never. */
  armedAt: number;
  pending: Pending[];
  /** Passes: everything open for a while (taken now, or planned ahead), kept 30 days. */
  passes?: Pass[];
};

export const LOOSEN_DELAY_MS = 24 * 60 * 60 * 1000;

/** What the phone blocks before the app ever saves (BlockState.DEFAULT_SITES in Kotlin). */
export function defaultState(tz: string): BlockerState {
  return {
    v: 1,
    sites: ['youtube.com', 'reddit.com'],
    apps: [
      'com.google.android.youtube',
      'com.netflix.mediaclient',
      'com.amazon.avod.thirdpartyclient',
    ],
    window: { start: '22:00', end: '00:00' },
    strict: true,
    tz,
    dayStart: 4,
    updatedAt: 0,
    armedAt: 0,
    pending: [],
  };
}

export type ParsedUrl = { host: string; path: string };

/** Host (lowercase, no www.) and path of an address as a browser shows it; null if not a site. */
export function parseUrl(text: string): ParsedUrl | null {
  let s = text.trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  const cut = s.search(/[/?#]/);
  let host = cut < 0 ? s : s.slice(0, cut);
  let path = cut < 0 ? '' : s.slice(cut);
  const query = path.search(/[?#]/);
  if (query >= 0) path = path.slice(0, query);
  host = host
    .slice(host.lastIndexOf('@') + 1)
    .split(':')[0]
    .replace(/\.+$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host.includes('.') || host.startsWith('.') || host.includes('..')) return null;
  if (!/^[\p{L}\p{N}.-]+$/u.test(host)) return null;
  return { host, path };
}

/** What the user typed as a list entry: 'https://www.YouTube.com/shorts/' → 'youtube.com/shorts'. */
export function normalizeSite(input: string): string | null {
  const url = parseUrl(input);
  return url ? url.host + url.path.replace(/\/+$/, '') : null;
}

/** Whether an address falls under a list entry: same host or a subdomain, then the path prefix. */
export function siteMatches(site: string, url: ParsedUrl): boolean {
  const entry = parseUrl(site);
  if (!entry) return false;
  if (url.host !== entry.host && !url.host.endsWith(`.${entry.host}`)) return false;
  const path = entry.path.replace(/\/+$/, '');
  return !path || url.path === path || url.path.startsWith(`${path}/`);
}

/** The first list entry an address falls under, or null. */
export function blockedBy(sites: string[], text: string): string | null {
  const url = parseUrl(text);
  if (!url) return null;
  const plain = sites.find((site) => !isHidden(site) && siteMatches(site, url));
  if (plain) return plain;
  if (!sites.some(isHidden)) return null;
  const candidates = hiddenCandidates(url);
  return sites.find((site) => isHidden(site) && candidates.has(site)) ?? null;
}

export function isOpenAt(window: BlockWindow | null, now: number, tz: string): boolean {
  if (!window) return false;
  const [start, end] = [parseTimeOfDay(window.start), parseTimeOfDay(window.end)];
  return isWithinMinutes(minuteOfDay(now, tz), start, end);
}

/** Every minute `next` is open, `current` is open too: never open counts as the tightest. */
export function isNarrower(next: BlockWindow | null, current: BlockWindow | null): boolean {
  if (!next) return true;
  if (!current) return false;
  const [ns, ne] = [parseTimeOfDay(next.start), parseTimeOfDay(next.end)];
  const [cs, ce] = [parseTimeOfDay(current.start), parseTimeOfDay(current.end)];
  for (let m = 0; m < 1440; m++) {
    if (isWithinMinutes(m, ns, ne) && !isWithinMinutes(m, cs, ce)) return false;
  }
  return true;
}

/** The state with the pending changes due by `now` applied. */
export function settle(state: BlockerState, now: number): BlockerState {
  const due = state.pending.filter((p) => p.at <= now).sort((a, b) => a.at - b.at);
  if (due.length === 0) return state;
  let { sites, apps, window, strict } = state;
  for (const p of due) {
    if (p.kind === 'remove') {
      sites = sites.filter((s) => s !== p.site);
    } else if (p.kind === 'removeApp') apps = apps.filter((a) => a !== p.app);
    else if (p.kind === 'window') window = p.window;
    else strict = p.value;
  }
  return {
    ...state,
    sites,
    hints: keepHints(state.hints, sites),
    apps,
    window,
    strict,
    pending: state.pending.filter((p) => p.at > now),
  };
}

/**
 * Adds at once (and drops a pending removal of the same site); null if it isn't a site. A
 * private site goes on the list only as its fingerprint (src/blocker/hidden.ts): its name is
 * never stored, shown or synced, and it can only be deleted.
 */
export function addSite(
  state: BlockerState,
  input: string,
  now: number,
  options: { private?: boolean } = {},
): BlockerState | null {
  const normal = normalizeSite(input);
  if (!normal) return null;
  const site = options.private ? hiddenSite(normal) : normal;
  const s = settle(state, now);
  return {
    ...s,
    ...(options.private ? { hints: { ...s.hints, [site]: normal.charAt(0) } } : {}),
    sites: s.sites.includes(site) ? s.sites : [...s.sites, site],
    pending: s.pending.filter((p) => !(p.kind === 'remove' && p.site === site)),
  };
}

/** Several sites at once, separated by spaces, commas or new lines. `bad`: the parts that
 *  aren't sites (nothing is added when every part is bad). */
export function addSites(
  state: BlockerState,
  input: string,
  now: number,
  options: { private?: boolean } = {},
): { state: BlockerState | null; bad: string[] } {
  const parts = input.split(/[\s,]+/).filter(Boolean);
  let next: BlockerState | null = null;
  const bad: string[] = [];
  for (const part of parts) {
    const added = addSite(next ?? state, part, now, options);
    if (added) next = added;
    else bad.push(part);
  }
  return { state: next, bad };
}

export function removeSite(
  state: BlockerState,
  site: string,
  armed: boolean,
  now: number,
): BlockerState {
  const s = settle(state, now);
  if (!armed) {
    return {
      ...s,
      sites: s.sites.filter((x) => x !== site),
      hints: keepHints(
        s.hints,
        s.sites.filter((x) => x !== site),
      ),
      pending: s.pending.filter((p) => !(p.kind === 'remove' && p.site === site)),
    };
  }
  if (s.pending.some((p) => p.kind === 'remove' && p.site === site)) return s;
  return { ...s, pending: [...s.pending, { at: now + LOOSEN_DELAY_MS, kind: 'remove', site }] };
}

/** Blocks an app at once (and drops a pending unblock of it). */
export function addApp(state: BlockerState, app: string, now: number): BlockerState {
  const s = settle(state, now);
  return {
    ...s,
    apps: s.apps.includes(app) ? s.apps : [...s.apps, app],
    pending: s.pending.filter((p) => !(p.kind === 'removeApp' && p.app === app)),
  };
}

export function removeApp(
  state: BlockerState,
  app: string,
  armed: boolean,
  now: number,
): BlockerState {
  const s = settle(state, now);
  if (!armed) {
    return {
      ...s,
      apps: s.apps.filter((a) => a !== app),
      pending: s.pending.filter((p) => !(p.kind === 'removeApp' && p.app === app)),
    };
  }
  if (s.pending.some((p) => p.kind === 'removeApp' && p.app === app)) return s;
  return { ...s, pending: [...s.pending, { at: now + LOOSEN_DELAY_MS, kind: 'removeApp', app }] };
}

/** A new window replaces any pending one; it waits only if it opens a minute the current doesn't. */
export function setWindow(
  state: BlockerState,
  window: BlockWindow | null,
  armed: boolean,
  now: number,
): BlockerState {
  const s = settle(state, now);
  const others = s.pending.filter((p) => p.kind !== 'window');
  if (!armed || isNarrower(window, s.window)) return { ...s, window, pending: others };
  return { ...s, pending: [...others, { at: now + LOOSEN_DELAY_MS, kind: 'window', window }] };
}

export function setStrict(
  state: BlockerState,
  value: boolean,
  armed: boolean,
  now: number,
): BlockerState {
  const s = settle(state, now);
  const others = s.pending.filter((p) => p.kind !== 'strict');
  if (value || !armed) return { ...s, strict: value, pending: others };
  return {
    ...s,
    pending: [...others, { at: now + LOOSEN_DELAY_MS, kind: 'strict', value: false }],
  };
}

/** Drops a pending change: keeping things as they are is never looser. */
export function cancelPending(state: BlockerState, pending: Pending, now: number): BlockerState {
  const s = settle(state, now);
  return {
    ...s,
    pending: s.pending.filter(
      (p) =>
        !(
          p.kind === pending.kind &&
          p.at === pending.at &&
          (p.kind !== 'remove' || pending.kind !== 'remove' || p.site === pending.site) &&
          (p.kind !== 'removeApp' || pending.kind !== 'removeApp' || p.app === pending.app)
        ),
    ),
  };
}

/** Saved JSON → state; anything unreadable falls back to the defaults the phone also uses. */
export function parseState(json: string | null, tz: string): BlockerState {
  if (!json) return defaultState(tz);
  try {
    const raw = JSON.parse(json) as Partial<BlockerState> & { private?: unknown };
    // Saved before fingerprints: its private sites were plain names in a list of their own.
    // Turned into fingerprints here, so the names are gone from the next save on.
    const old = new Set(
      Array.isArray(raw.private)
        ? raw.private.filter((x): x is string => typeof x === 'string')
        : [],
    );
    const hide = (site: string) => (old.has(site) ? hiddenSite(site) : site);
    const hints: Record<string, string> = {};
    if (raw.hints && typeof raw.hints === 'object') {
      for (const [fp, letter] of Object.entries(raw.hints)) {
        if (typeof letter === 'string') hints[fp] = letter.slice(0, 1);
      }
    }
    for (const site of old) hints[hiddenSite(site)] = site.charAt(0);
    return {
      v: 1,
      sites: Array.isArray(raw.sites)
        ? raw.sites.filter((s): s is string => typeof s === 'string').map(hide)
        : [],
      ...(Object.keys(hints).length ? { hints } : {}),
      passes: Array.isArray(raw.passes)
        ? raw.passes.filter(
            (p): p is Pass =>
              !!p && typeof p.at === 'number' && typeof p.until === 'number' && p.until > p.at,
          )
        : [],
      apps: Array.isArray(raw.apps)
        ? raw.apps.filter((a) => typeof a === 'string')
        : defaultState(tz).apps,
      window: raw.window ?? null,
      strict: raw.strict ?? true,
      tz: raw.tz || tz,
      dayStart: typeof raw.dayStart === 'number' ? raw.dayStart : 4,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      armedAt: typeof raw.armedAt === 'number' ? raw.armedAt : 0,
      pending: Array.isArray(raw.pending)
        ? raw.pending.map((p) => (p.kind === 'remove' ? { ...p, site: hide(p.site) } : p))
        : [],
    };
  } catch {
    return defaultState(tz);
  }
}

export function windowLabel(window: BlockWindow | null): string {
  return window ? `${window.start}–${window.end}` : 'Never';
}

/** Minutes the window is open each day (0 if it never opens). */
export function windowMinutes(window: BlockWindow | null): number {
  if (!window) return 0;
  return (((parseTimeOfDay(window.end) - parseTimeOfDay(window.start)) % 1440) + 1440) % 1440;
}

/** Minutes from `now` until the clock next reads `time` in `tz` (0: it does now). */
export function minutesUntil(time: string, now: number, tz: string): number {
  return (((parseTimeOfDay(time) - minuteOfDay(now, tz)) % 1440) + 1440) % 1440;
}

/**
 * The window as stretches of a day bar that starts at `boundaryHour`: [from, to) in minutes
 * from the bar's start, 0–1440. A window across the bar's start is two stretches.
 */
export function windowSegments(
  window: BlockWindow | null,
  boundaryHour: number,
): [number, number][] {
  if (!window) return [];
  const shift = (time: string) =>
    (((parseTimeOfDay(time) - boundaryHour * 60) % 1440) + 1440) % 1440;
  const [s, e] = [shift(window.start), shift(window.end)];
  if (s === e) return [];
  if (s < e) return [[s, e]];
  return (
    [
      [s, 1440],
      [0, e],
    ] as [number, number][]
  ).filter(([a, b]) => b > a);
}

/** Only the hints of private sites still listed. */
function keepHints(hints: Record<string, string> | undefined, sites: string[]) {
  if (!hints) return undefined;
  return Object.fromEntries(Object.entries(hints).filter(([fp]) => sites.includes(fp)));
}

/** A private site's one letter, or '•' when there is none. */
export function privateHint(state: BlockerState, site: string): string {
  return state.hints?.[site]?.toUpperCase() ?? '•';
}

/** A private site: on the list only as its fingerprint. */
export function isPrivate(site: string): boolean {
  return isHidden(site);
}

const PRIVATE_NAME = 'A private site';

type CheckResult = { blocked: false } | { blocked: true; name: string; kind: 'site' | 'app' };

/**
 * Is this app or address blocked right now? The Mac's blocker asks this for the app in front and
 * the browser's address (the phone's service holds the same rules in Kotlin). A private site is
 * never named.
 */
export function check(
  state: BlockerState,
  now: number,
  input: { app?: string; appName?: string; url?: string },
): CheckResult {
  const s = settle(state, now);
  if (isOpenNow(s, now)) return { blocked: false };
  if (input.url) {
    const site = blockedBy(s.sites, input.url);
    if (site) {
      return { blocked: true, kind: 'site', name: isHidden(site) ? PRIVATE_NAME : site };
    }
  }
  if (input.app && s.apps.includes(input.app)) {
    return { blocked: true, kind: 'app', name: input.appName ?? input.app };
  }
  return { blocked: false };
}

/** The newer of two copies (the phone's own, the synced one); null when neither exists. */
export function newest(a: BlockerState | null, b: BlockerState | null): BlockerState | null {
  if (!a) return b;
  if (!b) return a;
  return b.updatedAt > a.updatedAt ? b : a;
}

/**
 * Strict on the Mac: while it's on, the blocker has run (armed) and something is blocked right
 * now, the Mac app refuses to quit. `opens`: when the window next opens ("22:00"), or null when
 * it's blocked all day.
 */
export function strictLock(
  state: BlockerState,
  now: number,
): { locked: boolean; opens: string | null } {
  const s = settle(state, now);
  const blocking = s.sites.length > 0 || s.apps.length > 0;
  const locked = s.strict && s.armedAt > 0 && blocking && !isOpenNow(s, now);
  return { locked, opens: s.window?.start ?? null };
}

// ─── Passes ──────────────────────────────────────────────────────────────────

/** Quick passes allowed each week (Monday to Sunday). */
export const QUICK_PASSES = 3;
export const QUICK_PASS_MINUTES = [5, 15, 30] as const;
/** The wait before a quick pass can be taken (the app counts it down). */
export const PASS_WAIT_SECONDS = 60;
/** The longest planned pass. */
const MAX_PLANNED_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_PASSES_MS = 30 * 24 * 60 * 60 * 1000;

/** The pass in force at `now`, if any. */
export function activePass(state: BlockerState, now: number): Pass | null {
  return (state.passes ?? []).find((p) => p.at <= now && now < p.until) ?? null;
}

/** Planned passes still to come. */
export function upcomingPasses(state: BlockerState, now: number): Pass[] {
  return (state.passes ?? []).filter((p) => p.at > now).sort((a, b) => a.at - b.at);
}

/**
 * When the pass week of `now` begins, and the next one: Monday at the start of the day (4 AM),
 * in the blocker's time zone, so Sunday night until 4 AM is still Sunday.
 */
function passWeek(state: BlockerState, now: number): { start: number; next: number } {
  const config = { boundaryHour: state.dayStart, timeZone: state.tz };
  const monday = weekStart(dayOf(now, config), 1);
  const time = `${String(state.dayStart).padStart(2, '0')}:00`;
  return {
    start: timestampAt(monday, time, config),
    next: timestampAt(addDays(monday, 7), time, config),
  };
}

function quickPassesUsed(state: BlockerState, now: number): number {
  const { start } = passWeek(state, now);
  return (state.passes ?? []).filter((p) => p.kind === 'quick' && p.made >= start).length;
}

/** Quick passes left this week (Monday to Sunday). */
export function quickPassesLeft(state: BlockerState, now: number): number {
  return Math.max(0, QUICK_PASSES - quickPassesUsed(state, now));
}

/** When the passes come back once they're all used: next Monday at the start of the day. */
export function nextQuickPassAt(state: BlockerState, now: number): number | null {
  return quickPassesUsed(state, now) >= QUICK_PASSES ? passWeek(state, now).next : null;
}

function withPass(state: BlockerState, pass: Pass, now: number): BlockerState {
  const kept = (state.passes ?? []).filter((p) => p.until > now - KEEP_PASSES_MS);
  return { ...state, passes: [...kept, pass] };
}

/** A quick pass from now, or null when none are left. */
export function takeQuickPass(
  state: BlockerState,
  minutes: number,
  reason: string,
  now: number,
): BlockerState | null {
  if (quickPassesLeft(state, now) <= 0) return null;
  const m = Math.min(Math.max(1, minutes), Math.max(...QUICK_PASS_MINUTES));
  return withPass(
    state,
    { at: now, until: now + m * 60_000, kind: 'quick', reason, made: now },
    now,
  );
}

/**
 * A planned pass (travel): [from, to). Once the blocker has run it starts 24 hours from now at
 * the earliest; at most 7 days long.
 */
export function planPass(
  state: BlockerState,
  from: number,
  to: number,
  reason: string,
  armed: boolean,
  now: number,
): BlockerState | null {
  const start = Math.max(from, armed ? now + LOOSEN_DELAY_MS : now);
  if (to <= start || to - start > MAX_PLANNED_MS) return null;
  return withPass(state, { at: start, until: to, kind: 'planned', reason, made: now }, now);
}

/** Ends the pass in force (or drops a planned one) now: tightening, so at once. */
export function endPass(state: BlockerState, pass: Pass, now: number): BlockerState {
  return {
    ...state,
    passes: (state.passes ?? []).flatMap((p) => {
      if (p.at !== pass.at || p.made !== pass.made) return [p];
      if (p.at > now) return [];
      return [{ ...p, until: now }];
    }),
  };
}

/** Open now: inside the window, or a pass. */
function isOpenNow(state: BlockerState, now: number): boolean {
  return isOpenAt(state.window, now, state.tz) || activePass(state, now) !== null;
}
