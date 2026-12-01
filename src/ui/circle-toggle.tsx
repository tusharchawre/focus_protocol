import { StyleSheet } from 'react-native';

import { PressableScale } from './pressable-scale';
import { Text } from './text';
import { colors } from './tokens';

type CircleToggleProps = {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
};

/** Round 40px toggle, e.g. the M T W T F S S day picker. Lay out with flex: 1. */
export function CircleToggle({ label, selected, onPress, accessibilityLabel }: CircleToggleProps) {
  return (
    <PressableScale
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={[styles.circle, selected ? styles.selected : styles.unselected]}>
      <Text size={14} weight={selected ? 600 : 400} color={selected ? colors.onLight : colors.text}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Day letters as small squares (the redesign; the name stays for its callers).
  circle: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: {
    backgroundColor: colors.text,
  },
  unselected: {
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
});
