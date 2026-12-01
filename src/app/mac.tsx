import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, TextInput, View } from 'react-native';

import { subscribeDbChanges } from '@/db/events';
import { getState } from '@/sync/changes';
import {
  getPairing,
  type MacPairing,
  pair,
  parsePairCode,
  type SyncResult,
  syncWithMac,
  unpair,
} from '@/sync/engine';
import { useSyncProgress } from '@/sync/use-sync-progress';
import { Button, Card, colors, fonts, haptic, Label, Screen, showDialog, Text } from '@/ui';

/** Read in handlers and effects only, never while rendering. */
const currentTime = () => Date.now();

/** "just now", "4 min ago", "2 h ago", or the day. */
function ago(at: number, now: number) {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Settings → Mac: on the phone, pair and sync; on the Mac (web), the QR the phone scans. */
export default function MacScreen() {
  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        Mac
      </Text>
      {Platform.OS === 'web' ? <ThisMac /> : <PhoneSide />}
    </Screen>
  );
}

function PhoneSide() {
  const db = useSQLiteContext();
  const [code, setCode] = useState<MacPairing | null | undefined>(undefined);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [now, setNow] = useState(currentTime);
  const [permission, requestPermission] = useCameraPermissions();
  const [lastFull, setLastFull] = useState<number | null>(null);
  const progress = useSyncProgress();

  const load = useCallback(async () => {
    setCode(await getPairing(db));
    const last = await getState(db, 'lastSync');
    setLastSync(last ? Number(last) : null);
    const full = await getState(db, 'lastFullSync');
    setLastFull(full ? Number(full) : null);
    setLastError(await getState(db, 'lastError'));
    setNow(currentTime());
  }, [db]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const changes = subscribeDbChanges(() => void load());
    const tick = setInterval(() => void load(), 15_000);
    return () => {
      clearTimeout(first);
      changes();
      clearInterval(tick);
    };
  }, [load]);

  const runSync = async (full = false) => {
    setBusy(true);
    const result: SyncResult = await syncWithMac(db, { full });
    setBusy(false);
    if (result.state === 'ok') haptic.success();
    await load();
  };

  const accept = async (text: string) => {
    const parsed = parsePairCode(text);
    if (!parsed) return false;
    setScanning(false);
    await pair(db, parsed);
    haptic.success();
    await load();
    void runSync();
    return true;
  };

  if (code === undefined) return null;

  if (code) {
    const status = progress
      ? `${progress.full ? 'Full sync' : 'Syncing'} · ${progress.done.toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}`
      : busy
        ? 'Syncing…'
        : lastError
          ? `Can't sync: ${lastError}`
          : lastSync
            ? `Up to date · synced ${ago(lastSync, now)}`
            : 'Not synced yet';
    return (
      <>
        <Card style={styles.card}>
          <View style={styles.statusHead}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor: lastError
                    ? colors.offTask
                    : lastSync
                      ? colors.good
                      : colors.muted,
                },
              ]}
            />
            <Label style={{ color: lastError ? colors.offTask : colors.good }}>
              {lastError ? 'Not synced' : 'Paired'}
            </Label>
          </View>
          <Text serif size={34}>
            {code.name}
          </Text>
          <Text size={14} color={lastError ? colors.offTask : colors.muted}>
            {status}
          </Text>
          <View style={styles.buttons}>
            <Button
              label="Sync now"
              style={styles.flex}
              disabled={busy}
              onPress={() => void runSync()}
            />
            <Button
              label="Unpair"
              variant="secondary"
              style={styles.flex}
              onPress={async () => {
                await unpair(db);
                await load();
              }}
            />
          </View>
        </Card>
        <Label style={styles.section}>Full sync</Label>
        <Card style={styles.card}>
          <Text size={14} color={colors.muted}>
            {lastFull
              ? `Everything was last checked ${ago(lastFull, now)}.`
              : 'Everything is checked on the first sync after pairing.'}
          </Text>
          <Button
            label="Full sync now"
            variant="secondary"
            disabled={busy}
            onPress={() => void runSync(true)}
          />
        </Card>
        <Text size={13} color={colors.muted} style={styles.note}>
          Syncs over your Wi-Fi when the phone and the Mac are on the same one, sending only what
          changed: on opening, every minute while the app is open, after each change, and every few
          hours in the background. Habits, sessions, the journal, settings, blocking and tracking,
          both ways; the newest edit wins. Full sync checks everything again, for when something
          looks missing.
        </Text>
      </>
    );
  }

  return (
    <>
      <Card style={styles.card}>
        <Label>Pair with your Mac</Label>
        <Text size={15}>1. On the Mac, open Focus Protocol › Settings › Mac.</Text>
        <Text size={15}>2. Scan the code it shows. Same Wi-Fi as the phone.</Text>
        {scanning ? (
          <View style={styles.camera}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                void accept(data);
              }}
            />
          </View>
        ) : null}
        <Button
          label={scanning ? 'Cancel' : 'Scan the code'}
          variant={scanning ? 'secondary' : 'primary'}
          onPress={async () => {
            if (scanning) return setScanning(false);
            if (!permission?.granted && !(await requestPermission()).granted) return;
            setScanning(true);
          }}
        />
      </Card>
      <Label style={styles.section}>Or paste the code</Label>
      <Card style={styles.card}>
        <TextInput
          value={pasted}
          onChangeText={(t) => {
            setPasted(t);
            setPasteError(null);
          }}
          placeholder='{"app":"focus-protocol", …}'
          placeholderTextColor={colors.muted}
          selectionColor={colors.action}
          keyboardAppearance="dark"
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          style={styles.paste}
          accessibilityLabel="Pairing code"
        />
        {pasteError ? (
          <Text size={13} color={colors.offTask}>
            {pasteError}
          </Text>
        ) : null}
        <Button
          label="Pair"
          variant="secondary"
          disabled={!pasted.trim()}
          onPress={async () => {
            if (!(await accept(pasted))) setPasteError("That isn't a Focus Protocol code.");
          }}
        />
      </Card>
    </>
  );
}

/** The Mac screen's tally of synced data. */
const ON_MAC: [string, string][] = [
  ['Habits', 'SELECT count(*) AS n FROM habit'],
  ['Habit marks', 'SELECT count(*) AS n FROM habit_log'],
  ['Sessions', 'SELECT count(*) AS n FROM session'],
  ['Journal entries', 'SELECT count(*) AS n FROM journal_entry'],
  ["Phone's tracking events", "SELECT count(*) AS n FROM device_event WHERE device = 'phone'"],
  ["This Mac's tracking events", "SELECT count(*) AS n FROM device_event WHERE device = 'mac'"],
];

function ThisMac() {
  const db = useSQLiteContext();
  const [code, setCode] = useState<string>('');
  const [phone, setPhone] = useState<{
    name: string | null;
    linkedAt: number | null;
    lastSync: number | null;
  } | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [counts, setCounts] = useState<{ label: string; n: number }[]>([]);
  const [now, setNow] = useState(currentTime);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setCode(JSON.stringify(await (await fetch('/api/pair')).json()));
      const sync = (await (await fetch('/api/sync/progress')).json()) as {
        lastPhoneSync: number | null;
        phoneLinkedAt: number | null;
        phoneName: string | null;
      };
      const linked = sync.phoneLinkedAt ?? sync.lastPhoneSync;
      setPhone(
        linked ? { name: sync.phoneName, linkedAt: linked, lastSync: sync.lastPhoneSync } : null,
      );
    } catch {
      setCode('');
    }
    // What the phone has sent so far, to see the sync worked.
    const rows = await Promise.all(
      ON_MAC.map(async ([label, sql]) => ({
        label,
        n: (await db.getFirstAsync<{ n: number }>(sql).catch(() => null))?.n ?? 0,
      })),
    );
    setCounts(rows);
    setNow(currentTime());
  }, [db]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const tick = setInterval(() => void load(), 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(tick);
    };
  }, [load]);

  const unlink = () =>
    showDialog(
      `Unlink ${phone?.name ?? 'the phone'}?`,
      'It stops syncing until it scans a new code. What it has sent stays on this Mac.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unlink',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await fetch('/api/unlink', { method: 'POST' });
              setShowCode(false);
              await load();
            })();
          },
        },
      ],
    );

  // Like WhatsApp's linked devices: the phone when there is one; the code only to link one.
  const pairing = !phone || showCode;
  return (
    <>
      {phone ? (
        <>
          <Label style={styles.section}>Linked devices</Label>
          <Card style={styles.card}>
            <View style={styles.deviceRow}>
              <View style={styles.flex}>
                <Text size={17}>{phone.name ?? 'Phone'}</Text>
                <Text size={13} color={colors.muted}>
                  {phone.lastSync ? `Synced ${ago(phone.lastSync, now)}` : 'Not synced yet'}
                  {phone.linkedAt
                    ? ` · linked ${new Date(phone.linkedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
                    : ''}
                </Text>
              </View>
              <Button label="Unlink" variant="secondary" onPress={unlink} />
            </View>
          </Card>
          {showCode ? null : (
            <Button
              label="Link a different phone"
              variant="ghost"
              onPress={() => setShowCode(true)}
            />
          )}
        </>
      ) : null}
      {pairing ? (
        <>
          <Card style={styles.card}>
            <Label>{phone ? 'Link a different phone' : 'Link your phone'}</Label>
            <View style={styles.qrFrame}>
              <Image
                source={{ uri: '/api/pair.svg' }}
                style={styles.qr}
                accessibilityLabel="Pairing code"
              />
            </View>
            <Text size={15}>
              On the phone: Settings › Mac › Scan the code. Same Wi-Fi as this Mac.
            </Text>
            {phone ? (
              <Text size={13} color={colors.muted}>
                The phone that scans it syncs with this Mac; unlink the one above first if it
                shouldn&apos;t.
              </Text>
            ) : null}
          </Card>
          <Label style={styles.section}>Or paste this on the phone</Label>
          <Card style={styles.card}>
            <Text size={12} color={colors.muted} selectable style={styles.code}>
              {code}
            </Text>
            <Button
              label={copied ? 'Copied' : 'Copy code'}
              variant="secondary"
              onPress={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            />
          </Card>
        </>
      ) : null}
      <Label style={styles.section}>On this Mac</Label>
      <Card style={styles.counts}>
        {counts.map(({ label, n }) => (
          <View key={label} style={styles.countRow}>
            <Text size={15} style={styles.flex}>
              {label}
            </Text>
            <Text serif size={22} tabular>
              {n.toLocaleString('en-US')}
            </Text>
          </View>
        ))}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
  card: {
    gap: 12,
  },
  counts: {
    gap: 2,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
  },
  flex: {
    flex: 1,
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
  buttons: {
    flexDirection: 'row',
    gap: 10,
  },
  camera: {
    height: 300,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.chip,
  },
  paste: {
    minHeight: 88,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 12,
    backgroundColor: colors.chip,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  qrFrame: {
    alignSelf: 'center',
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
  },
  qr: {
    width: 220,
    height: 220,
  },
  code: {
    fontFamily: fonts.sans400,
  },
});
