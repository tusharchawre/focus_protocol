import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { durations, timing } from './motion';
import { colors, radius } from './tokens';

type ProgressBarProps = {
  /** 0 to 1 */
  progress: number;
  height?: number;
  color?: string;
  trackColor?: string;
  /** When this turns true (not on first render), the bar swells once to mark the moment. */
  pulse?: boolean;
};

/** Track with a fill that animates to the new width. */
export function ProgressBar({
  progress,
  height = 8,
  color = colors.good,
  trackColor = colors.chip,
  pulse = false,
}: ProgressBarProps) {
  const clamped = Math.min(Math.max(progress, 0), 1);
  const width = useSharedValue(clamped);
  const swell = useSharedValue(1);
  const pulsed = useRef(pulse);

  useEffect(() => {
    width.set(withTiming(clamped, timing(durations.slow)));
  }, [clamped, width]);

  useEffect(() => {
    if (pulse && !pulsed.current) {
      swell.set(
        withSequence(
          withTiming(1.6, timing(durations.fast)),
          withTiming(1, timing(durations.slow)),
        ),
      );
    }
    pulsed.current = pulse;
  }, [pulse, swell]);

  const trackStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: swell.get() }] }));
  const fillStyle = useAnimatedStyle(() => ({ width: `${width.get() * 100}%` }));

  return (
    <Animated.View style={[styles.track, { height, backgroundColor: trackColor }, trackStyle]}>
      <Animated.View style={[styles.fill, { backgroundColor: color }, fillStyle]} />
    </Animated.View>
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
