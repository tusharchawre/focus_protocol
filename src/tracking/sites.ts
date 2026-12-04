// What a site is: Junk, Growth or Neutral. Used for the Mac (each site in a browser is its own
// "app", named by its host) and for the phone's browsers (the sites they looked up through the
// blocker's VPN, by registrable domain).
import { parseUrl, siteMatches } from '@/blocker/model';

import type { AppClass } from './types';

/**
 * Domains a site loads from that aren't its own name: YouTube's video and images come from
 * googlevideo.com and ytimg.com. Only domains that serve that one site (not shared CDNs).
 */
const SITE_ALIASES: Record<string, string> = {
  'googlevideo.com': 'youtube.com',
  'ytimg.com': 'youtube.com',
  'youtu.be': 'youtube.com',
  'youtube-nocookie.com': 'youtube.com',
  'redd.it': 'reddit.com',
  'redditmedia.com': 'reddit.com',
  'redditstatic.com': 'reddit.com',
  'cdninstagram.com': 'instagram.com',
  'twimg.com': 'x.com',
  'twitter.com': 'x.com',
  'nflxvideo.net': 'netflix.com',
  'nflximg.net': 'netflix.com',
  'nflxso.net': 'netflix.com',
  'tiktokcdn.com': 'tiktok.com',
  'tiktokv.com': 'tiktok.com',
  'ttvnw.net': 'twitch.tv',
  'jtvnw.net': 'twitch.tv',
};

/** The site a looked-up domain belongs to ('googlevideo.com' → 'youtube.com'). */
export function siteOf(domain: string): string {
  return SITE_ALIASES[domain] ?? domain;
}

/**
 * A Mac app or site's class: its own App tag (a site also by its parent domains, so a tag on
 * youtube.com covers www.youtube.com); else a site on the blocking list counts as Junk; else
 * Neutral. A private site ('#…', its fingerprint) is Junk when it's on the list.
 */
export function macClass(
  app: string,
  rules: Map<string, AppClass>,
  blocked: readonly string[],
): AppClass {
  if (app.startsWith('#')) return blocked.includes(app) ? 'junk' : 'neutral';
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

/** A domain a phone browser looked up, by the site it belongs to. */
export function siteClass(
  domain: string,
  rules: Map<string, AppClass>,
  blocked: readonly string[],
): AppClass {
  return macClass(siteOf(domain), rules, blocked);
}
