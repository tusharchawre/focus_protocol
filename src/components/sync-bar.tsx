// A small bar at the top of every screen while a big sync with the Mac runs (the first one, the
// daily full one, or a long time apart). On the phone it's the phone's own sync; on the Mac,
// what the Mac's server sees of it.
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSyncProgress } from '@/sync/use-sync-progress';
import { colors, motion, Text } from '@/ui';

const count = (n: number) => n.toLocaleString('en-US');

export function SyncBar() {
  const progress = useSyncProgress();
  const insets = useSafeAreaInsets();
  if (!progress || progress.total <= 0) return null;
  const share = Math.min(1, progress.done / progress.total);
  return (
    <Animated.View
      entering={motion.onNative(FadeIn)}
      exiting={motion.onNative(FadeOut)}
      pointerEvents="none"
      style={[styles.wrap, { top: insets.top + 8 }]}
      accessibilityRole="progressbar"
      accessibilityLabel={`Syncing with the ${progress.full ? 'Mac, full sync' : 'Mac'}`}
      accessibilityValue={{ min: 0, max: progress.total, now: progress.done }}>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text size={12} color={colors.text}>
            {progress.full ? 'Full sync with Mac' : 'Syncing with Mac'}
          </Text>
          <Text size={12} color={colors.muted} tabular>
            {`${count(progress.done)} of ${count(progress.total)}`}
          </Text>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.round(share * 100)}%` }]} />
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, zIndex: 100, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 420,
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.cardBorder, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2, backgroundColor: colors.action },
});
