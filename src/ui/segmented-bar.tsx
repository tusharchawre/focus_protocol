import { StyleSheet, View } from 'react-native';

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
  accessibilityLabel?: string;
};

export function SegmentedBar({
  segments,
  height = 10,
  gap = 2,
  segmentRadius,
  accessibilityLabel,
}: SegmentedBarProps) {
  const rounded = segmentRadius === undefined;
  return (
    <View
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { height, gap }, rounded && styles.roundedTrack]}>
      {/* Destructured on purpose: Reanimated's Babel plugin warns about any `x.value` read
          inside an inline style, even when it isn't a shared value. */}
      {segments.map(({ value: share, color }, i) => (
        <View
          key={i}
          style={{ flex: share, backgroundColor: color, borderRadius: segmentRadius }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
  },
  roundedTrack: {
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
});
