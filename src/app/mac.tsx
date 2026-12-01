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
import { Button, Card, colors, fonts, haptic, Label, Screen, Text } from '@/ui';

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

  const load = useCallback(async () => {
    setCode(await getPairing(db));
    const last = await getState(db, 'lastSync');
    setLastSync(last ? Number(last) : null);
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

  const runSync = async () => {
    setBusy(true);
    const result: SyncResult = await syncWithMac(db);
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
    const status = busy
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
            <Button label="Sync now" style={styles.flex} disabled={busy} onPress={runSync} />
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
        <Text size={13} color={colors.muted} style={styles.note}>
          Syncs over your Wi-Fi when the phone and the Mac are on the same one: on opening, every
          minute while the app is open, and after each change. Habits, sessions, the journal,
          settings and tracking, both ways; the newest edit wins.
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

function ThisMac() {
  const db = useSQLiteContext();
  const [code, setCode] = useState<string>('');
  const [lastPhone, setLastPhone] = useState<number | null>(null);
  const [now, setNow] = useState(currentTime);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        setCode(JSON.stringify(await (await fetch('/api/pair')).json()));
      } catch {
        setCode('');
      }
      const last = await getState(db, 'lastPhoneSync').catch(() => null);
      setLastPhone(last ? Number(last) : null);
      setNow(currentTime());
    };
    void load();
    const tick = setInterval(() => void load(), 10_000);
    return () => clearInterval(tick);
  }, [db]);

  return (
    <>
      <Card style={styles.card}>
        <Label>Pair your phone</Label>
        <View style={styles.qrFrame}>
          <Image
            source={{ uri: '/api/pair.svg' }}
            style={styles.qr}
            accessibilityLabel="Pairing code"
          />
        </View>
        <Text size={15}>On the phone: Settings › Mac › Scan the code. Same Wi-Fi as this Mac.</Text>
        <Text size={13} color={colors.muted}>
          {lastPhone ? `Phone last synced ${ago(lastPhone, now)}` : 'No phone has synced yet'}
        </Text>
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
  note: {
    paddingHorizontal: 4,
  },
  card: {
    gap: 12,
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
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.chip,
  },
  paste: {
    minHeight: 88,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 14,
    backgroundColor: colors.chip,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  qrFrame: {
    alignSelf: 'center',
    padding: 12,
    borderRadius: 20,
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
