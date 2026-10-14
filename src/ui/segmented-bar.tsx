import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { radius as radii } from './tokens';

export type Segment = {
  /** Relative size; segments share the width in proportion. */
  value: number;
  color: string;
};

type SegmentedBarProps = {
  segments: Segment[];
  height?: number;
  gap?: number;
  /** Round each segment on its own; otherwise only the outer track is rounded. */
  segmentRadius?: number;
  /**
   * Draw the bar left to right, like a pen stroke, each time this turns true (e.g. while the
   * screen is focused). Leave undefined for a bar that's simply there.
   */
  reveal?: boolean;
  accessibilityLabel?: string;
};

/** Waits for the card's own entrance, then draws across. */
const REVEAL_DELAY = 220;
const REVEAL = {
  duration: 900,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

export function SegmentedBar({
  segments,
  height = 10,
  gap = 2,
  segmentRadius,
  reveal,
  accessibilityLabel,
}: SegmentedBarProps) {
  const rounded = segmentRadius === undefined;
  const [width, setWidth] = useState(0);
  const drawn = useSharedValue(reveal === undefined ? 1 : 0);

  useEffect(() => {
    if (reveal === undefined) return;
    if (reveal) {
      drawn.set(0);
      drawn.set(withDelay(REVEAL_DELAY, withTiming(1, REVEAL)));
    }
  }, [reveal, drawn]);

  // The segments keep the full width; the clip around them widens, so the bar draws itself.
  const clipStyle = useAnimatedStyle(() => ({ width: `${drawn.get() * 100}%` }));

  return (
    <View
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[{ height }, rounded && styles.roundedTrack]}>
      <Animated.View style={[styles.clip, clipStyle]}>
        <View style={[styles.row, { gap, width: width || '100%' }]}>
          {/* Destructured on purpose: Reanimated's Babel plugin warns about any `x.value` read
              inside an inline style, even when it isn't a shared value. */}
          {segments.map(({ value: share, color }, i) => (
            <View
              key={i}
              style={{ flex: share, backgroundColor: color, borderRadius: segmentRadius }}
            />
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  roundedTrack: {
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  clip: {
    height: '100%',
    overflow: 'hidden',
  },
  row: {
    height: '100%',
    flexDirection: 'row',
  },
});
