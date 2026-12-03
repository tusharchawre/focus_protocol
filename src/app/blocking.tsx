import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Image, Platform, StyleSheet, TextInput, View } from 'react-native';

import type { NativeApp } from '../../modules/usage-tracker';
import {
  addApp,
  addSites,
  activePass,
  endPass,
  isPrivate,
  planPass,
  takeQuickPass,
  upcomingPasses,
  privateHint,
  type BlockerState,
  cancelPending,
  isOpenAt,
  minutesUntil,
  removeApp,
  removeSite,
  setStrict,
  setWindow,
  settle,
  windowLabel,
  windowMinutes,
} from '@/blocker/model';
import {
  appInfos,
  type BlockerSnapshot,
  openBlockerSettings,
  allowOpeningPages,
  readBlocker,
  turnOnBlocker,
  writeBlocker,
} from '@/blocker/store';
import { AppPicker } from '@/components/blocker/app-picker';
import { DayBar } from '@/components/blocker/day-bar';
import { subscribeDbChanges } from '@/db/events';
import { PlanPassSheet, QuickPassSheet } from '@/components/blocker/pass-sheet';
import { SiteLogo } from '@/components/blocker/site-logo';
import { WindowSheet } from '@/components/blocker/window-sheet';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayOf, formatClock, formatMinutes } from '@/time';
import {
  ArrowRightIcon,
  Button,
  Card,
  Chip,
  colors,
  fonts,
  haptic,
  IconButton,
  Label,
  MinusIcon,
  PlusIcon,
  PressableScale,
  Screen,
  Text,
  Toggle,
} from '@/ui';

/** Read in handlers and effects only, never while rendering. */
const currentTime = () => Date.now();

type Status = 'blocking' | 'open' | 'off' | 'empty' | 'preview';

const STATUS: Record<Status, { label: string; color: string }> = {
  blocking: { label: 'Blocking', color: colors.good },
  open: { label: 'Open now', color: colors.offTask },
  off: { label: 'Off', color: colors.muted },
  empty: { label: 'Nothing listed', color: colors.muted },
  preview: { label: 'Preview', color: colors.muted },
};

/** "Fri 09:00". */
function shortWhen(ts: number, tz: string) {
  return `${new Date(ts).toLocaleDateString(undefined, { weekday: 'short' })} ${formatClock(ts, tz)}`;
}

/** Settings → Blocking: sites (every browser) and apps blocked outside one open window a day. */
export default function BlockingScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const [loaded, setLoaded] = useState<{ snap: BlockerSnapshot; now: number } | null>(null);
  const reload = useCallback(async () => {
    const snap = await readBlocker(db, settings.timeZone);
    setLoaded({ snap, now: currentTime() });
  }, [db, settings.timeZone]);

  // Back from Settings (VPN, Display over other apps), every 15 s (blocks today), and after a sync from the Mac.
  useEffect(() => {
    const first = setTimeout(() => void reload(), 0);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void reload();
    });
    const timer = setInterval(() => void reload(), 15_000);
    const changes = subscribeDbChanges(() => void reload());
    return () => {
      clearTimeout(first);
      sub.remove();
      clearInterval(timer);
      changes();
    };
  }, [reload]);

  if (!loaded) return <Screen underHeader>{null}</Screen>;
  return <BlockingBody snap={loaded.snap} now={loaded.now} reload={reload} />;
}

function BlockingBody({
  snap,
  now,
  reload,
}: {
  snap: BlockerSnapshot;
  now: number;
  reload: () => Promise<void>;
}) {
  const db = useSQLiteContext();
  const settings = useSettings();
  // The window sheet; `key` remounts it so each opening starts from the window in force.
  const [sheet, setSheet] = useState<{ open: boolean; key: number } | null>(null);
  const [picker, setPicker] = useState<{ open: boolean; key: number } | null>(null);
  const [infos, setInfos] = useState<Map<string, NativeApp>>(() => new Map());

  const state = settle(snap.state, now);
  // Labels and icons of the blocked apps, read again when the list changes.
  const appsKey = state.apps.join(',');
  useEffect(() => {
    let live = true;
    void appInfos(appsKey ? appsKey.split(',') : [], db).then((m) => live && setInfos(m));
    return () => {
      live = false;
    };
  }, [appsKey, db]);
  const tz = state.tz;
  const window = state.window;
  const save = (next: BlockerState) => {
    void (async () => {
      await writeBlocker(db, { ...next, dayStart: settings.dayBoundaryHour });
      await reload();
      haptic.success();
    })();
  };
  const closeSheet = () => setSheet((s) => (s ? { ...s, open: false } : s));
  // Passes: a quick one now, or one planned for travel (src/components/blocker/pass-sheet.tsx).
  const [passSheet, setPassSheet] = useState<{ open: boolean; key: number } | null>(null);
  const [planSheet, setPlanSheet] = useState<{ open: boolean; key: number } | null>(null);
  const closePass = () => setPassSheet((s) => (s ? { ...s, open: false } : s));
  const closePlan = () => setPlanSheet((s) => (s ? { ...s, open: false } : s));
  const pass = activePass(state, now);
  const planned = upcomingPasses(state, now);
  const closePicker = () => setPicker((s) => (s ? { ...s, open: false } : s));

  const open = isOpenAt(window, now, tz) || pass !== null;
  const status: Status = !snap.native
    ? snap.enabled
      ? state.sites.length === 0 && state.apps.length === 0
        ? 'empty'
        : open
          ? 'open'
          : 'blocking'
      : 'preview'
    : !snap.enabled
      ? 'off'
      : state.sites.length === 0
        ? 'empty'
        : open
          ? 'open'
          : 'blocking';
  const headline =
    status === 'off'
      ? 'Not running'
      : pass
        ? `Pass · open till ${formatClock(pass.until, tz)}`
        : !window
          ? 'Blocked all day'
          : open
            ? `Closes in ${formatMinutes(minutesUntil(window.end, now, tz))}`
            : `Opens in ${formatMinutes(minutesUntil(window.start, now, tz))}`;
  const config = dayConfig(settings);
  const today = dayOf(now, config);
  const blockedToday = snap.hits.filter((h) => dayOf(h.at, config) === today).length;
  const pendingWindow = state.pending.find((p) => p.kind === 'window');
  const pendingStrict = state.pending.find((p) => p.kind === 'strict');
  const strictWanted = state.strict && !pendingStrict;
  const when = (at: number) =>
    `${sameDate(at, now, tz) ? 'today' : 'tomorrow'} ${formatClock(at, tz)}`;

  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        Blocking
      </Text>

      <Card style={styles.status}>
        <View style={styles.statusHead}>
          <View style={[styles.dot, { backgroundColor: STATUS[status].color }]} />
          <Label style={{ color: STATUS[status].color }}>{STATUS[status].label}</Label>
        </View>
        <Text serif size={40} tabular>
          {headline}
        </Text>
        <DayBar window={window} now={now} timeZone={tz} boundaryHour={settings.dayBoundaryHour} />
        <Text size={13} color={colors.muted}>
          {snap.native || snap.enabled
            ? `${blockedToday} blocked today${snap.native ? '' : ' on this Mac'} · Strict ${strictWanted ? 'on' : 'off'}`
            : 'The blocker runs on the Android phone; here you can only try the screen.'}
        </Text>
        {pass ? (
          <Button
            label="End pass now"
            variant="secondary"
            onPress={() => save(endPass(snap.state, pass, currentTime()))}
          />
        ) : status === 'blocking' ? (
          <Button
            label="Need it? Take a pass"
            variant="secondary"
            onPress={() => setPassSheet((x) => ({ open: true, key: (x?.key ?? 0) + 1 }))}
          />
        ) : null}
        {snap.native || snap.enabled ? (
          <PressableScale
            accessibilityRole="button"
            onPress={() => setPlanSheet((x) => ({ open: true, key: (x?.key ?? 0) + 1 }))}>
            <Text size={14} color={colors.action}>
              Travelling? Plan a pass ahead
            </Text>
          </PressableScale>
        ) : null}
        {planned.map((p) => (
          <View key={p.made} style={styles.plannedRow}>
            <Text size={13} color={colors.muted} style={styles.flex}>
              {`Planned pass ${shortWhen(p.at, tz)} → ${shortWhen(p.until, tz)}`}
            </Text>
            <Chip
              label="Cancel"
              size="sm"
              onPress={() => save(endPass(snap.state, p, currentTime()))}
            />
          </View>
        ))}
        {status === 'off' ? (
          <View style={styles.setup}>
            <View style={styles.divider} />
            <Text size={14}>
              {snap.revokedAt > 0
                ? `The blocker was switched off ${when(snap.revokedAt)}. Turn it back on:`
                : 'The blocker is a VPN that stays on the phone: only the browsers and the blocked apps go through it, and only to look up names. GPay and other apps never touch it.'}
            </Text>
            <Button
              label="Turn on"
              onPress={() => {
                // The first time, Android asks to allow the VPN.
                turnOnBlocker();
                void reload();
              }}
            />
          </View>
        ) : null}
        {snap.native && status !== 'off' ? (
          <View style={styles.setup}>
            {snap.privateDnsOn ? (
              <Text size={13} color={colors.offTask}>
                Private DNS is on, which goes around the blocker. Settings › Network › Private DNS ›
                Off.
              </Text>
            ) : null}
            <PressableScale onPress={openBlockerSettings} accessibilityRole="button">
              <Text size={13} color={colors.action}>
                Keep it on after restarts: VPN settings › Focus Protocol › Always-on
              </Text>
            </PressableScale>
            {snap.canOpenPages ? null : (
              <PressableScale onPress={allowOpeningPages} accessibilityRole="button">
                <Text size={13} color={colors.offTask}>
                  To show the block page when a blocked site or app opens: allow Display over other
                  apps. It only lets the blocker open the page; it draws nothing.
                </Text>
              </PressableScale>
            )}
          </View>
        ) : null}
      </Card>

      {Platform.OS === 'web' ? <AutomationWarning /> : null}

      <Label style={styles.section}>Sites</Label>
      <SiteList
        sites={state.sites.filter((site) => !isPrivate(site))}
        snap={snap}
        state={state}
        now={now}
        save={save}
      />
      <Text size={13} color={colors.muted} style={styles.note}>
        Subdomains count too: youtube.com covers m.youtube.com. Add a path to block part of a site,
        like youtube.com/shorts. Paste several at once, separated by spaces or commas.
      </Text>

      <Label style={styles.section}>Private sites</Label>
      <SiteList
        forPrivate
        sites={state.sites.filter(isPrivate)}
        snap={snap}
        state={state}
        now={now}
        save={save}
      />
      <Text size={13} color={colors.muted} style={styles.note}>
        Blocked the same, but the name is never kept: only a one-way fingerprint is saved and
        synced, so no one can read it back, not even here. Delete one to unblock it.
      </Text>

      <Label style={styles.section}>Apps</Label>
      <Card style={styles.list}>
        {state.apps.map((app) => {
          const info = infos.get(app);
          const name = info?.label ?? app;
          const pending = state.pending.find((p) => p.kind === 'removeApp' && p.app === app);
          return (
            <View key={app} style={[styles.siteRow, styles.rowDivider]}>
              {info?.icon ? (
                <Image
                  source={{ uri: info.icon }}
                  style={[styles.appIcon, pending ? styles.faded : null]}
                />
              ) : (
                <View style={styles.monogram}>
                  <Text serif size={19} color={colors.muted}>
                    {name.charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={styles.flex}>
                <Text size={16} color={pending ? colors.muted : colors.text} numberOfLines={1}>
                  {name}
                </Text>
                {pending ? (
                  <Text size={13} color={colors.offTask}>
                    Unblocks {when(pending.at)}
                  </Text>
                ) : snap.native && !info ? (
                  <Text size={13} color={colors.muted}>
                    Not installed
                  </Text>
                ) : null}
              </View>
              {pending ? (
                <Chip
                  label="Keep"
                  variant="action"
                  onPress={() => save(cancelPending(snap.state, pending, currentTime()))}
                />
              ) : (
                <IconButton
                  variant="chip"
                  accessibilityLabel={`Unblock ${name}`}
                  onPress={() => save(removeApp(snap.state, app, snap.armed, currentTime()))}>
                  <MinusIcon color={colors.text} size={16} />
                </IconButton>
              )}
            </View>
          );
        })}
        <PressableScale
          onPress={() => setPicker({ open: true, key: (picker?.key ?? 0) + 1 })}
          accessibilityRole="button"
          accessibilityLabel="Block an app"
          style={styles.siteRow}>
          <View style={styles.monogram}>
            <PlusIcon color={colors.action} size={16} />
          </View>
          <Text size={16} color={colors.action}>
            Block an app
          </Text>
        </PressableScale>
      </Card>

      <Label style={styles.section}>Open window</Label>
      <PressableScale
        onPress={() => setSheet({ open: true, key: (sheet?.key ?? 0) + 1 })}
        accessibilityRole="button"
        accessibilityLabel={`Sites open ${windowLabel(window)}`}
        accessibilityHint="Changes when the sites open">
        <Card>
          {window ? (
            <View style={styles.times}>
              <View style={styles.timeCol}>
                <Label>Opens</Label>
                <Text serif size={44} tabular>
                  {window.start}
                </Text>
              </View>
              <ArrowRightIcon color={colors.muted} size={20} />
              <View style={[styles.timeCol, styles.end]}>
                <Label>Closes</Label>
                <Text serif size={44} tabular>
                  {window.end}
                </Text>
              </View>
            </View>
          ) : (
            <Text serif size={36}>
              Never open
            </Text>
          )}
          <Text size={13} color={colors.muted}>
            {window
              ? `${formatMinutes(windowMinutes(window))} a day · tap to change`
              : 'Blocked all day · tap to change'}
          </Text>
          {pendingWindow?.kind === 'window' ? (
            <View style={styles.pendingRow}>
              <Text size={13} color={colors.offTask} style={styles.flex}>
                {pendingWindow.window
                  ? `${windowLabel(pendingWindow.window)} from ${when(pendingWindow.at)}`
                  : `Never open from ${when(pendingWindow.at)}`}
              </Text>
              <Chip
                label="Keep current"
                variant="action"
                onPress={() => save(cancelPending(snap.state, pendingWindow, currentTime()))}
              />
            </View>
          ) : null}
        </Card>
      </PressableScale>

      <Label style={styles.section}>Strict</Label>
      <Card>
        <View style={styles.strictRow}>
          <View style={styles.flex}>
            <Text size={16}>Lock the off switches</Text>
            <Text size={13} color={colors.muted}>
              {Platform.OS === 'web'
                ? 'While sites are blocked, Focus Protocol on this Mac won’t quit and keeps starting at login. Loosening the lists or the window waits 24 hours on both.'
                : 'Loosening the lists or the window waits 24 hours. Switching the blocker’s VPN off shows here and in Review.'}
            </Text>
          </View>
          <Toggle
            value={strictWanted}
            onValueChange={(v) => save(setStrict(snap.state, v, snap.armed, currentTime()))}
            accessibilityLabel="Strict"
          />
        </View>
        {pendingStrict ? (
          <Text size={13} color={colors.offTask}>
            Stays on until {when(pendingStrict.at)}
          </Text>
        ) : null}
      </Card>

      {snap.armed ? (
        <>
          <Label style={styles.section}>How the lock works</Label>
          <Card style={styles.rules}>
            <View style={styles.ruleRow}>
              <Text size={12} color={colors.good} style={styles.ruleTag}>
                AT ONCE
              </Text>
              <Text size={14} style={styles.flex}>
                Add a site or app, shorten the window, Strict on
              </Text>
            </View>
            <View style={styles.ruleRow}>
              <Text size={12} color={colors.offTask} style={styles.ruleTag}>
                IN 24 H
              </Text>
              <Text size={14} style={styles.flex}>
                Remove a site or app, lengthen the window, Strict off
              </Text>
            </View>
            <Text size={13} color={colors.muted}>
              The window runs on network time, so moving the phone&apos;s clock doesn&apos;t open
              it. Safe mode always turns the blocker off.
            </Text>
          </Card>
        </>
      ) : (
        <Text size={13} color={colors.muted} style={styles.note}>
          {Platform.OS === 'web'
            ? 'The phone’s blocker hasn’t run yet, so changes apply at once. Once it has, loosening takes 24 hours, here and on the phone.'
            : 'Not running yet, so changes apply at once. Set the sites and the window, then turn it on; from then on, loosening takes 24 hours.'}
        </Text>
      )}

      {picker ? (
        <AppPicker
          key={picker.key}
          visible={picker.open}
          blocked={state.apps}
          onClose={closePicker}
          onClosed={() => setPicker(null)}
          onPick={(app) => {
            save(addApp(snap.state, app, currentTime()));
            closePicker();
          }}
        />
      ) : null}

      {passSheet ? (
        <QuickPassSheet
          key={passSheet.key}
          visible={passSheet.open}
          state={state}
          now={now}
          onClose={closePass}
          onClosed={() => setPassSheet(null)}
          onTake={(minutes, reason) => {
            const next = takeQuickPass(snap.state, minutes, reason, currentTime());
            if (next) save(next);
            closePass();
          }}
          onPlan={() => {
            closePass();
            setPlanSheet((x) => ({ open: true, key: (x?.key ?? 0) + 1 }));
          }}
        />
      ) : null}
      {planSheet ? (
        <PlanPassSheet
          key={planSheet.key}
          visible={planSheet.open}
          armed={snap.armed}
          tz={tz}
          onClose={closePlan}
          onClosed={() => setPlanSheet(null)}
          onPlan={(from, to, reason) => {
            const next = planPass(snap.state, from, to, reason, snap.armed, currentTime());
            if (next) save(next);
            closePlan();
          }}
        />
      ) : null}
      {sheet ? (
        <WindowSheet
          key={sheet.key}
          visible={sheet.open}
          onClose={closeSheet}
          onClosed={() => setSheet(null)}
          current={window}
          armed={snap.armed}
          now={now}
          timeZone={tz}
          boundaryHour={settings.dayBoundaryHour}
          onSave={(next) => {
            save(setWindow(snap.state, next, snap.armed, currentTime()));
            closeSheet();
          }}
        />
      ) : null}
    </Screen>
  );
}

/** Same calendar date in `tz`. */
function sameDate(a: number, b: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  return f.format(a) === f.format(b);
}

/**
 * The Mac: browsers that aren't allowed to be read (Automation denied in System Settings)
 * can't have their sites blocked. Says which, with a way to fix it.
 */
function AutomationWarning() {
  const [denied, setDenied] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const ask = async () => {
      try {
        const body = (await (await fetch('/api/blocker/automation')).json()) as {
          denied: string[];
        };
        if (live) setDenied(body.denied);
      } catch {
        // the server is restarting
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (denied.length === 0) return null;
  return (
    <Card style={styles.warning}>
      <Text size={15} color={colors.offTask}>
        {`Can’t block sites in ${denied.join(' and ')}`}
      </Text>
      <Text size={13} color={colors.muted}>
        {`Focus Protocol isn’t allowed to see ${denied.length === 1 ? 'its' : 'their'} tabs. Turn it on in System Settings › Privacy & Security › Automation › Focus Protocol.`}
      </Text>
      <Button
        label="Open Automation settings"
        variant="secondary"
        onPress={() => void fetch('/api/open-automation-settings', { method: 'POST' })}
      />
    </Card>
  );
}

/** One list of blocked sites with its own add field. Private: names masked until tapped, and
 *  typed hidden. */
function SiteList({
  sites,
  forPrivate = false,
  snap,
  state,
  now,
  save,
}: {
  sites: string[];
  forPrivate?: boolean;
  snap: BlockerSnapshot;
  state: BlockerState;
  now: number;
  save: (next: BlockerState) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tz = state.tz;
  const when = (at: number) =>
    `${sameDate(at, now, tz) ? 'today' : 'tomorrow'} ${formatClock(at, tz)}`;
  const onAdd = () => {
    const { state: next, bad } = addSites(snap.state, draft, currentTime(), {
      private: forPrivate,
    });
    if (!next) {
      setError(draft.trim() ? 'Not a site. Type it like youtube.com' : 'Type a site first');
      return;
    }
    setDraft(forPrivate ? '' : bad.join(' '));
    setError(
      bad.length ? `Not sites, left out: ${forPrivate ? bad.length : bad.join(', ')}` : null,
    );
    save(next);
  };
  return (
    <Card style={styles.list}>
      {sites.map((site) => {
        const pending = state.pending.find((p) => p.kind === 'remove' && p.site === site);
        // A private site is only its fingerprint: no name to show, ever. It can be deleted.
        const hidden = isPrivate(site);
        return (
          <View key={site} style={[styles.siteRow, styles.rowDivider]}>
            <SiteLogo
              site={site}
              letter={hidden ? privateHint(state, site) : undefined}
              muted={!!pending || hidden}
            />
            <View style={styles.flex}>
              <Text
                size={16}
                color={pending || hidden ? colors.muted : colors.text}
                numberOfLines={1}>
                {hidden ? 'Private site' : site}
              </Text>
              {pending ? (
                <Text size={13} color={colors.offTask}>
                  Unblocks {when(pending.at)}
                </Text>
              ) : null}
            </View>
            {pending ? (
              <Chip
                label="Keep"
                variant="action"
                onPress={() => save(cancelPending(snap.state, pending, currentTime()))}
              />
            ) : (
              <IconButton
                variant="chip"
                accessibilityLabel={hidden ? 'Delete this private site' : `Remove ${site}`}
                onPress={() => save(removeSite(snap.state, site, snap.armed, currentTime()))}>
                <MinusIcon color={colors.text} size={16} />
              </IconButton>
            )}
          </View>
        );
      })}
      <View style={styles.addRow}>
        <TextInput
          value={draft}
          onChangeText={(t) => {
            setDraft(t);
            setError(null);
          }}
          onSubmitEditing={onAdd}
          placeholder={
            forPrivate ? 'Add a private site, hidden as you type' : 'Add a site, like instagram.com'
          }
          placeholderTextColor={colors.muted}
          selectionColor={colors.action}
          keyboardAppearance="dark"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={forPrivate}
          returnKeyType="done"
          accessibilityLabel={forPrivate ? 'Add a private site' : 'Add a site'}
          style={styles.input}
        />
        <IconButton
          variant={draft.trim() ? 'primary' : 'chip'}
          accessibilityLabel={forPrivate ? 'Add private site' : 'Add site'}
          onPress={onAdd}>
          <PlusIcon color={draft.trim() ? colors.onLight : colors.muted} size={18} />
        </IconButton>
      </View>
      {error ? (
        <Text size={13} color={colors.offTask} style={styles.error}>
          {error}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  plannedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  warning: {
    gap: 10,
    borderColor: colors.offTask,
  },
  title: {
    paddingHorizontal: 4,
  },
  section: {
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  note: {
    paddingHorizontal: 4,
  },
  flex: {
    flex: 1,
  },
  status: {
    gap: 12,
  },
  statusHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  setup: {
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: colors.divider,
  },
  buttons: {
    flexDirection: 'row',
    gap: 10,
  },
  list: {
    paddingVertical: 4,
    gap: 0,
  },
  siteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  appIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
  },
  faded: {
    opacity: 0.4,
  },
  monogram: {
    width: 36,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 12,
    backgroundColor: colors.chip,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 15,
  },
  error: {
    paddingBottom: 10,
  },
  times: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  timeCol: {
    gap: 2,
  },
  end: {
    alignItems: 'flex-end',
  },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  strictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rules: {
    gap: 12,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
  },
  ruleTag: {
    width: 64,
    letterSpacing: 1.2,
  },
});
