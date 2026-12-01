// A small bar at the bottom, above the tab bar, while a big sync with the Mac runs (the first
// one, a full sync, or after a long time apart). The cross hides it until the next sync. On the
// phone it's the phone's own sync; on the Mac, what the Mac's server sees of it.
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SyncProgress } from '@/sync/progress';
import { useSyncProgress } from '@/sync/use-sync-progress';
import { colors, Text, useWindowShape } from '@/ui';

const count = (n: number) => n.toLocaleString('en-US');
/** Clear of the floating tab bar (64 tall, 16 above the bottom inset) with a gap. */
const ABOVE_TABS = 64 + 16 + 10;

export function SyncBar() {
  const progress = useSyncProgress();
  const insets = useSafeAreaInsets();
  const wide = useWindowShape() === 'landscape';
  // Dismissed for this sync: a new one (or the end of this one) shows it again.
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const key = (p: SyncProgress) => `${p.full}:${p.total}`;
  if (!progress || progress.total <= 0 || hiddenFor === key(progress)) return null;
  const share = Math.min(1, progress.done / progress.total);
  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: insets.bottom + (wide ? 16 : ABOVE_TABS) }]}>
      <View
        style={styles.card}
        accessibilityRole="progressbar"
        accessibilityLabel={progress.full ? 'Full sync with the Mac' : 'Syncing with the Mac'}
        accessibilityValue={{ min: 0, max: progress.total, now: progress.done }}>
        <View style={styles.body}>
          <View style={styles.row}>
            <Text size={13}>{progress.full ? 'Full sync with Mac' : 'Syncing with Mac'}</Text>
            <Text size={13} color={colors.muted} tabular>
              {`${Math.round(share * 100)}% · ${count(progress.done)} of ${count(progress.total)}`}
            </Text>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round(share * 100)}%` }]} />
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hide"
          hitSlop={10}
          onPress={() => setHiddenFor(key(progress))}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
          <Text size={18} color={colors.muted} style={styles.cross}>
            ×
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, zIndex: 100, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 528,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.card,
  },
  body: { flex: 1, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  track: { height: 3, borderRadius: 2, backgroundColor: colors.cardBorder, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 2, backgroundColor: colors.action },
  close: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.chip },
  cross: { lineHeight: 20 },
});
