import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { durations, timing } from './motion';
import { PressableScale } from './pressable-scale';
import { colors, layout, radius } from './tokens';

type CheckboxProps = {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  accessibilityLabel?: string;
};

const SIZE = 22;
const HIT_SLOP = (layout.minTouch - SIZE) / 2;

/**
 * Circle: grey ring when open, solid green when checked. Checking fills it with a quick pop
 * (1 → 1.15 → 1); unchecking shrinks the fill away.
 */
export function Checkbox({ checked, onChange, accessibilityLabel }: CheckboxProps) {
  const fill = useSharedValue(checked ? 1 : 0);
  const pop = useSharedValue(1);
  // Animate real changes only; comparing with the last value (not a first-render flag) also
  // stays still when React runs the effect twice in development.
  const previous = useRef(checked);

  useEffect(() => {
    if (checked === previous.current) return;
    previous.current = checked;
    fill.set(withTiming(checked ? 1 : 0, timing(durations.fast)));
    if (checked) {
      pop.set(withSequence(withTiming(1.15, timing(90)), withTiming(1, timing(durations.fast))));
    }
  }, [checked, fill, pop]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pop.get() }],
  }));
  const fillStyle = useAnimatedStyle(() => ({
    opacity: fill.get(),
    transform: [{ scale: 0.4 + 0.6 * fill.get() }],
  }));

  return (
    <PressableScale
      onPress={onChange ? () => onChange(!checked) : undefined}
      disabled={!onChange}
      hitSlop={HIT_SLOP}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}>
      <Animated.View style={[styles.ring, ringStyle]}>
        <Animated.View style={[styles.fill, fillStyle]} />
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.checkboxBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    top: -2,
    left: -2,
    width: SIZE,
    height: SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.good,
  },
});
