import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { durations, springs, timing } from './motion';
import { colors } from './tokens';

type BottomSheetProps = {
  visible: boolean;
  /** The user asked to close (backdrop tap, back button). Set `visible` to false in response. */
  onClose: () => void;
  /** After the close animation. Navigate or unmount here, not before. */
  onClosed?: () => void;
  children: ReactNode;
  gap?: number;
};

/** Distance the sheet slides from; it starts fully off screen. */
const OFFSCREEN = 900;

/** Drag down past this share of the sheet's height, or flick, to close it. */
const DISMISS_AT = 0.25;
const DISMISS_VELOCITY = 900;
/** Plain config object: worklets can only capture serializable values. */
const SNAP_BACK = springs.settle;

/**
 * Sheet over a dimmed screen (design/screens/12, 14): slides up with a spring while the backdrop
 * fades in. Always close it by setting `visible` to false and wait for `onClosed` before
 * unmounting the owner. Unmounting an open Modal can leave a stuck dimmed window on Android.
 */
export function BottomSheet({ visible, onClose, onClosed, children, gap = 16 }: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  // How far the user has dragged the sheet down (0 when resting open).
  const drag = useSharedValue(0);
  const height = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  const [wasVisible, setWasVisible] = useState(visible);

  // Mount as soon as it becomes visible; unmount only after the exit animation.
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setMounted(true);
  }

  // Latest onClosed without re-running the animation effect when the parent re-renders.
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });
  const finishClose = () => {
    setMounted(false);
    onClosedRef.current?.();
  };

  useEffect(() => {
    if (visible) {
      progress.set(withSpring(1, springs.settle));
      drag.set(withSpring(0, springs.settle));
      return;
    }
    // Only a real open → closed transition animates out and reports onClosed.
    if (progress.get() === 0) return;
    progress.set(
      withTiming(0, timing(durations.base), (finished) => {
        if (finished) scheduleOnRN(finishClose);
      }),
    );
  }, [visible, progress, drag]);

  // The grabber means it: drag the sheet down to close it, like a native sheet.
  const requestClose = () => onClose();
  const pan = Gesture.Pan()
    .activeOffsetY(10)
    .failOffsetX([-20, 20])
    .onUpdate((e) => {
      // Down follows the finger; up resists so the sheet only nudges.
      drag.set(e.translationY > 0 ? e.translationY : e.translationY * 0.1);
    })
    .onEnd((e) => {
      const h = height.get();
      if ((h > 0 && drag.get() > h * DISMISS_AT) || e.velocityY > DISMISS_VELOCITY) {
        scheduleOnRN(requestClose);
      } else {
        drag.set(withSpring(0, SNAP_BACK));
      }
    });

  const backdropStyle = useAnimatedStyle(() => {
    const h = height.get();
    const dragged = h > 0 ? Math.min(Math.max(drag.get(), 0) / h, 1) : 0;
    return { opacity: progress.get() * (1 - dragged) };
  });
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * OFFSCREEN + drag.get() }],
  }));

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}>
      {/* Android needs its own gesture root inside a Modal. */}
      <GestureHandlerRootView style={styles.root}>
        <KeyboardAvoidingView style={styles.root} behavior="padding">
          <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
            />
          </Animated.View>
          <GestureDetector gesture={pan}>
            <Animated.View
              onLayout={(e) => height.set(e.nativeEvent.layout.height)}
              style={[styles.sheet, { gap, paddingBottom: 26 + insets.bottom }, sheetStyle]}>
              <View style={styles.handle} />
              {children}
            </Animated.View>
          </GestureDetector>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  sheet: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderColor: colors.cardBorder,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 10,
    paddingHorizontal: 18,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#3A3A3C',
    alignSelf: 'center',
  },
});
