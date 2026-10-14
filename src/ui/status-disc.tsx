import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { CheckIcon, ClockIcon } from './icons';
import { durations, timing } from './motion';
import { colors, radius } from './tokens';

export type DiscKind = 'kept' | 'missed' | 'unmarked' | 'later';

type StatusDiscProps = {
  kind: DiscKind;
  size?: number;
  /** White ring around it, e.g. "today" in the 7-day strip. */
  ringed?: boolean;
};

/**
 * Round status mark. Shape carries the meaning as well as colour: kept = green with a check,
 * missed = orange ring with a dash, unmarked = dashed grey ring, later = grey with a clock.
 */
export function StatusDisc({ kind, size = 36, ringed = false }: StatusDiscProps) {
  // Turning kept or missed gives the same small pop as a checkbox; the first render doesn't.
  const pop = useSharedValue(1);
  const previous = useRef(kind);
  useEffect(() => {
    if (kind !== previous.current && (kind === 'kept' || kind === 'missed')) {
      pop.set(withSequence(withTiming(1.15, timing(90)), withTiming(1, timing(durations.fast))));
    }
    previous.current = kind;
  }, [kind, pop]);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.get() }] }));

  return (
    <Animated.View
      style={[
        popStyle,
        styles.disc,
        { width: size, height: size },
        ringed && styles.ring,
        kind === 'kept' && styles.kept,
        kind === 'missed' && styles.missed,
        kind === 'unmarked' && styles.unmarked,
        kind === 'later' && styles.later,
      ]}>
      {kind === 'kept' ? (
        <CheckIcon size={size / 2} color={colors.onLight} strokeWidth={size < 30 ? 3.2 : 3} />
      ) : kind === 'missed' ? (
        <View style={[styles.dash, { width: size * 0.3 }]} />
      ) : kind === 'later' ? (
        <ClockIcon size={size / 2} color={colors.muted} />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  disc: {
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kept: {
    backgroundColor: colors.good,
  },
  missed: {
    borderWidth: 2,
    borderColor: colors.offTask,
  },
  unmarked: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#555555',
  },
  later: {
    backgroundColor: colors.chip,
  },
  dash: {
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.offTask,
  },
  // Outline sits outside the disc, so a ringed disc keeps its size (box-shadow ring in the HTML).
  ring: {
    outlineWidth: 1.5,
    outlineColor: colors.text,
    outlineOffset: 2,
    outlineStyle: 'solid',
  },
});
