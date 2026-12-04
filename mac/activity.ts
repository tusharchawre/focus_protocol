// What the Mac's menu-bar app reports (app/main.swift): the app in front, the browser's address,
// away and back. Recorded as the Mac's events (device 'mac', same kinds as the phone's), and
// checked against the blocker: the answer says what to block.
//
// A site in a browser counts as its own "app", named by its host (youtube.com), so App tags can
// tag sites Junk and Today counts Mac Junk by site, not just "Brave".
//
// A private (incognito) window's sites aren't recorded: it counts as the browser itself, and a
// block there is counted without the site's name. They're still blocked.
import type { Database } from 'bun:sqlite';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

import {
  type BlockerState,
  check,
  defaultState,
  parseState,
  parseUrl,
  strictLock,
} from '../src/blocker/model';
import { dayOf } from '../src/time';
import { MAC_IDLE_APPS } from '../src/tracking/mac-day';

export type Activity =
  | {
      kind: 'app';
      app: string;
      name: string;
      url?: string;
      browser?: boolean;
      /** The tab is in a private (incognito) window. */
      private?: boolean;
      ts?: number;
    }
  | { kind: 'away' | 'back' | 'lock' | 'unlock' | 'sleep' | 'wake'; ts?: number };

type Block = { kind: 'site' | 'app'; name: string; page: string };

/**
 * What a browser is playing (a video or audio holds the Mac awake), reported every few seconds:
 * the address of each of its windows' active tabs, front window first.
 */
export type Media = {
  playing: boolean;
  app?: string;
  name?: string;
  urls?: string[];
  /** Per window, like urls: whether it's private (incognito). */
  private?: boolean[];
};

/** What a block in a private window is recorded as, instead of the site. */
export const PRIVATE_HIT = 'Private window';

/** The second track: what's playing in a browser, even behind another app (device 'mac-media'). */
const MEDIA_DEVICE = 'mac-media';

const LOOPBACK = new Set(['127.0.0.1', 'localhost']);
const MAX_HITS = 500;

export class MacActivity {
  /** What's in front: an app's bundle id, or a site's host. */
  private current: string | null = null;
  /** The site playing in a browser right now, on the media track. */
  private playing: string | null = null;
  private known = new Set<string>();

  constructor(
    private readonly db: Database,
    private readonly hitsFile: string,
    private readonly pageBase: string,
  ) {}

  private event(kind: string, app: string | null, ts: number, device = 'mac') {
    this.db
      .query('INSERT INTO device_event (device, kind, app, ts) VALUES (?, ?, ?, ?)')
      .run(device, kind, app, ts);
  }

  private stopMedia(ts: number) {
    if (this.playing) this.event('app_bg', this.playing, ts, MEDIA_DEVICE);
    this.playing = null;
  }

  /**
   * A browser playing a video or audio: its site counts as in use (watching YouTube in one
   * window while typing in another, or just watching without touching anything). Which tab is
   * playing isn't visible, so of the windows' active tabs a blocked site wins, then the first.
   * Answers whether to block it (and in which window).
   */
  media(m: Media, now = Date.now()): { block?: Block & { window: number } } {
    const sites = (m.urls ?? []).map((url) => {
      const host = parseUrl(url)?.host;
      return host && !LOOPBACK.has(host) ? { url, host } : null;
    });
    if (!m.playing || !sites.some(Boolean)) {
      this.stopMedia(now);
      return {};
    }
    const state = this.blocker();
    const verdicts = sites.map((s) =>
      s ? check(state, now, { app: m.app ?? '', appName: m.name ?? '', url: s.url }) : null,
    );
    const isPrivate = (i: number) => m.private?.[i] === true;
    let index = verdicts.findIndex((v) => v?.blocked);
    // Not blocked: the first site that isn't in a private window is what's recorded.
    if (index < 0) index = sites.findIndex((s, i) => s && !isPrivate(i));
    if (index < 0) {
      this.stopMedia(now);
      return {};
    }
    const site = sites[index]!;
    if (isPrivate(index)) this.stopMedia(now);
    else if (site.host !== this.playing) {
      this.stopMedia(now);
      this.event('app_fg', site.host, now, MEDIA_DEVICE);
      this.playing = site.host;
      this.remember(site.host, site.host);
    }
    const verdict = verdicts[index];
    if (!verdict?.blocked) return {};
    this.recordHit(isPrivate(index) ? PRIVATE_HIT : verdict.name, now);
    return {
      block: {
        kind: 'site',
        name: verdict.name,
        page: `${this.pageBase}/blocked?site=${encodeURIComponent(verdict.name)}`,
        window: index + 1,
      },
    };
  }

  /** A label for App tags and Activity, once per app or site. */
  private remember(app: string, name: string) {
    if (this.known.has(app)) return;
    this.known.add(app);
    this.db
      .query(
        `INSERT INTO app_info (package, name, icon, launchable, fetched_at) VALUES (?, ?, NULL, 1, ?)
         ON CONFLICT(package) DO UPDATE SET name = excluded.name`,
      )
      .run(app, name, Date.now());
  }

  private setting(key: string): string | null {
    const row = this.db.query('SELECT value FROM settings WHERE key = ?').get(key) as {
      value: string;
    } | null;
    return row?.value ?? null;
  }

  timeZone(): string {
    try {
      return (
        JSON.parse(this.setting('timeZone') ?? '""') ||
        Intl.DateTimeFormat().resolvedOptions().timeZone
      );
    } catch {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    }
  }

  blocker(): BlockerState {
    const tz = this.timeZone();
    const json = this.setting('blocker');
    return json ? parseState(json, tz) : defaultState(tz);
  }

  /** Strict on the Mac: whether Quit is refused right now (src/blocker/model.ts strictLock). */
  strict(now = Date.now()) {
    return strictLock(this.blocker(), now);
  }

  /**
   * Browsers whose tab the Mac isn't allowed to read or change (Automation denied in System
   * Settings): their sites can't be blocked until it is. Reported by the menu-bar app.
   */
  readonly automation = new Map<string, { name: string; allowed: boolean }>();

  hits(): { at: number; site: string }[] {
    if (!existsSync(this.hitsFile)) return [];
    return readFileSync(this.hitsFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-MAX_HITS)
      .map((line) => JSON.parse(line) as { at: number; site: string });
  }

  blocksToday(now: number): number {
    const config = { boundaryHour: this.blocker().dayStart, timeZone: this.timeZone() };
    const today = dayOf(now, config);
    return this.hits().filter((h) => dayOf(h.at, config) === today).length;
  }

  private recordHit(site: string, at: number) {
    appendFileSync(this.hitsFile, `${JSON.stringify({ at, site })}\n`);
    const all = this.hits();
    if (all.length >= MAX_HITS)
      writeFileSync(this.hitsFile, all.map((h) => JSON.stringify(h)).join('\n') + '\n');
  }

  /** Records what happened and says whether to block what's in front. */
  handle(a: Activity, now = Date.now()): { block?: Block } {
    const ts = a.ts ?? now;
    if (a.kind !== 'app') {
      if (a.kind === 'away' || a.kind === 'lock' || a.kind === 'sleep') {
        // Locked or asleep: nothing is being watched either (just idle: the Mac doesn't send
        // 'away' while something plays).
        if (a.kind !== 'away') this.stopMedia(ts);
        if (this.current) this.event('app_bg', this.current, ts);
        this.current = null;
        this.event('screen_off', null, ts);
      } else {
        this.event('screen_on', null, ts);
        if (a.kind === 'unlock') this.event('unlock', null, ts);
      }
      return {};
    }
    // The lock screen or screen saver in front: the Mac is idle, like the phone's screen off.
    if (MAC_IDLE_APPS.has(a.app)) {
      if (this.current) this.event('app_bg', this.current, ts);
      if (this.current !== null) this.event('screen_off', null, ts);
      this.current = null;
      return {};
    }
    const host = a.url ? parseUrl(a.url)?.host : undefined;
    const web = a.browser && host && !LOOPBACK.has(host) ? host : null;
    const site = a.private ? null : web;
    const thing = site ?? a.app;
    if (thing !== this.current) {
      if (this.current) this.event('app_bg', this.current, ts);
      this.event('app_fg', thing, ts);
      this.current = thing;
      this.remember(thing, site ?? a.name);
    }
    const result = check(this.blocker(), now, {
      app: a.app,
      appName: a.name,
      url: web ? a.url : undefined,
    });
    if (!result.blocked) return {};
    this.recordHit(a.private ? PRIVATE_HIT : result.name, now);
    return {
      block: {
        kind: result.kind,
        name: result.name,
        page: `${this.pageBase}/blocked?site=${encodeURIComponent(result.name)}`,
      },
    };
  }
}
