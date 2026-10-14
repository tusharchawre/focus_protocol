import { type ReactNode, useEffect } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import {
  ChevronRightIcon,
  colors,
  type DiscKind,
  motion,
  PressableScale,
  radius,
  Rolling,
  StatusDisc,
  Text,
} from '@/ui';

/** Plain config object so the animated styles don't capture the motion module. */
const EXPAND = motion.timing(motion.durations.slow);

type ExpandableCardProps = {
  open: boolean;
  onToggle: () => void;
  disc: DiscKind;
  title: string;
  /** Line under the title: text, or a node such as progress bars. */
  subtitle: ReactNode;
  meta?: string;
  /** Dashed, dimmed card for things that haven't started yet. */
  later?: boolean;
  /** The rows shown when open. */
  children: ReactNode;
};

/**
 * Accordion card: the header row stays put (its chevron turns) while the rows below grow from
 * zero height and fade in, so it reads as the card opening rather than one view replacing another.
 */
export function ExpandableCard({
  open,
  onToggle,
  disc,
  title,
  subtitle,
  meta,
  later = false,
  children,
}: ExpandableCardProps) {
  const progress = useSharedValue(open ? 1 : 0);
  const bodyHeight = useSharedValue(0);

  useEffect(() => {
    progress.set(withTiming(open ? 1 : 0, EXPAND));
  }, [open, progress]);

  const bodyStyle = useAnimatedStyle(() => ({
    height: bodyHeight.get() * progress.get(),
    opacity: progress.get(),
  }));
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${progress.get() * 90}deg` }],
  }));

  return (
    <View style={[styles.card, later && styles.later]}>
      <PressableScale
        onPress={onToggle}
        pressedScale={0.99}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? 'Collapses the list' : 'Shows the list'}
        style={styles.header}>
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
            <Text size={13} color={colors.muted} tabular>
              {meta}
            </Text>
          </Rolling>
        ) : null}
        <Animated.View style={chevronStyle}>
          <ChevronRightIcon color={colors.muted} />
        </Animated.View>
      </PressableScale>

      {/* Clipped wrapper animates height; the inner view keeps its natural height to measure. */}
      <Animated.View style={[styles.bodyClip, bodyStyle]} pointerEvents={open ? 'auto' : 'none'}>
        <View
          style={styles.body}
          onLayout={(e: LayoutChangeEvent) => bodyHeight.set(e.nativeEvent.layout.height)}>
          {children}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  later: {
    backgroundColor: '#0B0B0B',
    borderStyle: 'dashed',
    borderColor: colors.chipBorder,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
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
  bodyClip: {
    overflow: 'hidden',
  },
  body: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    gap: 12,
    paddingHorizontal: 18,
    paddingBottom: 16,
    paddingTop: 2,
  },
});
