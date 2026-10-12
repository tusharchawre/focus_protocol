import { Pressable, StyleSheet } from 'react-native';

import { colors, layout, radius } from './tokens';

type CheckboxProps = {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  accessibilityLabel?: string;
};

const SIZE = 22;
const HIT_SLOP = (layout.minTouch - SIZE) / 2;

// Circle: solid green when checked, grey ring when not.
export function Checkbox({ checked, onChange, accessibilityLabel }: CheckboxProps) {
  return (
    <Pressable
      onPress={onChange ? () => onChange(!checked) : undefined}
      disabled={!onChange}
      hitSlop={HIT_SLOP}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}
      style={[styles.base, checked ? styles.checked : styles.unchecked]}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    width: SIZE,
    height: SIZE,
    borderRadius: radius.pill,
  },
  checked: {
    backgroundColor: colors.good,
  },
  unchecked: {
    borderWidth: 2,
    borderColor: colors.checkboxBorder,
  },
});
