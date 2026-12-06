// Typed wrapper for the Android usage tracker. Null wherever the native module isn't built in
// (Expo Go, iOS, web), so callers fall back to the mock or "Not tracked" instead of crashing.
import { requireOptionalNativeModule } from 'expo';

type NativeEventKind =
  'app_fg' | 'app_bg' | 'screen_on' | 'screen_off' | 'unlock' | 'shutdown' | 'startup';

type NativeEvent = { kind: NativeEventKind; ts: number; package: string | null };

export type NativeApp = {
  packageName: string;
  label: string;
  /** data:image/png;base64,… (96 px), or null if the icon couldn't be drawn. */
  icon: string | null;
};

type UsageTrackerModule = {
  hasUsageAccess(): boolean;
  /** Opens Settings → Usage access (this app's switch where the phone supports it). */
  openUsageAccessSettings(): void;
  /** Events with fromMs <= ts < toMs, read a day at a time off the main thread. */
  queryEvents(fromMs: number, toMs: number): Promise<NativeEvent[]>;
  /** Launchable apps only; others are left out. */
  getApps(packages: string[]): Promise<NativeApp[]>;
  /** Sampled now. Neither needs a runtime permission. */
  getUtilityState(): { hotspot: boolean; call: boolean };
  /**
   * The blocker (BlockerVpn, a local VPN): the saved state (JSON, null until first saved), when
   * it first ran (0: never), its last sign of life, whether it runs, and recent blocks as a JSON
   * array of [timestamp, site].
   */
  getBlocker(): {
    state: string | null;
    armedAt: number;
    aliveAt: number;
    /** The VPN is allowed and running. */
    enabled: boolean;
    /** Always true: the app can start it (Android asks the first time). */
    canSwitch: boolean;
    /** Android's VPN prompt was accepted. */
    allowed: boolean;
    /** When it was last switched off in Settings or by another VPN (0: never). */
    revokedAt: number;
    /** Settings.Global private_dns_mode: 'hostname' (a provider) can go around the blocker. */
    privateDns: string;
    hits: string;
    /** "Display over other apps" is allowed, so the blocker can open the block page. */
    canOpenPages: boolean;
  };
  setBlockerState(json: string): void;
  /** The paired Mac (its pair code, JSON) or null: the blocker asks it for newer blocker states. */
  setMacPairing?(json: string | null): void;
  /** PageOS's changes since `since` (its clock) as JSON `{now, hashes, payload}`; null without PageOS. */
  pageosChanges?(since: number): Promise<string | null>;
  /** Rows for PageOS to take in (JSON payload); its answer `{missing}`, or null without PageOS. */
  pageosApply?(json: string): Promise<string | null>;
  /** PageOS's copy of a book, uploaded to the Mac (first base URL that answers). */
  pageosSendFile?(hash: string, bases: string[], token: string): Promise<boolean>;
  /** A book from the Mac, handed to PageOS for its next apply. */
  pageosFetchFile?(hash: string, bases: string[], token: string): Promise<boolean>;
  /** Apps with a launcher icon (not this one), by label: for the blocked-apps picker. */
  listApps(): Promise<{ packageName: string; label: string }[]>;
  /** Starts the blocker's VPN; false while Android's prompt to allow it is showing. */
  turnOnBlocker(): boolean;
  /** Android's VPN settings, for Always-on. */
  openBlockerSettings(): void;
  /** Sites the browsers looked up through the blocker's VPN, by domain (or a fingerprint). */
  getSiteLookups(
    fromMs: number,
    toMs: number,
  ): Promise<{ ts: number; package: string; site: string }[]>;
  /** Settings for "Display over other apps", which lets the blocker open the block page. */
  allowOpeningPages(): void;
};

export const UsageTracker = requireOptionalNativeModule<UsageTrackerModule>('UsageTracker');
