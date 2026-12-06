import { describe, expect, test } from 'bun:test';

import cases from './cases.json';
import { hiddenSite } from './hidden';
import {
  addApp,
  check,
  newest,
  isPrivate,
  addSite,
  addSites,
  blockedBy,
  type BlockerState,
  cancelPending,
  defaultState,
  isNarrower,
  isOpenAt,
  LOOSEN_DELAY_MS,
  minutesUntil,
  normalizeSite,
  parseState,
  type Pending,
  removeApp,
  removeSite,
  setStrict,
  setWindow,
  privateHint,
  activePass,
  endPass,
  planPass,
  nextQuickPassAt,
  quickPassesLeft,
  takeQuickPass,
  upcomingPasses,
  settle,
  strictLock,
  windowMinutes,
  windowSegments,
} from './model';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-01T10:00:00Z'); // 15:30 in Kolkata

describe('shared cases (BlockRules.kt runs the same file)', () => {
  test.each(cases.urls)('$text with $sites', ({ sites, text, blocked }) => {
    const hit = blockedBy(sites, text);
    expect(hit === null ? null : normalizeSite(hit)).toBe(blocked);
  });

  test.each(cases.states)('$name', (c) => {
    const raw = c.state as unknown as BlockerState & { pending: (Pending & { at: string })[] };
    const state: BlockerState = {
      ...raw,
      pending: raw.pending.map((p) => ({ ...p, at: Date.parse(p.at) }) as Pending),
    };
    const now = Date.parse(c.now);
    const s = settle(state, now);
    expect(isOpenAt(s.window, now, s.tz)).toBe(c.open);
    expect(s.sites.map((x) => normalizeSite(x))).toEqual(c.sites);
    expect(s.strict).toBe(c.strict);
    expect(s.apps).toEqual(c.apps);
  });
});

describe('normalizeSite', () => {
  test('keeps host and path, drops scheme, www, port, query and trailing slash', () => {
    expect(normalizeSite(' https://www.YouTube.com:443/Shorts/?x=1 ')).toBe('youtube.com/shorts');
    expect(normalizeSite('reddit.com')).toBe('reddit.com');
  });
  test('rejects what is not a site', () => {
    expect(normalizeSite('youtube')).toBeNull();
    expect(normalizeSite('two words.com')).toBeNull();
    expect(normalizeSite('')).toBeNull();
  });
});

describe('isNarrower', () => {
  const w = (start: string, end: string) => ({ start, end });
  test('inside, equal, or never open is narrower', () => {
    expect(isNarrower(w('22:30', '23:30'), w('22:00', '00:00'))).toBe(true);
    expect(isNarrower(w('22:00', '00:00'), w('22:00', '00:00'))).toBe(true);
    expect(isNarrower(null, w('22:00', '00:00'))).toBe(true);
    expect(isNarrower(w('23:30', '00:00'), w('23:00', '01:00'))).toBe(true);
  });
  test('any minute outside the current window is wider', () => {
    expect(isNarrower(w('21:00', '23:00'), w('22:00', '00:00'))).toBe(false);
    expect(isNarrower(w('22:00', '00:30'), w('22:00', '00:00'))).toBe(false);
    expect(isNarrower(w('08:00', '09:00'), null)).toBe(false);
  });
});

describe('changes', () => {
  const base = (): BlockerState => ({
    ...defaultState(TZ),
    window: { start: '22:00', end: '00:00' },
  });

  test('adding is immediate and cancels a pending removal of the same site', () => {
    const removed = removeSite(base(), 'reddit.com', true, NOW);
    const added = addSite(removed, 'https://www.reddit.com/', NOW + 1)!;
    expect(added.sites).toContain('reddit.com');
    expect(added.pending).toEqual([]);
    expect(addSite(base(), 'not a site', NOW)).toBeNull();
  });

  test('several sites at once, private ones kept private', () => {
    const { state, bad } = addSites(base(), 'x.com, Instagram.com\nnope', NOW, { private: true });
    expect(state!.sites).toEqual([
      'youtube.com',
      'reddit.com',
      hiddenSite('x.com'),
      hiddenSite('instagram.com'),
    ]);
    expect(JSON.stringify(state)).not.toContain('instagram');
    expect(bad).toEqual(['nope']);
    expect(addSites(base(), '  ', NOW).state).toBeNull();
  });

  test('before the blocker has run, loosening is immediate', () => {
    expect(removeSite(base(), 'reddit.com', false, NOW).sites).toEqual(['youtube.com']);
    const wider = setWindow(base(), { start: '20:00', end: '00:00' }, false, NOW);
    expect(wider.window).toEqual({ start: '20:00', end: '00:00' });
    expect(setStrict(base(), false, false, NOW).strict).toBe(false);
  });

  test('once armed, removing a site waits a day, then applies', () => {
    const s = removeSite(base(), 'reddit.com', true, NOW);
    expect(s.sites).toContain('reddit.com');
    expect(s.pending).toEqual([{ at: NOW + LOOSEN_DELAY_MS, kind: 'remove', site: 'reddit.com' }]);
    expect(removeSite(s, 'reddit.com', true, NOW + 5).pending).toHaveLength(1);
    expect(settle(s, NOW + LOOSEN_DELAY_MS).sites).toEqual(['youtube.com']);
  });

  test('once armed, a narrower window is immediate and a wider one waits', () => {
    const narrow = setWindow(base(), { start: '22:30', end: '23:30' }, true, NOW);
    expect(narrow.window).toEqual({ start: '22:30', end: '23:30' });
    const wide = setWindow(base(), { start: '20:00', end: '00:00' }, true, NOW);
    expect(wide.window).toEqual({ start: '22:00', end: '00:00' });
    expect(wide.pending).toHaveLength(1);
    // A narrower window later replaces the pending wider one.
    const back = setWindow(wide, null, true, NOW + 10);
    expect(back.window).toBeNull();
    expect(back.pending).toEqual([]);
  });

  test('Strict on is immediate; off waits; cancelling keeps it on', () => {
    const off = setStrict(base(), false, true, NOW);
    expect(off.strict).toBe(true);
    expect(off.pending).toHaveLength(1);
    expect(cancelPending(off, off.pending[0], NOW + 1).pending).toEqual([]);
    expect(setStrict(off, true, true, NOW + 1).pending).toEqual([]);
  });
});

describe('parseState', () => {
  test('missing or broken state falls back to the defaults the phone uses', () => {
    expect(parseState(null, TZ)).toEqual(defaultState(TZ));
    expect(parseState('{not json', TZ)).toEqual(defaultState(TZ));
  });
  test('keeps a saved never-open window', () => {
    const s = parseState(JSON.stringify({ ...defaultState('UTC'), window: null }), TZ);
    expect(s.window).toBeNull();
    expect(s.tz).toBe('UTC');
  });
});

describe('day bar helpers', () => {
  const w = (start: string, end: string) => ({ start, end });
  test('windowSegments shifts to the day start and splits across it', () => {
    expect(windowSegments(w('22:00', '00:00'), 4)).toEqual([[1080, 1200]]);
    expect(windowSegments(w('02:00', '05:00'), 4)).toEqual([
      [1320, 1440],
      [0, 60],
    ]);
    expect(windowSegments(w('02:00', '04:00'), 4)).toEqual([[1320, 1440]]);
    expect(windowSegments(null, 4)).toEqual([]);
  });
  test('windowMinutes and minutesUntil wrap past midnight', () => {
    expect(windowMinutes(w('22:00', '00:00'))).toBe(120);
    expect(windowMinutes(w('23:30', '00:15'))).toBe(45);
    expect(windowMinutes(null)).toBe(0);
    expect(minutesUntil('22:00', NOW, TZ)).toBe(390); // 15:30 → 22:00
    expect(minutesUntil('15:00', NOW, TZ)).toBe(1410);
  });
});

describe('apps', () => {
  const base = (): BlockerState => defaultState(TZ);
  const DEFAULT_APPS = [
    'com.google.android.youtube',
    'com.netflix.mediaclient',
    'com.amazon.avod.thirdpartyclient',
  ];
  test('YouTube, Netflix and Prime Video are blocked out of the box', () => {
    expect(base().apps).toEqual(DEFAULT_APPS);
  });
  test('adding is immediate; removing waits a day once armed, and Keep cancels it', () => {
    const added = addApp(base(), 'com.instagram.android', NOW);
    expect(added.apps).toContain('com.instagram.android');
    const removing = removeApp(added, 'com.instagram.android', true, NOW);
    expect(removing.apps).toContain('com.instagram.android');
    expect(removing.pending).toEqual([
      { at: NOW + LOOSEN_DELAY_MS, kind: 'removeApp', app: 'com.instagram.android' },
    ]);
    expect(cancelPending(removing, removing.pending[0], NOW + 1).pending).toEqual([]);
    expect(settle(removing, NOW + LOOSEN_DELAY_MS).apps).toEqual(DEFAULT_APPS);
    expect(removeApp(added, 'com.instagram.android', false, NOW).apps).not.toContain(
      'com.instagram.android',
    );
  });
  test('saved state without apps gets the default apps', () => {
    const { apps: _apps, ...old } = defaultState('UTC');
    expect(parseState(JSON.stringify(old), TZ).apps).toEqual(DEFAULT_APPS);
  });
});

describe('private sites', () => {
  test('kept only as a fingerprint, blocked like any other, deleted like any other', () => {
    const s = addSite(defaultState(TZ), 'secret.example', NOW, { private: true })!;
    const fp = hiddenSite('secret.example');
    expect(s.sites).toContain(fp);
    expect(JSON.stringify(s)).not.toContain('secret');
    expect(isPrivate(fp)).toBe(true);
    expect(blockedBy(s.sites, 'https://www.secret.example/x')).toBe(fp);
    expect(blockedBy(s.sites, 'https://m.secret.example/')).toBe(fp);
    expect(blockedBy(s.sites, 'https://notsecret.example/')).toBeNull();
    expect(privateHint(s, fp)).toBe('S');
    const removing = removeSite(s, fp, true, NOW);
    expect(removing.sites).toContain(fp);
    const gone = settle(removing, NOW + LOOSEN_DELAY_MS);
    expect(gone.sites).not.toContain(fp);
    expect(gone.hints).toEqual({});
  });

  test('an older save with plain private names turns them into fingerprints', () => {
    const old = {
      ...defaultState('UTC'),
      sites: ['youtube.com', 'secret.example'],
      private: ['secret.example'],
      pending: [{ at: NOW + 1, kind: 'remove', site: 'secret.example' }],
    };
    const s = parseState(JSON.stringify(old), TZ);
    expect(s.sites).toEqual(['youtube.com', hiddenSite('secret.example')]);
    expect(privateHint(s, hiddenSite('secret.example'))).toBe('S');
    expect(s.pending).toEqual([
      { at: NOW + 1, kind: 'remove', site: hiddenSite('secret.example') },
    ]);
    expect(JSON.stringify(s)).not.toContain('secret');
  });
});

describe('check: what the Mac asks', () => {
  const base = () => ({ ...defaultState(TZ), window: { start: '22:00', end: '00:00' } });
  test('sites by address, apps by id, nothing inside the window', () => {
    const s = addSite(base(), 'secret.example', NOW, { private: true })!;
    expect(check(s, NOW, { url: 'https://m.youtube.com/watch?v=1' })).toEqual({
      blocked: true,
      kind: 'site',
      name: 'youtube.com',
    });
    expect(check(s, NOW, { url: 'secret.example/x' })).toMatchObject({ name: 'A private site' });
    expect(check(s, NOW, { url: 'example.com' })).toEqual({ blocked: false });
    expect(
      check({ ...s, apps: ['com.valvesoftware.steam'] }, NOW, {
        app: 'com.valvesoftware.steam',
        appName: 'Steam',
      }),
    ).toEqual({ blocked: true, kind: 'app', name: 'Steam' });
    const inWindow = Date.parse('2026-12-01T17:30:00Z'); // 23:00 in Kolkata
    expect(check(s, inWindow, { url: 'youtube.com' })).toEqual({ blocked: false });
  });
  test('newest picks the later edit', () => {
    const a = { ...base(), updatedAt: 5 };
    const b = { ...base(), updatedAt: 9, sites: ['x.com'] };
    expect(newest(a, b)).toBe(b);
    expect(newest(b, a)).toBe(b);
    expect(newest(null, a)).toBe(a);
  });
});

describe('strictLock (the Mac app refusing to quit)', () => {
  const armed = (): BlockerState => ({
    ...defaultState(TZ),
    window: { start: '22:00', end: '00:00' },
    strict: true,
    armedAt: 1,
  });

  test('locked outside the window, with Strict on and the blocker armed', () => {
    expect(strictLock(armed(), NOW)).toEqual({
      locked: !isOpenAt(armed().window, NOW, TZ),
      opens: '22:00',
    });
    expect(strictLock({ ...armed(), window: null }, NOW)).toEqual({ locked: true, opens: null });
  });

  test('never locked with Strict off, before arming, or with nothing listed', () => {
    const allDay = { ...armed(), window: null };
    expect(strictLock({ ...allDay, strict: false }, NOW).locked).toBe(false);
    expect(strictLock({ ...allDay, armedAt: 0 }, NOW).locked).toBe(false);
    expect(strictLock({ ...allDay, sites: [], apps: [] }, NOW).locked).toBe(false);
  });
});

describe('passes', () => {
  const armed = (): BlockerState => ({
    ...defaultState(TZ),
    window: { start: '22:00', end: '00:00' },
    armedAt: 1,
  });
  const yt = { url: 'https://youtube.com/watch?v=1' };

  test('a quick pass opens everything for its minutes, 3 a week', () => {
    let s = armed();
    expect(check(s, NOW, yt)).toMatchObject({ blocked: true });
    s = takeQuickPass(s, 15, 'Someone else', NOW)!;
    expect(check(s, NOW + 14 * 60_000, yt)).toEqual({ blocked: false });
    expect(check(s, NOW + 15 * 60_000, yt)).toMatchObject({ blocked: true });
    expect(strictLock({ ...s, strict: true }, NOW + 60_000).locked).toBe(false);
    s = takeQuickPass(s, 5, 'x', NOW + 3_600_000)!;
    s = takeQuickPass(s, 5, 'x', NOW + 7_200_000)!;
    expect(quickPassesLeft(s, NOW + 7_200_000)).toBe(0);
    expect(takeQuickPass(s, 5, 'x', NOW + 7_200_001)).toBeNull();
    // A week later they're all back (a new week has begun).
    expect(quickPassesLeft(s, NOW + 7 * 86_400_000 + 1)).toBe(3);
    // Never longer than 30 minutes.
    const long = takeQuickPass(armed(), 600, 'x', NOW)!;
    expect(activePass(long, NOW)!.until).toBe(NOW + 30 * 60_000);
  });

  test('the pass week runs Monday 4 AM to Monday 4 AM, in the blocker time zone', () => {
    // Asia/Kolkata is UTC+5:30. Sunday 2026-12-06 23:00 IST, and 03:59 Monday (still Sunday's day).
    const sunday = Date.parse('2026-12-06T23:00:00+05:30');
    const mondayNight = Date.parse('2026-12-07T03:59:00+05:30');
    const monday = Date.parse('2026-12-07T04:00:00+05:30');
    let s = armed();
    s = takeQuickPass(s, 5, 'x', Date.parse('2026-12-01T10:00:00+05:30'))!; // Tuesday
    s = takeQuickPass(s, 5, 'x', sunday - 3_600_000)!;
    s = takeQuickPass(s, 5, 'x', sunday)!;
    expect(quickPassesLeft(s, mondayNight)).toBe(0);
    expect(nextQuickPassAt(s, mondayNight)).toBe(monday);
    expect(quickPassesLeft(s, monday)).toBe(3);
    expect(nextQuickPassAt(s, monday)).toBeNull();
  });

  test('a planned pass starts 24 hours ahead at the earliest once armed; ending one is at once', () => {
    const s = planPass(armed(), NOW + 3_600_000, NOW + 3 * 86_400_000, 'Travel', true, NOW)!;
    expect(check(s, NOW + 7_200_000, yt)).toMatchObject({ blocked: true });
    expect(check(s, NOW + LOOSEN_DELAY_MS + 1, yt)).toEqual({ blocked: false });
    expect(upcomingPasses(s, NOW)).toHaveLength(1);
    const ended = endPass(s, activePass(s, NOW + LOOSEN_DELAY_MS + 1)!, NOW + LOOSEN_DELAY_MS + 2);
    expect(check(ended, NOW + LOOSEN_DELAY_MS + 3, yt)).toMatchObject({ blocked: true });
    // Before the blocker has run, a plan can start right away; never longer than 7 days.
    expect(planPass(defaultState(TZ), NOW, NOW + 3_600_000, 'x', false, NOW)!.passes![0].at).toBe(
      NOW,
    );
    expect(planPass(armed(), NOW, NOW + 10 * 86_400_000, 'x', true, NOW)).toBeNull();
  });

  test('passes survive a save', () => {
    const s = takeQuickPass(armed(), 15, 'Work', NOW)!;
    expect(parseState(JSON.stringify(s), TZ).passes).toEqual(s.passes);
  });
});
