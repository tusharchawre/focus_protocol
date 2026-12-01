import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { markDay } from '@/db/repos/answers';
import type { DayType } from '@/tracking/focus';
import type { Day } from '@/time';
import { colors, Text } from '@/ui';

import { DAY_TYPES } from '../day-type';
import { useChartWidth } from './use-chart-width';

/** The sheet's horizontal padding, for the first-frame width. */
const INSET = 36;
/** A swipe is saved once it has rested this long, so a quick run across pages is one save. */
const SAVE_AFTER_MS = 600;
/** After a save, the type it set arrives a moment later; don't steer back meanwhile. */
const SETTLE_MS = 2500;

// A day that isn't judged wears the quiet card of a Clean day: no tint, nothing to celebrate
// or regret.
const OFF_BG = colors.chip;
const OFF_BORDER = colors.chipBorder;
/** Glyph strokes: softer than the text, brighter than the ring. */
const GLYPH = '#C7C7CC';

/** Line glyphs on a 24-unit grid (thermometer, sun), and what the day means. */
const PAGES: Record<Exclude<DayType, 'normal'>, { detail: string; glyph: string }> = {
  sick: {
    detail: 'Not judged · streaks kept',
    glyph: 'M14 14.76V4.5a2.5 2.5 0 0 0-5 0v10.26a4.5 4.5 0 1 0 5 0zM11.5 11v6',
  },
  off: {
    detail: 'Work not judged · habits still count',
    glyph:
      'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  },
};

/**
 * The top card of the Activity sheet. The card stays put; its content swipes between the day's
 * verdict, Sick day and Day off, and its colour follows the finger. Landing on a page sets
 * the day's type (saved once the swiping stops); swiping back undoes it. Three small dots in
 * the corner say where you are.
 */
export function DayCarousel({
  day,
  type,
  judged,
}: {
  day: Day;
  type: DayType;
  /** The verdict: its card colours and its content. */
  judged: { bg: string; border: string; content: ReactNode };
}) {
  const db = useSQLiteContext();
  const { width, onLayout } = useChartWidth(INSET);
  const scroll = useAnimatedRef<Animated.ScrollView>();
  const indexOf = (t: DayType) => DAY_TYPES.findIndex((d) => d.type === t);
  const [initialIndex] = useState(() => indexOf(type));
  const x = useSharedValue(initialIndex * width);
  const [initialOffset] = useState(() => ({ x: initialIndex * width, y: 0 }));
  const shown = useRef(initialIndex);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touchedAt = useRef(0);

  const onScroll = useAnimatedScrollHandler((e) => {
    x.set(e.contentOffset.x);
  });

  const landed = (index: number) => {
    shown.current = index;
    touchedAt.current = Date.now();
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      if (DAY_TYPES[index].type !== type) markDay(db, day, DAY_TYPES[index].type);
    }, SAVE_AFTER_MS);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  // Measured wider or narrower than first guessed: stay on the same page.
  useEffect(() => {
    scroll.current?.scrollTo({ x: shown.current * width, animated: false });
    x.set(shown.current * width);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  // Marked elsewhere (the day-off suggestion on Today): follow it, unless it's this card's
  // own swipe still on its way through the database.
  useEffect(() => {
    const index = indexOf(type);
    if (index === shown.current || Date.now() - touchedAt.current < SETTLE_MS) return;
    shown.current = index;
    scroll.current?.scrollTo({ x: index * width, animated: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  // The verdict's colours sit underneath as a plain style (they change with the verdict, in the
  // same frame); the day-type blue fades in over them as the first page slides away.
  const offStyle = useAnimatedStyle(() => ({
    opacity: interpolate(width > 0 ? x.get() / width : 0, [0, 1], [0, 1], Extrapolation.CLAMP),
  }));
  const pages = DAY_TYPES.map((_, i) => i);

  return (
    <View onLayout={onLayout} style={styles.card}>
      <View style={[styles.layer, { backgroundColor: judged.bg, borderColor: judged.border }]} />
      <Animated.View style={[styles.layer, styles.off, offStyle]} />
      <Animated.ScrollView
        ref={scroll}
        horizontal
        // Snap to exactly one page width (paging snaps to the frame, which can differ by a
        // fraction and leave the content creeping after it lands).
        snapToInterval={width}
        snapToAlignment="start"
        decelerationRate="fast"
        disableIntervalMomentum
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        contentOffset={initialOffset}
        onMomentumScrollEnd={(e) => landed(Math.round(e.nativeEvent.contentOffset.x / width))}>
        {DAY_TYPES.map((page, index) => (
          <Page key={page.type} index={index} width={width} x={x}>
            {page.type === 'normal' ? (
              judged.content
            ) : (
              <Content
                title={page.name}
                detail={PAGES[page.type].detail}
                glyph={PAGES[page.type].glyph}
              />
            )}
          </Page>
        ))}
      </Animated.ScrollView>
      {Platform.OS === 'web' ? (
        // The Mac window: no swiping with a mouse, so the dots are buttons.
        <View style={styles.dots}>
          {pages.map((i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={DAY_TYPES[i].type === 'normal' ? 'Judged day' : DAY_TYPES[i].name}
              hitSlop={10}
              style={styles.dotButton}
              onPress={() => {
                scroll.current?.scrollTo({ x: i * width, animated: true });
                x.set(withTiming(i * width));
                landed(i);
              }}>
              <Dot index={i} width={width} x={x} />
            </Pressable>
          ))}
        </View>
      ) : (
        <View pointerEvents="none" style={styles.dots}>
          {pages.map((i) => (
            <Dot key={i} index={i} width={width} x={x} />
          ))}
        </View>
      )}
    </View>
  );
}

/** One page of content; it fades as it slides out of the card. */
function Page({
  index,
  width,
  x,
  children,
}: {
  index: number;
  width: number;
  x: SharedValue<number>;
  children: ReactNode;
}) {
  const style = useAnimatedStyle(() => {
    const at = width > 0 ? Math.abs(x.get() / width - index) : 0;
    return { opacity: interpolate(at, [0, 0.6], [1, 0], Extrapolation.CLAMP) };
  });
  return <Animated.View style={[styles.page, { width }, style]}>{children}</Animated.View>;
}

/**
 * A Sick day or Day off page, drawn like the verdict beside it: the same ring (only its track,
 * since nothing is measured), a fine line glyph inside, serif title, one line.
 */
function Content({ title, detail, glyph }: { title: string; detail: string; glyph: string }) {
  return (
    <View style={styles.content}>
      <Svg width={44} height={44} viewBox="0 0 44 44">
        <Circle cx={22} cy={22} r={20} fill="none" stroke={colors.chipBorder} strokeWidth={3} />
        <Path
          d={glyph}
          transform="translate(13 13) scale(0.75)"
          fill="none"
          stroke={GLYPH}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <View style={styles.flex}>
        <Text serif size={24} style={styles.title}>
          {title}
        </Text>
        <Text size={13} color="#C7C7CC" style={styles.detail}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

/** A dot that stretches into a short bar while its page is in view. */
function Dot({ index, width, x }: { index: number; width: number; x: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const at = width > 0 ? Math.abs(x.get() / width - index) : 0;
    return {
      width: interpolate(at, [0, 1], [12, 4], Extrapolation.CLAMP),
      opacity: interpolate(at, [0, 1], [0.85, 0.3], Extrapolation.CLAMP),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    borderWidth: 1,
  },
  off: {
    backgroundColor: OFF_BG,
    borderColor: OFF_BORDER,
  },
  page: {
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  flex: {
    flex: 1,
  },
  title: {
    lineHeight: 28,
  },
  detail: {
    marginTop: 4,
  },
  dots: {
    position: 'absolute',
    top: 14,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dotButton: {
    height: 20,
    justifyContent: 'center',
  },
  dot: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.text,
  },
});
