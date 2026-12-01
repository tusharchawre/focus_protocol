import { useEffect, useRef } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from './haptics';
import { Text } from './text';
import { colors } from './tokens';

const ROW = 44;
const VISIBLE = 5;
const PAD = ROW * Math.floor(VISIBLE / 2);
const HEIGHT = ROW * VISIBLE;

type WheelProps<T> = {
  items: readonly T[];
  index: number;
  onChange: (index: number) => void;
  render: (item: T) => string;
  width: number;
  /** Size of the numbers; the range picker uses a smaller one to fit four wheels. */
  size?: number;
  accessibilityLabel: string;
};

/**
 * One drum of an iOS-style picker: rows tilt and fade away from the middle, snap to a row, and
 * tick as they pass the middle. The frame (WheelFrame) draws the selection band behind.
 */
export function Wheel<T>({
  items,
  index,
  onChange,
  render,
  width,
  size = 30,
  accessibilityLabel,
}: WheelProps<T>) {
  const scroll = useAnimatedRef<Animated.ScrollView>();
  const y = useSharedValue(index * ROW);
  const shown = useRef(index);
  const momentum = useRef(false);
  const last = items.length - 1;

  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  // A tick for each row passing the middle, like the iPhone's picker.
  useAnimatedReaction(
    () => Math.round(y.value / ROW),
    (row, previous) => {
      if (previous !== null && row !== previous) scheduleOnRN(haptic.select);
    },
  );

  // Start on the value, and follow changes made from outside (a quick-pick chip).
  useEffect(() => {
    if (index !== shown.current) {
      shown.current = index;
      scroll.current?.scrollTo({ y: index * ROW, animated: true });
    }
  }, [index, scroll]);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      scroll.current?.scrollTo({ y: shown.current * ROW, animated: false }),
    );
    return () => cancelAnimationFrame(frame);
  }, [scroll]);

  const settle = (offset: number) => {
    const row = Math.max(0, Math.min(last, Math.round(offset / ROW)));
    if (row !== shown.current) {
      shown.current = row;
      onChange(row);
    }
  };
  const step = (by: number) => {
    const row = Math.max(0, Math.min(last, shown.current + by));
    shown.current = row;
    scroll.current?.scrollTo({ y: row * ROW, animated: true });
    onChange(row);
  };

  return (
    <View
      style={{ width, height: HEIGHT }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: render(items[Math.min(index, last)]) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}>
      <Animated.ScrollView
        ref={scroll}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        nestedScrollEnabled
        contentContainerStyle={styles.content}
        onMomentumScrollBegin={() => {
          momentum.current = true;
        }}
        onMomentumScrollEnd={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
          momentum.current = false;
          settle(e.nativeEvent.contentOffset.y);
        }}
        onScrollEndDrag={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
          const offset = e.nativeEvent.contentOffset.y;
          // A slow release has no momentum: settle on the nearest row ourselves.
          setTimeout(() => {
            if (!momentum.current) settle(offset);
          }, 120);
        }}>
        {items.map((item, i) => (
          <Row key={i} i={i} y={y} label={render(item)} size={size} />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

function Row({
  i,
  y,
  label,
  size,
}: {
  i: number;
  y: SharedValue<number>;
  label: string;
  size: number;
}) {
  const style = useAnimatedStyle(() => {
    const d = (y.value - i * ROW) / ROW;
    const far = Math.abs(d);
    return {
      opacity: interpolate(far, [0, 1, 2, 2.7], [1, 0.5, 0.2, 0], Extrapolation.CLAMP),
      transform: [
        { perspective: 500 },
        { rotateX: `${interpolate(d, [-3, 0, 3], [-62, 0, 62], Extrapolation.CLAMP)}deg` },
        { scale: interpolate(far, [0, 2], [1, 0.86], Extrapolation.CLAMP) },
      ],
    };
  });
  return (
    <Animated.View style={[styles.row, style]}>
      <Text serif size={size} tabular>
        {label}
      </Text>
    </Animated.View>
  );
}

/** The picker's frame: one selection band behind the middle row of every wheel inside. */
export function WheelFrame({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.frame}>
      <View pointerEvents="none" style={styles.band} />
      {children}
    </View>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const pad2 = (n: number) => String(n).padStart(2, '0');

function minuteList(step: number, current: number): number[] {
  const list = Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step);
  // A saved time off the step (10:43) stays reachable.
  return list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
}

function parse(time: string): [number, number] {
  const [h, m] = time.split(':').map(Number);
  return [Number.isFinite(h) ? h % 24 : 0, Number.isFinite(m) ? m % 60 : 0];
}

/** HH:MM on two wheels (24-hour), minutes in steps of `minuteStep`. */
export function TimeWheel({
  value,
  onChange,
  label,
  minuteStep = 5,
  size = 30,
  width = 76,
  framed = true,
}: {
  value: string;
  onChange: (time: string) => void;
  label: string;
  minuteStep?: number;
  size?: number;
  width?: number;
  /** False when a parent frame (the range picker) draws the band. */
  framed?: boolean;
}) {
  const [h, m] = parse(value);
  const minutes = minuteList(minuteStep, m);
  const wheels = (
    <View style={styles.pair}>
      <Wheel
        items={HOURS}
        index={h}
        onChange={(i) => onChange(`${pad2(HOURS[i])}:${pad2(m)}`)}
        render={pad2}
        width={width}
        size={size}
        accessibilityLabel={`${label}, hour`}
      />
      <Text serif size={size} style={styles.colon}>
        :
      </Text>
      <Wheel
        items={minutes}
        index={minutes.indexOf(m)}
        onChange={(i) => onChange(`${pad2(h)}:${pad2(minutes[i])}`)}
        render={pad2}
        width={width}
        size={size}
        accessibilityLabel={`${label}, minutes`}
      />
    </View>
  );
  return framed ? <WheelFrame>{wheels}</WheelFrame> : wheels;
}

/** Start and end side by side on one band, e.g. a window 22:00 – 00:00. */
export function TimeRangeWheel({
  start,
  end,
  onChange,
  labels = ['Start', 'End'],
  minuteStep = 5,
}: {
  start: string;
  end: string;
  onChange: (range: { start: string; end: string }) => void;
  labels?: [string, string];
  minuteStep?: number;
}) {
  return (
    <View style={styles.range}>
      <View style={styles.rangeLabels}>
        <Text size={12} color={colors.muted} style={styles.caps}>
          {labels[0].toUpperCase()}
        </Text>
        <Text size={12} color={colors.muted} style={styles.caps}>
          {labels[1].toUpperCase()}
        </Text>
      </View>
      <WheelFrame>
        <TimeWheel
          value={start}
          onChange={(next) => onChange({ start: next, end })}
          label={labels[0]}
          minuteStep={minuteStep}
          size={26}
          width={52}
          framed={false}
        />
        <Text size={18} color={colors.muted} style={styles.dash}>
          –
        </Text>
        <TimeWheel
          value={end}
          onChange={(next) => onChange({ start, end: next })}
          label={labels[1]}
          minuteStep={minuteStep}
          size={26}
          width={52}
          framed={false}
        />
      </WheelFrame>
    </View>
  );
}

/** One wheel of numbers with a unit beside the middle row, like the iPhone's timer. */
export function NumberWheel({
  value,
  values,
  onChange,
  format = String,
  unit,
  label,
}: {
  value: number;
  values: readonly number[];
  onChange: (value: number) => void;
  format?: (value: number) => string;
  unit?: string;
  label: string;
}) {
  const index = Math.max(0, values.indexOf(value));
  return (
    <WheelFrame>
      <Wheel
        items={values}
        index={index}
        onChange={(i) => onChange(values[i])}
        render={format}
        width={unit ? 120 : 160}
        accessibilityLabel={label}
      />
      {unit ? (
        <Text size={17} color={colors.muted} style={styles.unit}>
          {unit}
        </Text>
      ) : null}
    </WheelFrame>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingVertical: PAD,
  },
  row: {
    height: ROW,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: PAD,
    height: ROW,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  pair: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  colon: {
    marginTop: -4,
  },
  range: {
    gap: 8,
  },
  rangeLabels: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  caps: {
    letterSpacing: 1.2,
  },
  dash: {
    marginHorizontal: 10,
  },
  unit: {
    marginLeft: 4,
  },
});
