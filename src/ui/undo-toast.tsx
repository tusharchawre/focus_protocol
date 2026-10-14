import { type ReactNode, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { springs } from './motion';
import { PressableScale } from './pressable-scale';
import { Text } from './text';
import { colors } from './tokens';

type UndoToastProps = {
  message: ReactNode;
  onUndo: () => void;
  /** How long the caller keeps it up; a thin bar along the bottom counts it down. */
  durationMs?: number;
  /** Swiped down: hide it now. Without this the toast can't be swiped. */
  onDismiss?: () => void;
};

/** Plain config object: worklets can only capture serializable values. */
const SNAP_BACK = springs.settle;
/** Drag this far down, or flick, to dismiss. */
const DISMISS_AT = 28;
const DISMISS_VELOCITY = 500;

/**
 * Floating "Marked kept · … Undo" bar at the bottom of a screen. The caller times it out;
 * remount it (change its key) to restart the countdown.
 */
export function UndoToast({ message, onUndo, durationMs, onDismiss }: UndoToastProps) {
  const insets = useSafeAreaInsets();
  const left = useSharedValue(1);
  const ty = useSharedValue(0);

  useEffect(() => {
    if (durationMs) left.set(withTiming(0, { duration: durationMs, easing: Easing.linear }));
  }, [durationMs, left]);

  const dismiss = () => onDismiss?.();
  const pan = Gesture.Pan()
    .enabled(!!onDismiss)
    .activeOffsetY(8)
    .onUpdate((e) => {
      // Down follows the finger; up barely moves.
      ty.set(e.translationY > 0 ? e.translationY : e.translationY * 0.15);
    })
    .onEnd((e) => {
      if (ty.get() > DISMISS_AT || e.velocityY > DISMISS_VELOCITY) scheduleOnRN(dismiss);
      else ty.set(withSpring(0, SNAP_BACK));
    });

  const toastStyle = useAnimatedStyle(() => ({ transform: [{ translateY: ty.get() }] }));
  const barStyle = useAnimatedStyle(() => ({ width: `${left.get() * 100}%` }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[styles.toast, { bottom: 28 + insets.bottom }, toastStyle]}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert">
        <Text size={14} numberOfLines={1} style={styles.message}>
          {message}
        </Text>
        <PressableScale onPress={onUndo} accessibilityRole="button" style={styles.undo}>
          <Text size={14} weight={600} color={colors.action}>
            Undo
          </Text>
        </PressableScale>
        {durationMs ? (
          <View style={styles.countdown} pointerEvents="none">
            <Animated.View style={[styles.countdownFill, barStyle]} />
          </View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 8,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 18,
  },
  message: {
    flex: 1,
  },
  undo: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  // Inset by the corner radius so the bar sits on the straight part of the bottom edge.
  countdown: {
    position: 'absolute',
    left: 18,
    right: 18,
    bottom: 5,
    height: 2,
    borderRadius: 1,
    overflow: 'hidden',
  },
  countdownFill: {
    height: '100%',
    borderRadius: 1,
    backgroundColor: colors.muted,
    opacity: 0.5,
  },
});
