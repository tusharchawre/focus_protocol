import * as DocumentPicker from 'expo-document-picker';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, View } from 'react-native';

import { exportBackup, InvalidBackupError, listDailyBackups, restoreFromFile } from '@/db/backup';
import { useDbQuery } from '@/db/use-db-query';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { useToday } from '@/hooks/use-today';
import { push } from '@/navigation';
import type { Settings } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { useMockModeValue } from '@/tracking/mock-mode';
import { REASONS, REPLACEMENT_TITLE } from '@/tracking/phone-on';
import { useTracking } from '@/tracking/provider';
import { formatDayLabel, formatMinutes, formatTimeOfDay } from '@/time';
import { Card, ChevronRightIcon, colors, Label, Screen, Text, PressableScale, haptic } from '@/ui';

/** Settings (gear on Today): app tags, backup and restore, and every tunable (read-only for now). */
export default function SettingsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const settings = useSettings();
  const mockMode = useMockModeValue();
  const { refresh: refreshTracking } = useTracking();
  const backups = useDbQuery(`backups:${today}`, async () => listDailyBackups(), ['all']);
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null);

  // A ref-backed guard: a quick double tap mustn't export twice or open two pickers.
  const { run } = useSingleFlight();

  const onExport = () =>
    run(async () => {
      setBusy('export');
      try {
        await exportBackup(db, today);
      } catch (error) {
        Alert.alert('Export failed', String(error));
      } finally {
        setBusy(null);
      }
    });

  const onRestore = () =>
    run(async () => {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const file = result.assets[0];
      Alert.alert(
        'Replace all data?',
        `Everything in the app will be replaced with “${file.name}”. Your current data is saved first as a safety copy.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Replace',
            style: 'destructive',
            onPress: () =>
              run(async () => {
                setBusy('restore');
                try {
                  await restoreFromFile(db, file.uri);
                  // The restored data has no phone events yet: pull the last week now.
                  refreshTracking();
                  haptic.success();
                  Alert.alert('Restored', 'Your data now comes from the backup.');
                } catch (error) {
                  Alert.alert(
                    'Restore failed',
                    error instanceof InvalidBackupError
                      ? error.message
                      : `Nothing was changed. (${String(error)})`,
                  );
                } finally {
                  setBusy(null);
                }
              }),
          },
        ],
      );
    });

  const latest = backups?.[0];

  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        Settings
      </Text>

      <Label style={styles.section}>Tracking</Label>
      <Card style={styles.card}>
        <Row
          title="App tags"
          detail="Growth, Neutral or Junk for each app"
          busy={false}
          onPress={() => push('/app-tags')}
        />
        {Platform.OS === 'android' ? (
          <>
            <View style={styles.divider} />
            <Row
              title="App settings"
              detail="Battery and permissions for Focus Protocol"
              busy={false}
              onPress={() => Linking.openSettings()}
            />
          </>
        ) : null}
      </Card>
      {Platform.OS === 'android' ? (
        <Text size={13} color={colors.muted} style={styles.note}>
          If data looks missing: some phones (Xiaomi, Oppo, Vivo, Samsung and others) pause apps in
          the background or switch off usage access. Open App settings, set battery to Unrestricted
          (or turn off battery optimisation), and check Usage access is still on.
        </Text>
      ) : null}

      <Label style={styles.section}>Recovery</Label>
      <Card style={styles.card}>
        <Row
          title="Recovery script"
          detail={settings.recoveryScript ? settings.recoveryScript : 'Not written yet'}
          busy={false}
          onPress={() => push('/recovery-script')}
        />
      </Card>

      <Label style={styles.section}>Backup</Label>
      {mockMode ? (
        <Text size={13} color={colors.muted} style={styles.note}>
          Mock tracking is on, so the app is using a scratch copy. Turn it off to back up or restore
          your real data.
        </Text>
      ) : (
        <>
          <Card style={styles.card}>
            <Row
              title="Export backup"
              detail="Save or send the database file"
              busy={busy === 'export'}
              onPress={onExport}
            />
            <View style={styles.divider} />
            <Row
              title="Restore from backup"
              detail="Pick a backup file; replaces all data"
              busy={busy === 'restore'}
              onPress={onRestore}
            />
          </Card>
          <Text size={13} color={colors.muted} style={styles.note}>
            {latest
              ? `Automatic daily backup on this phone · last ${formatDayLabel(latest.day)} · keeps ${settings.dailyBackupsToKeep}`
              : `Automatic daily backup on this phone · keeps ${settings.dailyBackupsToKeep}`}
          </Text>
        </>
      )}

      {__DEV__ ? (
        <>
          <Label style={styles.section}>Developer</Label>
          <Card style={styles.card}>
            <Row
              title="UI kit & mock tracking"
              detail={
                mockMode ? `Mock day on: ${mockMode.scenario}` : 'Mock tracking off · real data'
              }
              busy={false}
              onPress={() => push('/ui-kit')}
            />
          </Card>
        </>
      ) : null}

      <Label style={styles.section}>Tunables</Label>
      <Card style={styles.card}>
        {tunables(settings).map(([label, value], i) => (
          <View key={label} style={[styles.tunable, i > 0 && styles.tunableDivider]}>
            <Text size={14} color={colors.muted} style={styles.flex}>
              {label}
            </Text>
            <Text size={14} tabular style={styles.tunableValue}>
              {value}
            </Text>
          </View>
        ))}
      </Card>
      <Text size={13} color={colors.muted} style={styles.note}>
        Editing comes later; these are the values the app uses today.
      </Text>
    </Screen>
  );
}

const range = (r: { start: string; end: string }) =>
  `${formatTimeOfDay(r.start)}–${formatTimeOfDay(r.end)}`;

/** Every user-tunable value, as label and current value. */
function tunables(s: Settings): [string, string][] {
  return [
    ['Name', s.name || '—'],
    ['Anchor', s.anchor || '—'],
    ['Day starts at', formatTimeOfDay(`${String(s.dayBoundaryHour).padStart(2, '0')}:00`)],
    ['Timezone', s.timeZone],
    ['Wake target', formatTimeOfDay(s.wakeTarget)],
    ['Wake-up routine open for', `${s.wakeRoutineOpenHours}h`],
    ['Night routine opens before bedtime', formatMinutes(s.nightRoutineLeadMinutes)],
    ['Phone off by', formatTimeOfDay(s.bedtimeProtocol)],
    ['Free block', range(s.freeBlock)],
    ['PriceLabs block', range(s.priceLabsBlock)],
    ['Vessify cap', range(s.vessifyCap)],
    ['Idle in a work block = Unconfirmed from', formatMinutes(s.unconfirmedMinMin)],
    ['Suggest a rest day from', formatTimeOfDay(s.suggestRestAfter)],
    ['…when idle at least', formatMinutes(s.suggestRestIdleMin)],
    ['Focus block from', formatMinutes(s.focusBlockMinMinutes)],
    ['Focus block on task', `${s.focusBlockOnTaskPct}%`],
    ['Chill credit per focus hour', `${s.chillCreditPerFocusHour}m`],
    ['Focus before First Junk', formatMinutes(s.focusMinutesBeforeChill)],
    ['No focus logged: earned after waking +', formatMinutes(s.earnedAfterWakeMin)],
    ['Night = idle for at least', formatMinutes(s.overnightMinMinutes)],
    ['Night has to overlap', range(s.sleepWindow)],
    ['Glances ignored under', formatMinutes(s.glanceMaxMinutes)],
    ['Phone-on check', s.phoneOnCheckEnabled ? 'on' : 'off'],
    ['First-Junk check every', `${s.firstJunkPollSec}s · screen on only`],
    ['Browser counts as Junk after', formatMinutes(s.junkGraceMin)],
    [
      'Replacements',
      REASONS.map(
        ({ reason, label }) => `${label} → ${REPLACEMENT_TITLE[s.phoneOnReplacements[reason]]}`,
      ).join(' · '),
    ],
    ['Week starts on', ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.weekStartsOn]],
    ['Daily backups kept', String(s.dailyBackupsToKeep)],
  ];
}

function Row({
  title,
  detail,
  busy,
  onPress,
}: {
  title: string;
  detail: string;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ busy }}
      style={[styles.row]}>
      <View style={styles.rowText}>
        <Text size={16}>{title}</Text>
        <Text size={13} color={colors.muted}>
          {detail}
        </Text>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.muted} />
      ) : (
        <ChevronRightIcon color={colors.muted} />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  title: {
    paddingHorizontal: 4,
  },
  section: {
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  card: {
    paddingVertical: 4,
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  divider: {
    height: 1,
    backgroundColor: colors.divider,
  },
  note: {
    paddingHorizontal: 4,
  },
  tunable: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  tunableValue: {
    flexShrink: 1,
    maxWidth: '62%',
    textAlign: 'right',
    paddingVertical: 10,
  },
  tunableDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  flex: {
    flex: 1,
  },
});
