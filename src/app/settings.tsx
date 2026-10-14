import * as DocumentPicker from 'expo-document-picker';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { exportBackup, InvalidBackupError, listDailyBackups, restoreFromFile } from '@/db/backup';
import { useDbQuery } from '@/db/use-db-query';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { formatDayLabel } from '@/time';
import { Card, ChevronRightIcon, colors, Label, Screen, Text, PressableScale, haptic } from '@/ui';

/** Settings (opened from the Lv chip on Today). For now: backup and restore. */
export default function SettingsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const settings = useSettings();
  const backups = useDbQuery(`backups:${today}`, async () => listDailyBackups());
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

      <Label style={styles.section}>Backup</Label>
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
    </Screen>
  );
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
});
