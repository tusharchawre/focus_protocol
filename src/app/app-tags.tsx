import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';

import { notifyDbChanged } from '@/db/events';
import { getAppInfos, getAppRules, loadEvents, setAppRule } from '@/db/repos/tracking';
import { useDbQuery } from '@/db/use-db-query';
import { useToday } from '@/hooks/use-today';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { classOf } from '@/tracking/apps';
import { appMinutes, dayWindow } from '@/tracking/derive';
import { useTracking } from '@/tracking/provider';
import type { AppClass } from '@/tracking/types';
import { formatMinutes, weekStart } from '@/time';
import { colors, fonts, radius, Screen, SearchIcon, SegmentedControl, Text } from '@/ui';

const CLASSES: { value: AppClass; label: string }[] = [
  { value: 'growth', label: 'Growth' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'junk', label: 'Junk' },
];

type AppRow = { app: string; name: string; icon: string | null; minutes: number; tag: AppClass };

/** Settings → App tags: every app seen this week, most used first, each Growth/Neutral/Junk. */
export default function AppTagsScreen() {
  const settings = useSettings();
  const today = useToday();
  const { source } = useTracking();
  const [query, setQuery] = useState('');

  // Use and tags reload when tracking or a tag changes; names and icons (big) load once per
  // set of apps, so changing a tag doesn't read every icon again.
  const usage = useDbQuery(
    `app-tags:${source.device}:${today}`,
    async (db) => {
      const config = dayConfig(settings);
      const now = Date.now();
      const from = dayWindow(weekStart(today, settings.weekStartsOn), config).start;
      const [events, rules] = await Promise.all([
        loadEvents(db, source.device, from, now),
        getAppRules(db),
      ]);
      const used = appMinutes(events, from, now, now);
      // Tagged apps not used this week still show, at the bottom.
      const apps = [
        ...used.map((u) => u.app),
        ...[...rules.keys()].filter((a) => !used.some((u) => u.app === a)),
      ];
      return apps.map((app) => ({
        app,
        minutes: used.find((u) => u.app === app)?.minutes ?? 0,
        tag: classOf(app, rules),
      }));
    },
    ['tracking'],
  );
  const appsKey = (usage ?? []).map((u) => u.app).join(',');
  // Labels and icons come from the cache; apps with no launcher entry (system parts) are left out.
  const info = useDbQuery(
    `app-info:${source.device}:${appsKey}`,
    (db) => getAppInfos(db, source, appsKey ? appsKey.split(',') : []),
    ['all'],
  );
  const rows =
    usage && info
      ? usage
          .filter((u) => info.has(u.app))
          .map((u): AppRow => ({
            ...u,
            name: info.get(u.app)!.name,
            icon: info.get(u.app)!.icon,
          }))
      : undefined;

  const needle = query.trim().toLowerCase();
  const shown = (rows ?? []).filter(
    (r) => !needle || r.name.toLowerCase().includes(needle) || r.app.includes(needle),
  );

  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        App tags
      </Text>
      <Text size={13} color={colors.muted} style={styles.hint}>
        Junk time spends chill credit and can set First chill. Changes apply to Today right away.
      </Text>

      <View style={styles.search}>
        <SearchIcon color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search apps"
          placeholderTextColor={colors.muted}
          keyboardAppearance="dark"
          selectionColor={colors.action}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          accessibilityLabel="Search apps"
          style={styles.searchInput}
        />
      </View>

      {rows !== undefined && shown.length === 0 ? (
        <Text size={14} color={colors.muted} style={styles.hint}>
          {rows.length === 0 ? 'No app use tracked yet this week.' : 'No apps match.'}
        </Text>
      ) : null}

      {shown.length > 0 ? (
        <View style={styles.list}>
          {shown.map((row, i) => (
            <AppTagRow key={row.app} row={row} last={i === shown.length - 1} />
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

/** Screens reload this long after the last re-tag. */
const REFRESH_MS = 700;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    notifyDbChanged('tracking');
    notifyDbChanged('history');
  }, REFRESH_MS);
}

function AppTagRow({ row, last }: { row: AppRow; last: boolean }) {
  const db = useSQLiteContext();
  // The new tag shows at once; the saved one takes over when it arrives.
  const [tag, setTag] = useState(row.tag);
  const [savedTag, setSavedTag] = useState(row.tag);
  if (row.tag !== savedTag) {
    setSavedTag(row.tag);
    setTag(row.tag);
  }
  return (
    <View style={[styles.row, !last && styles.divider]}>
      <View style={styles.rowTop}>
        {row.icon ? (
          <Image
            source={{ uri: row.icon }}
            style={styles.avatar}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View style={styles.avatar}>
            <Text size={15} weight={600} color={colors.muted}>
              {row.name.charAt(0).toUpperCase()}
            </Text>
          </View>
        )}
        <View style={styles.rowText}>
          <Text size={15} numberOfLines={1}>
            {row.name}
          </Text>
          <Text size={12} color={colors.muted} tabular>
            {row.minutes > 0 ? `${formatMinutes(row.minutes)} this week` : 'not used this week'}
          </Text>
        </View>
      </View>
      <SegmentedControl
        size="sm"
        options={CLASSES}
        value={tag}
        onChange={(next) => {
          setTag(next);
          setAppRule(db, row.app, next, { notify: false }).then(refreshSoon);
        }}
        accessibilityLabel={`${row.name} tag`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  title: {
    paddingHorizontal: 4,
  },
  hint: {
    paddingHorizontal: 4,
    marginTop: -6,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: 44,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: radius.pill,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 15,
  },
  list: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
    paddingHorizontal: 16,
  },
  row: {
    gap: 10,
    paddingVertical: 14,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
});
