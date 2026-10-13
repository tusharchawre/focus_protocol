import { StyleSheet, View } from 'react-native';

import { colors, radius } from './tokens';

type ProgressBarProps = {
  /** 0 to 1 */
  progress: number;
  height?: number;
  color?: string;
  trackColor?: string;
};

export function ProgressBar({
  progress,
  height = 8,
  color = colors.good,
  trackColor = colors.chip,
}: ProgressBarProps) {
  const pct = Math.min(Math.max(progress, 0), 1) * 100;
  return (
    <View style={[styles.track, { height, backgroundColor: trackColor }]}>
      <View style={[styles.fill, { width: `${pct}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
});
