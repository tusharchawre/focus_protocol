import { type ReactNode, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors, motion, haptic } from '@/ui';

type Positions = Record<string, number>;

/** Plain config object: worklets can only capture serializable values, not the motion module. */
const SLIDE = motion.timing(motion.durations.fast);

type SortableListProps<T> = {
  items: T[];
  keyOf: (item: T) => number;
  /** Every row is this tall; the list is items × rowHeight. */
  rowHeight: number;
  /** Row content. `handle` is the drag handle to place in the row (only it starts a drag). */
  renderRow: (item: T, handle: ReactNode) => ReactNode;
  onReorder: (ids: number[]) => void;
};

const positionsOf = <T,>(items: T[], keyOf: (item: T) => number): Positions =>
  Object.fromEntries(items.map((item, index) => [String(keyOf(item)), index]));

/**
 * Fixed-height list reordered by dragging a handle. Only the handle starts a drag, so taps on
 * the rest of the row still work and vertical scrolling isn't blocked.
 */
export function SortableList<T>({
  items,
  keyOf,
  rowHeight,
  renderRow,
  onReorder,
}: SortableListProps<T>) {
  const positions = useSharedValue<Positions>(positionsOf(items, keyOf));
  const order = items.map(keyOf).join(',');

  // New data from the database: adopt its order.
  useEffect(() => {
    positions.set(positionsOf(items, keyOf));
    // items/keyOf change identity every render; the id order is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, positions]);

  const drop = (next: Positions) => {
    const ids = Object.entries(next)
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => Number(id));
    if (ids.join(',') !== order) onReorder(ids);
  };

  return (
    <View style={{ height: items.length * rowHeight }}>
      {items.map((item, index) => (
        <SortableRow
          key={keyOf(item)}
          slot={index}
          id={String(keyOf(item))}
          count={items.length}
          rowHeight={rowHeight}
          positions={positions}
          onDrop={drop}
          renderRow={(handle) => renderRow(item, handle)}
        />
      ))}
    </View>
  );
}

function SortableRow({
  id,
  slot,
  count,
  rowHeight,
  positions,
  onDrop,
  renderRow,
}: {
  id: string;
  /** Its index when first rendered; reading `positions` during render would warn. */
  slot: number;
  count: number;
  rowHeight: number;
  positions: SharedValue<Positions>;
  onDrop: (positions: Positions) => void;
  renderRow: (handle: ReactNode) => ReactNode;
}) {
  const top = useSharedValue(slot * rowHeight);
  const dragging = useSharedValue(false);
  const startTop = useSharedValue(0);

  // Slide into a new slot when another row is dragged past this one.
  useAnimatedReaction(
    () => positions.get()[id],
    (slot, previous) => {
      if (slot !== previous && slot !== undefined && !dragging.get()) {
        top.set(withTiming(slot * rowHeight, SLIDE));
      }
    },
  );

  const pickUp = () => haptic.commit();

  const pan = Gesture.Pan()
    .onStart(() => {
      dragging.set(true);
      startTop.set(top.get());
      scheduleOnRN(pickUp);
    })
    .onUpdate((e) => {
      const y = Math.min(Math.max(startTop.get() + e.translationY, 0), (count - 1) * rowHeight);
      top.set(y);
      const slot = Math.round(y / rowHeight);
      const current = positions.get();
      const from = current[id];
      if (slot !== from) {
        const next: Positions = { ...current };
        for (const key of Object.keys(next)) if (next[key] === slot) next[key] = from;
        next[id] = slot;
        positions.set(next);
      }
    })
    .onFinalize(() => {
      top.set(withTiming(positions.get()[id] * rowHeight, SLIDE));
      dragging.set(false);
      scheduleOnRN(onDrop, positions.get());
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: top.get() }, { scale: dragging.get() ? 1.02 : 1 }],
    zIndex: dragging.get() ? 2 : 0,
    shadowOpacity: dragging.get() ? 0.4 : 0,
  }));

  const handle = (
    <GestureDetector gesture={pan}>
      <View
        style={styles.handle}
        accessibilityRole="adjustable"
        accessibilityLabel="Drag to reorder">
        <View style={styles.grip} />
        <View style={styles.grip} />
        <View style={styles.grip} />
      </View>
    </GestureDetector>
  );

  return (
    <Animated.View style={[styles.row, { height: rowHeight }, style]}>
      {renderRow(handle)}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    shadowColor: '#000',
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  handle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  grip: {
    width: 16,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.muted,
  },
});
