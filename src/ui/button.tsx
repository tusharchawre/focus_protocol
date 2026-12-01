import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { PRESSED_OPACITY_PRIMARY } from './motion';
import { PressableScale } from './pressable-scale';
import { Text, type TextWeight } from './text';
import { colors, layout, radius } from './tokens';

type ButtonVariant =
  /** Blue, black text. */
  | 'primary'
  /** Card grey with a border (Pause on the live session). */
  | 'secondary'
  /** Chip grey with a border (Undo, Keep going, Kept / Missed). */
  | 'tonal'
  /** No background, muted text (Discard…). */
  | 'ghost'
  /** Selected "kept": green tint with a green border. */
  | 'good'
  /** Dark blue, light blue text (Skip next to a primary action). */
  | 'actionSoft';

type ButtonSize = 'md' | 'tall' | 'lg' | 'xl';

type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  /** Icon before / after the label. */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Overrides the variant's label colour, e.g. a muted unselected option. */
  labelColor?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

const heights: Record<ButtonSize, number> = {
  md: layout.minTouch,
  tall: 48,
  lg: 56,
  xl: 56,
};
const labelSizes: Record<ButtonSize, number> = {
  md: 15,
  tall: 15,
  lg: 16,
  xl: 17,
};

const labels: Record<ButtonVariant, { color: string; weight: TextWeight }> = {
  primary: { color: colors.onLight, weight: 600 },
  secondary: { color: colors.text, weight: 500 },
  tonal: { color: colors.text, weight: 400 },
  ghost: { color: colors.muted, weight: 400 },
  good: { color: colors.goodSoftText, weight: 600 },
  actionSoft: { color: colors.actionSoftText, weight: 400 },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  leading,
  trailing,
  labelColor,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const text = labels[variant];
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      pressedOpacity={variant === 'primary' ? PRESSED_OPACITY_PRIMARY : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      style={[
        styles.base,
        {
          minHeight: heights[size],
          paddingHorizontal: size === 'md' ? 20 : 18,
        },
        styles[variant],
        disabled && styles.disabled,
        style,
      ]}>
      {leading}
      <Text size={labelSizes[size]} weight={text.weight} color={labelColor ?? text.color}>
        {label}
      </Text>
      {trailing}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    gap: 8,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    backgroundColor: colors.action,
  },
  secondary: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  tonal: {
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  ghost: {
    backgroundColor: 'transparent',
  },
  good: {
    backgroundColor: colors.goodSoftBg,
    borderWidth: 1.5,
    borderColor: colors.good,
  },
  actionSoft: {
    backgroundColor: colors.actionSoftBg,
  },
  disabled: {
    opacity: 0.4,
  },
});
