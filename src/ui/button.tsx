import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from './text';
import { colors, layout, radius } from './tokens';

type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary';
  size?: 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, variant = 'primary', size = 'md', style }: ButtonProps) {
  const primary = variant === 'primary';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.base,
        size === 'lg' ? styles.lg : styles.md,
        primary ? styles.primary : styles.secondary,
        pressed && styles.pressed,
        style,
      ]}>
      <Text
        size={size === 'lg' ? 16 : 15}
        weight={primary ? 600 : 500}
        color={primary ? colors.onLight : colors.text}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  md: {
    minHeight: layout.minTouch,
    paddingHorizontal: 20,
  },
  lg: {
    minHeight: 56,
    paddingHorizontal: 24,
  },
  primary: {
    backgroundColor: colors.action,
  },
  secondary: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  pressed: {
    opacity: 0.8,
  },
});
