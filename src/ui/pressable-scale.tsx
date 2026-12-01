import { type ReactNode, useEffect, useRef } from 'react';
import {
  type GestureResponderEvent,
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { durations, PRESSED_OPACITY, PRESSED_SCALE, springs, timing } from './motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressableScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** Opacity while pressed; default 0.7. Primary buttons pass PRESSED_OPACITY_PRIMARY. */
  pressedOpacity?: number;
  /** How far it shrinks; default 0.97. */
  pressedScale?: number;
};

/** Pressable that scales down and dims on press-in, then springs back. Use for everything tappable. */
export function PressableScale({
  style,
  pressedOpacity = PRESSED_OPACITY,
  pressedScale = PRESSED_SCALE,
  onPressIn,
  onPressOut,
  children,
  ...props
}: PressableScaleProps) {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  // The style's own opacity (a disabled button's 0.4) times the press dim; the animated value
  // alone would override it and leave disabled buttons looking enabled.
  const baseOpacity = (StyleSheet.flatten(style)?.opacity as number | undefined) ?? 1;
  // The Mac window: a right-click does what a long press does (open past days, log a
  // session, Not junk), since holding the mouse button down isn't something people try.
  const ref = useRef<View>(null);
  const longPress = useRef(props.onLongPress);
  useEffect(() => {
    longPress.current = props.onLongPress;
  });
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = ref.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onMenu = (e: MouseEvent) => {
      if (!longPress.current) return;
      e.preventDefault();
      longPress.current(e as unknown as GestureResponderEvent);
    };
    node.addEventListener('contextmenu', onMenu);
    return () => node.removeEventListener('contextmenu', onMenu);
  }, []);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
    opacity: opacity.get() * baseOpacity,
  }));

  return (
    <AnimatedPressable
      {...props}
      ref={ref}
      onPressIn={(e: GestureResponderEvent) => {
        scale.set(withSpring(pressedScale, springs.press));
        opacity.set(withTiming(pressedOpacity, timing(durations.fast / 2)));
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        scale.set(withSpring(1, springs.press));
        opacity.set(withTiming(1, timing(durations.fast)));
        onPressOut?.(e);
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}
