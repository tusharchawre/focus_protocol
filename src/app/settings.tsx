import * as DocumentPicker from 'expo-document-picker';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { exportBackup, InvalidBackupError, listDailyBackups, restoreFromFile } from '@/db/backup';
import { useDbQuery } from '@/db/use-db-query';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { useToday } from '@/hooks/use-today';
import { push } from '@/navigation';
import { type Field, FIELD_GROUPS, formatField } from '@/settings/fields';
import { setSetting } from '@/db/repos/settings';
import { SettingEditor } from '@/components/setting-editor';
import { useSettings } from '@/settings/provider';
import { useMockModeValue } from '@/tracking/mock-mode';
import { useTracking } from '@/tracking/provider';
import { formatDayLabel } from '@/time';
import {
  Card,
  ChevronRightIcon,
  colors,
  haptic,
  Label,
  PressableScale,
  radius,
  Screen,
  showDialog,
  Text,
} from '@/ui';

/** Settings (gear on Today): blocking, app tags, backup and restore, and every setting. */
export default function SettingsScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const settings = useSettings();
  const mockMode = useMockModeValue();
  const { refresh: refreshTracking } = useTracking();
  const backups = useDbQuery(`backups:${today}`, async () => listDailyBackups(), ['all']);
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null);
  // The setting being edited; `key` remounts the sheet so each opening starts from the value.
  const [editing, setEditing] = useState<{ field: Field; open: boolean; key: number } | null>(null);

  // A ref-backed guard: a quick double tap mustn't export twice or open two pickers.
  const { run } = useSingleFlight();

  const onExport = () =>
    run(async () => {
      setBusy('export');
      try {
        await exportBackup(db, today);
      } catch (error) {
        showDialog('Export failed', String(error));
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
      showDialog(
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
                  showDialog('Restored', 'Your data now comes from the backup.');
                } catch (error) {
                  showDialog(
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

      <Label style={styles.section}>Blocking</Label>
      <Card style={styles.card}>
        <Row
          title="Blocking"
          icon="blocking"
          detail="Sites and apps blocked outside your window"
          busy={false}
          onPress={() => push('/blocking')}
        />
        <View style={styles.divider} />
        <Row
          title="Mac"
          icon="mac"
          detail={
            Platform.OS === 'web'
              ? 'Pair your phone with this Mac'
              : 'Sync with Focus Protocol on your Mac'
          }
          busy={false}
          onPress={() => push('/mac')}
        />
      </Card>

      <Label style={styles.section}>Tracking</Label>
      <Card style={styles.card}>
        <Row
          title="App tags"
          icon="tags"
          detail="Growth, Neutral or Junk for each app"
          busy={false}
          onPress={() => push('/app-tags')}
        />
        {Platform.OS === 'android' ? (
          <>
            <View style={styles.divider} />
            <Row
              title="App settings"
              icon="phone"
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

      {Platform.OS === 'web' ? (
        <>
          <Label style={styles.section}>Backup</Label>
          <Text size={13} color={colors.muted} style={styles.note}>
            On the Mac, the data is one file: ~/Library/Application Support/Focus Protocol. Time
            Machine backs it up with the rest of the Mac.
          </Text>
        </>
      ) : (
        <>
          <Label style={styles.section}>Backup</Label>
          {mockMode ? (
            <Text size={13} color={colors.muted} style={styles.note}>
              Mock tracking is on, so the app is using a scratch copy. Turn it off to back up or
              restore your real data.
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

      {FIELD_GROUPS.map((group) => (
        <View key={group.title} style={styles.group}>
          <Label style={styles.section}>{group.title}</Label>
          <Card style={styles.card}>
            {group.fields.map((field, i) => (
              <PressableScale
                key={field.key}
                onPress={() => setEditing({ field, open: true, key: (editing?.key ?? 0) + 1 })}
                accessibilityRole="button"
                accessibilityLabel={`${field.label}, ${formatField(field, settings)}`}
                accessibilityHint="Edits this setting"
                style={[styles.tunable, i > 0 && styles.tunableDivider]}>
                <Text size={14} color={colors.muted} style={styles.flex}>
                  {field.label}
                </Text>
                <Text size={14} tabular numberOfLines={1} style={styles.tunableValue}>
                  {formatField(field, settings)}
                </Text>
                <ChevronRightIcon color={colors.muted} size={14} />
              </PressableScale>
            ))}
          </Card>
        </View>
      ))}
      {editing ? (
        <SettingEditor
          key={editing.key}
          field={editing.field}
          settings={settings}
          visible={editing.open}
          onClose={() => setEditing((e) => (e ? { ...e, open: false } : e))}
          onClosed={() => setEditing(null)}
          onSave={(value) => {
            void setSetting(db, editing.field.key, value as never);
            haptic.success();
            setEditing((e) => (e ? { ...e, open: false } : e));
          }}
        />
      ) : null}
    </Screen>
  );
}

function Row({
  title,
  detail,
  busy,
  onPress,
  icon,
}: {
  title: string;
  detail: string;
  busy: boolean;
  onPress: () => void;
  /** A small glyph tile at the start (the main rows). */
  icon?: keyof typeof GLYPHS;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ busy }}
      style={[styles.row]}>
      {icon ? (
        <View style={styles.tile}>
          <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
            <Path
              d={GLYPHS[icon].d}
              stroke={GLYPHS[icon].color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      ) : null}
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

const GLYPHS = {
  blocking: { d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.5 6.5l11 11', color: colors.offTask },
  mac: { d: 'M3 5h18v12H3zM8 21h8M12 17v4', color: colors.action },
  tags: { d: 'M4 7h10M4 12h16M4 17h7', color: colors.good },
  phone: { d: 'M8 3h8v18H8zM11 18h2', color: colors.muted },
} as const;

const styles = StyleSheet.create({
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    paddingHorizontal: 4,
  },
  section: {
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  // Groups sit on the page with dividers between rows, not in boxes.
  card: {
    paddingVertical: 0,
    paddingHorizontal: 4,
    gap: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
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
  group: {
    gap: 12,
  },
  tunableValue: {
    flexShrink: 1,
    maxWidth: '55%',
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
