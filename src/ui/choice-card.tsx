import { StyleSheet } from 'react-native';

import { PressableScale } from './pressable-scale';
import { Text } from './text';
import { colors } from './tokens';

type ChoiceCardProps = {
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
};

/** One of a set of large choices, e.g. Growth / Maintenance on Add habit. */
export function ChoiceCard({ title, subtitle, selected, onPress }: ChoiceCardProps) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.card, selected && styles.selected]}>
      <Text size={15} weight={600}>
        {title}
      </Text>
      <Text size={12} color={selected ? colors.actionSoftText : colors.muted}>
        {subtitle}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minHeight: 64,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 16,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  selected: {
    borderWidth: 1.5,
    borderColor: colors.action,
    backgroundColor: colors.actionSoftBg,
  },
});
