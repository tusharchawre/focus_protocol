// The Mac's own day on Today, on both devices (the Mac's events reach the phone by sync): screen
// time, Junk time, the first Junk and the top apps and sites today.
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { parseState } from '@/blocker/model';
import { subscribeDbChanges } from '@/db/events';
import { getAppRules, loadEvents } from '@/db/repos/tracking';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { formatClock, formatMinutes, type Day } from '@/time';
import { dayWindow } from '@/tracking/derive';
import { type MacDay, macDay } from '@/tracking/mac-day';
import { Card, colors, Label, Text } from '@/ui';

const REFRESH_MS = 60_000;

/** Read in effects only, never while rendering. */
const currentTime = () => Date.now();

export function ThisMacCard({ day }: { day: Day }) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const [data, setData] = useState<{ day: MacDay; names: Map<string, string> } | null>(null);
  const config = dayConfig(settings);
  const { boundaryHour, timeZone } = config;
  const graceMs = settings.junkGraceMin * 60_000;

  const load = useCallback(async () => {
    const window = dayWindow(day, { boundaryHour, timeZone });
    const now = currentTime();
    // The app in front, and what a browser is playing behind it (mac/activity.ts).
    const [front, media, rules, blockerRow] = await Promise.all([
      loadEvents(db, 'mac', window.start, window.end),
      loadEvents(db, 'mac-media', window.start, window.end),
      getAppRules(db),
      db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = 'blocker'"),
    ]);
    const blocker = parseState(blockerRow?.value ?? null, timeZone);
    const summary = macDay(
      [front, media],
      rules,
      blocker.sites,
      window.start,
      window.end,
      now,
      graceMs,
    );
    const apps = summary.top.map((t) => t.app);
    if (summary.firstJunk) apps.push(summary.firstJunk.app);
    const names = new Map<string, string>();
    if (apps.length) {
      const rows = await db.getAllAsync<{ package: string; name: string }>(
        `SELECT package, name FROM app_info WHERE package IN (${apps.map(() => '?').join(', ')})`,
        ...apps,
      );
      for (const r of rows) names.set(r.package, r.name);
    }
    setData({ day: summary, names });
  }, [db, day, boundaryHour, timeZone, graceMs]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), REFRESH_MS);
    const changes = subscribeDbChanges(() => void load());
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      changes();
    };
  }, [load]);

  if (!data) return null;
  const { day: mac, names } = data;
  const name = (app: string) => names.get(app) ?? app;

  return (
    <Card style={styles.card}>
      <Label>{Platform.OS === 'web' ? 'This Mac' : 'Mac'}</Label>
      {mac.screenMinutes === 0 ? (
        <Text size={14} color={colors.muted}>
          {Platform.OS === 'web'
            ? 'Nothing on this Mac yet today.'
            : 'Nothing on the Mac yet today.'}
        </Text>
      ) : (
        <>
          <View style={styles.head}>
            <View style={styles.flex}>
              <Text size={12} color={colors.muted} style={styles.caps}>
                FIRST JUNK
              </Text>
              {mac.firstJunk ? (
                <View style={styles.junkRow}>
                  <Text serif size={34} tabular>
                    {formatClock(mac.firstJunk.at, timeZone)}
                  </Text>
                  <Text size={14} color={colors.muted} numberOfLines={1} style={styles.flex}>
                    {name(mac.firstJunk.app)}
                  </Text>
                </View>
              ) : (
                <Text serif size={28} color={colors.good}>
                  None yet
                </Text>
              )}
            </View>
          </View>
          <View style={styles.stats}>
            <Stat label="SCREEN" value={formatMinutes(mac.screenMinutes)} />
            <Stat
              label="JUNK"
              value={formatMinutes(mac.junkMinutes)}
              color={mac.junkMinutes > 0 ? colors.offTask : undefined}
            />
          </View>
          <View style={styles.top}>
            {mac.top.map((t) => (
              <View key={t.app} style={styles.topRow}>
                <View
                  style={[styles.dot, { backgroundColor: t.junk ? colors.offTask : colors.muted }]}
                />
                <Text size={14} numberOfLines={1} style={styles.flex}>
                  {name(t.app)}
                </Text>
                <Text size={14} color={colors.muted} tabular>
                  {formatMinutes(t.minutes)}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
    </Card>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.flex}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {label}
      </Text>
      <Text serif size={24} color={color} tabular>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // On the page like Today's other sections (the redesign).
  card: {
    gap: 14,
    paddingHorizontal: 4,
    paddingTop: 4,
    paddingBottom: 18,
    borderWidth: 0,
    borderBottomWidth: 1,
    borderRadius: 0,
    borderColor: colors.divider,
    backgroundColor: 'transparent',
  },
  head: { flexDirection: 'row' },
  junkRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  stats: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  top: { gap: 2 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  caps: { letterSpacing: 1.2 },
  flex: { flex: 1, minWidth: 0 },
});
