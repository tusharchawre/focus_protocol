import { StyleSheet, View } from 'react-native';

import { PressableScale } from './pressable-scale';
import { Text } from './text';
import { colors, radius } from './tokens';

type Option<T extends string> = { value: T; label: string };

type SegmentedControlProps<T extends string> = {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** 'sm' for inline use in a list row. */
  size?: 'md' | 'sm';
  accessibilityLabel?: string;
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  accessibilityLabel,
}: SegmentedControlProps<T>) {
  const small = size === 'sm';
  return (
    <View
      style={[styles.track, small && styles.trackSmall]}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.item, small && styles.itemSmall, selected && styles.selected]}>
            <Text
              size={small ? 13 : 14}
              weight={selected ? 600 : 400}
              color={selected ? colors.onLight : colors.text}>
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    gap: 6,
    padding: 4,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: radius.control,
  },
  item: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.inner,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackSmall: {
    gap: 4,
    padding: 3,
  },
  itemSmall: {
    minHeight: 32,
  },
  selected: {
    backgroundColor: colors.text,
  },
});
