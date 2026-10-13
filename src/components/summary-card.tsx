import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ChevronRightIcon, colors, type DiscKind, radius, StatusDisc, Text } from '@/ui';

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
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      accessibilityHint={accessibilityHint ?? 'Opens the card'}
      style={({ pressed }) => [styles.card, later && styles.later, pressed && styles.pressed]}>
      <StatusDisc kind={disc} size={36} />
      <View style={styles.text}>
        <Text size={16} weight={600} color={later ? '#C7C7CC' : colors.text}>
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
        <Text size={13} weight={metaBold ? 600 : 400} color={metaColor}>
          {meta}
        </Text>
      ) : null}
      {chevron ? <ChevronRightIcon color={colors.muted} /> : null}
    </Pressable>
  );
}

/** "▬ ▬ ▬ ▬ 4/4" progress under a routine's title. */
export function MiniBars({ done, total }: { done: number; total: number }) {
  return (
    <View style={styles.bars}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[styles.bar, i < done ? styles.barDone : styles.barOpen]} />
      ))}
      <Text size={12} color={colors.muted} style={styles.barsCount}>
        {done}/{total}
      </Text>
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
  pressed: {
    opacity: 0.8,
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
  },
  barDone: {
    backgroundColor: colors.good,
  },
  barOpen: {
    backgroundColor: colors.chipBorder,
  },
  barsCount: {
    marginLeft: 6,
  },
});
