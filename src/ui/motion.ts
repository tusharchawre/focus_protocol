// Shared motion presets. Subtle and consistent: 150–250ms, no bounce on anything large, and
// every animation respects the system Reduce Motion setting (ReduceMotion.System → instant).
import { Platform } from 'react-native';
import {
  Easing,
  FadeInDown,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  SlideInDown,
  SlideOutDown,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated';

/**
 * The Mac window (web): no layout animations. Reanimated's web entering animations leave the
 * view at `visibility: hidden` until they run, and in WebKit they sometimes never do (Today's
 * header stayed invisible), so on web views simply appear.
 */
const web = Platform.OS === 'web';
const onNative = <T>(animation: T): T | undefined => (web ? undefined : animation);

export { onNative };

export const durations = {
  fast: 150,
  base: 200,
  slow: 250,
} as const;

/** Delay between items in a staggered list entrance. */
export const STAGGER_MS = 35;

/** Pressed scale for anything tappable. */
export const PRESSED_SCALE = 0.97;

/** Pressed opacity: everything dims a little; primary (filled blue) buttons dim less. */
export const PRESSED_OPACITY = 0.7;
export const PRESSED_OPACITY_PRIMARY = 0.8;

export const timing = (duration: number = durations.base): WithTimingConfig => ({
  duration,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
});

export const springs = {
  /** Press feedback: quick, settles without overshoot. */
  press: {
    damping: 22,
    stiffness: 420,
    mass: 0.6,
    overshootClamping: true,
    reduceMotion: ReduceMotion.System,
  },
  /** Sheets and rows snapping back: no bounce on large surfaces. */
  settle: {
    damping: 28,
    stiffness: 260,
    mass: 1,
    overshootClamping: true,
    reduceMotion: ReduceMotion.System,
  },
} satisfies Record<string, WithSpringConfig>;

/** Cards resizing / reordering. */
export const layout = onNative(
  LinearTransition.duration(durations.base)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.System),
);

export const fadeOut = onNative(FadeOut.duration(durations.fast).reduceMotion(ReduceMotion.System));

/** Staggered entrance for the nth card/row on first load. */
export const enterItem = (index: number) =>
  onNative(
    FadeInDown.duration(durations.slow)
      .delay(index * STAGGER_MS)
      .reduceMotion(ReduceMotion.System),
  );

/** Toasts sliding in from / out to the bottom. */
export const toastIn = onNative(
  SlideInDown.duration(durations.slow)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.System),
);
export const toastOut = onNative(
  SlideOutDown.duration(durations.base).reduceMotion(ReduceMotion.System),
);

/**
 * A changed number rolling in from below (the count habit's tick). `distance` is how far it
 * travels: about a fifth of the font size reads as a roll without looking like a jump.
 */
export const digitIn = (distance = 8) =>
  onNative(
    FadeInDown.duration(durations.fast)
      .withInitialValues({ transform: [{ translateY: distance }] })
      .reduceMotion(ReduceMotion.System),
  );
