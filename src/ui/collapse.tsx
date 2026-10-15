import { type ReactNode, useEffect, useRef } from 'react';
import {
  type LayoutChangeEvent,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/** Plain configs: worklets can only capture serializable values. */
const OPEN = {
  damping: 26,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
};
const CLOSE = {
  duration: 240,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
/** Effectively no limit: an open Collapse is as tall as its content. */
const UNLIMITED = 100_000;

/** How long a Collapse takes to close. */
export const COLLAPSE_MS = CLOSE.duration;

/**
 * Children that open and close by height and fade, on the UI thread. Views below move with it
 * every frame (no layout animation, no jump). `gap` is the parent's gap between children: a
 * closed Collapse takes none of it, so unmounting it after `onClosed` changes nothing on screen.
 * With `appear`, it opens from nothing when it mounts.
 */
export function Collapse({
  open,
  appear = false,
  gap = 0,
  onClosed,
  style,
  children,
}: {
  open: boolean;
  appear?: boolean;
  gap?: number;
  onClosed?: () => void;
  /** For the clipping box, e.g. a negative margin so content can bleed past its parent. */
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const height = useSharedValue(0);
  const progress = useSharedValue(open && !appear ? 1 : 0);
  const measured = useRef(false);
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });
  const closed = () => onClosedRef.current?.();

  useEffect(() => {
    if (!open) {
      progress.set(
        withTiming(0, CLOSE, (finished) => {
          if (finished) scheduleOnRN(closed);
        }),
      );
    } else if (measured.current) {
      progress.set(withSpring(1, OPEN));
    }
    // Opening before the first measurement starts in onLayout, once the height is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onLayout = (e: LayoutChangeEvent) => {
    height.set(e.nativeEvent.layout.height);
    if (!measured.current) {
      measured.current = true;
      if (open && progress.get() < 1) progress.set(withSpring(1, OPEN));
    }
  };

  const animated = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      maxHeight: p >= 1 ? UNLIMITED : height.get() * p,
      opacity: p,
      marginBottom: -gap * (1 - p),
    };
  });

  return (
    <Animated.View style={[styles.clip, style, animated]}>
      <View onLayout={onLayout}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
});
