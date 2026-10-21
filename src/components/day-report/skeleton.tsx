import { useEffect } from 'react';
import { type DimensionValue, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

const BREATHE = { duration: 900, reduceMotion: ReduceMotion.System };

/** A placeholder block. */
export function Bone({
  width = '100%',
  height,
  radius = 8,
}: {
  width?: DimensionValue;
  height: number;
  radius?: number;
}) {
  return <View style={[styles.bone, { width, height, borderRadius: radius }]} />;
}

/** Children breathe gently (on the UI thread) while the real content is on its way. */
export function Breathing({ children, gap = 26 }: { children: React.ReactNode; gap?: number }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(withRepeat(withTiming(0.55, BREATHE), -1, true));
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[styles.column, { gap }, style]}>{children}</Animated.View>;
}

/** A section's title and a block of its height. */
export function SectionBone({ height, titleWidth = 150 }: { height: number; titleWidth?: number }) {
  return (
    <View style={styles.section}>
      <Bone width={titleWidth} height={12} radius={4} />
      <Bone height={height} radius={12} />
    </View>
  );
}

const styles = StyleSheet.create({
  bone: {
    backgroundColor: 'rgba(245,245,245,0.07)',
  },
  column: {},
  section: {
    gap: 12,
  },
});
