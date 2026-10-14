import { type ReactNode, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import {
  ChevronRightIcon,
  colors,
  type DiscKind,
  motion,
  radius,
  Rolling,
  StatusDisc,
  Text,
  PressableScale,
} from '@/ui';

export type SummaryCardProps = {
  disc: DiscKind;
  title: string;
  /** One line under the title: text, or a node such as progress bars. */
  subtitle: ReactNode;
  meta?: string;
  metaColor?: string;
  metaBold?: boolean;
  chevron?: boolean;
  /** Dashed, dimmed card for things that haven't started yet. */
  later?: boolean;
  onPress?: () => void;
  accessibilityHint?: string;
};

/** A card collapsed to one row (design/screens/13-collapsed-cards.html). */
export function SummaryCard({
  disc,
  title,
  subtitle,
  meta,
  metaColor = colors.muted,
  metaBold = false,
  chevron = true,
  later = false,
  onPress,
  accessibilityHint,
}: SummaryCardProps) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      accessibilityHint={accessibilityHint ?? 'Opens the card'}
      style={[styles.card, later && styles.later]}>
      <StatusDisc kind={disc} size={36} />
      <View style={styles.text}>
        <Text size={16} weight={600} numberOfLines={1} color={later ? '#C7C7CC' : colors.text}>
          {title}
        </Text>
        {typeof subtitle === 'string' ? (
          <Text size={13} color={colors.muted} numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : (
          <View style={styles.subtitleNode}>{subtitle}</View>
        )}
      </View>
      {meta ? (
        <Rolling value={meta}>
          <Text size={13} weight={metaBold ? 600 : 400} color={metaColor} tabular>
            {meta}
          </Text>
        </Rolling>
      ) : null}
      {chevron ? <ChevronRightIcon color={colors.muted} /> : null}
    </PressableScale>
  );
}

/** "▬ ▬ ▬ ▬ 4/4" progress under a routine's title. */
export function MiniBars({ done, total }: { done: number; total: number }) {
  return (
    <View style={styles.bars}>
      {Array.from({ length: total }, (_, i) => (
        <Bar key={i} done={i < done} />
      ))}
      <View style={styles.barsCount}>
        <Rolling value={done} distance={6}>
          <Text size={12} color={colors.muted} tabular>
            {done}/{total}
          </Text>
        </Rolling>
      </View>
    </View>
  );
}

/** Plain config object so the animated style doesn't capture the motion module. */
const FILL = motion.timing(motion.durations.slow);

/** One segment: the green fills in from the left when its habit is done. */
function Bar({ done }: { done: boolean }) {
  const fill = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    fill.set(withTiming(done ? 1 : 0, FILL));
  }, [done, fill]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.get() * 100}%` }));
  return (
    <View style={styles.bar}>
      <Animated.View style={[styles.barFill, fillStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
  },
  later: {
    backgroundColor: '#0B0B0B',
    borderStyle: 'dashed',
    borderColor: colors.chipBorder,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  subtitle: {
    marginTop: 2,
  },
  subtitleNode: {
    marginTop: 6,
  },
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  bar: {
    width: 18,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: colors.chipBorder,
  },
  barFill: {
    height: '100%',
    backgroundColor: colors.good,
  },
  barsCount: {
    marginLeft: 6,
  },
});
