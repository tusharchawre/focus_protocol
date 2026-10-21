import { useEffect, useState } from 'react';
import { type LayoutChangeEvent, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { springs } from './motion';
import { PressableScale } from './pressable-scale';
import { Text } from './text';
import { colors } from './tokens';

type Tab<T extends string> = { value: T; label: string };

/**
 * Text tabs with one thin underline that glides to the selected tab: a filter that reads as
 * type, not as buttons. Scrolls sideways when the labels don't fit.
 */
export function UnderlineTabs<T extends string>({
  tabs,
  value,
  onChange,
  size = 15,
  fadeColor = colors.background,
  accessibilityLabel,
}: {
  tabs: Tab<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: number;
  /** What the tabs sit on, for the edge fade (a sheet is card-coloured). */
  fadeColor?: string;
  accessibilityLabel?: string;
}) {
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  // The trailing room for the fade (paddingRight) doesn't count as overflow.
  const overflows = content - 32 > box + 1;
  const [frames, setFrames] = useState<Record<string, { x: number; width: number }>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const frame = frames[value];

  useEffect(() => {
    if (!frame) return;
    // The first placement jumps there; later ones glide.
    if (width.get() === 0) {
      x.set(frame.x);
      width.set(frame.width);
    } else {
      x.set(withSpring(frame.x, springs.settle));
      width.set(withSpring(frame.width, springs.settle));
    }
  }, [frame, x, width]);

  const underline = useAnimatedStyle(() => ({
    width: width.get(),
    transform: [{ translateX: x.get() }],
    opacity: width.get() > 0 ? 1 : 0,
  }));

  const measure = (key: string) => (e: LayoutChangeEvent) => {
    const { x: left, width: w } = e.nativeEvent.layout;
    setFrames((prev) =>
      prev[key]?.x === left && prev[key]?.width === w
        ? prev
        : { ...prev, [key]: { x: left, width: w } },
    );
  };

  return (
    <View onLayout={(e) => setBox(e.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        onContentSizeChange={(w) => setContent(w)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}>
        <View style={styles.tabs}>
          {tabs.map((tab) => {
            const selected = tab.value === value;
            return (
              <PressableScale
                key={tab.value}
                onLayout={measure(tab.value)}
                onPress={() => {
                  if (!selected) onChange(tab.value);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                style={styles.tab}>
                {/* Sized by the bold label, so selecting one doesn't widen it and push the
                  tabs after it along. */}
                <Text
                  size={size}
                  weight={500}
                  style={styles.sizer}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants">
                  {tab.label}
                </Text>
                <Text
                  size={size}
                  weight={selected ? 500 : 400}
                  color={selected ? colors.text : colors.muted}
                  numberOfLines={1}
                  style={styles.label}>
                  {tab.label}
                </Text>
              </PressableScale>
            );
          })}
          <View style={styles.track} pointerEvents="none" />
          <Animated.View style={[styles.underline, underline]} pointerEvents="none" />
        </View>
      </ScrollView>
      {/* Tabs running past the edge fade out, so the row reads as one you can scroll. */}
      {overflows ? (
        <LinearGradient
          pointerEvents="none"
          colors={[`${fadeColor}00`, fadeColor]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.fade}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingLeft: 4,
    // Room to scroll the last tab clear of the fade.
    paddingRight: 36,
  },
  tabs: {
    flexDirection: 'row',
    gap: 22,
  },
  tab: {
    minHeight: 44,
    justifyContent: 'center',
  },
  sizer: {
    opacity: 0,
  },
  label: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
  },
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.cardBorder,
  },
  fade: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 32,
  },
  underline: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.text,
  },
});
