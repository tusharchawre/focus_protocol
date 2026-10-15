import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

/** Reveals already played this launch: a chart draws itself once, not on every visit. */
const played = new Set<string>();

const SWEEP = {
  duration: 1100,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

/**
 * The chart draws itself left to right the first time it shows this launch: a cover in the
 * card's colour slides off to the right behind a bright scan line, with a soft fade before it.
 * Runs on the UI thread.
 */
export function ChartReveal({
  id,
  width,
  background,
  children,
}: {
  /** Plays once per launch per id. */
  id: string;
  width: number;
  background: string;
  children: React.ReactNode;
}) {
  const progress = useSharedValue(played.has(id) ? 1 : 0);
  useEffect(() => {
    if (played.has(id)) return;
    played.add(id);
    progress.set(withTiming(1, SWEEP));
  }, [id, progress]);
  const cover = useAnimatedStyle(() => ({
    opacity: progress.get() >= 1 ? 0 : 1,
    transform: [{ translateX: progress.get() * (width + FADE) }],
  }));

  return (
    <View style={styles.clip}>
      {children}
      <Animated.View pointerEvents="none" style={[styles.cover, { width: width + FADE }, cover]}>
        <LinearGradient
          colors={[`${background}00`, background]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.fade}
        />
        <View style={[styles.rest, { backgroundColor: background }]}>
          <View style={styles.scan} />
        </View>
      </Animated.View>
    </View>
  );
}

const FADE = 28;

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
  cover: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: -FADE,
    flexDirection: 'row',
  },
  fade: {
    width: FADE,
  },
  rest: {
    flex: 1,
  },
  scan: {
    width: 1.5,
    height: '100%',
    backgroundColor: 'rgba(245,245,245,0.55)',
  },
});
