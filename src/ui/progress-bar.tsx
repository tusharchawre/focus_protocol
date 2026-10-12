import { StyleSheet, View } from 'react-native';

import { colors, radius } from './tokens';

type ProgressBarProps = {
  /** 0 to 1 */
  progress: number;
  height?: number;
  color?: string;
};

export function ProgressBar({ progress, height = 8, color = colors.good }: ProgressBarProps) {
  const pct = Math.min(Math.max(progress, 0), 1) * 100;
  return (
    <View style={[styles.track, { height }]}>
      <View style={[styles.fill, { width: `${pct}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    backgroundColor: colors.chip,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
});
