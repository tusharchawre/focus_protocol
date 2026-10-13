import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Text, type TextWeight } from './text';
import { colors, radius } from './tokens';

export type ChipVariant = 'default' | 'selected' | 'good' | 'goodSelected' | 'action' | 'dashed';
export type ChipSize = 'sm' | 'md' | 'lg' | 'xl';

type ChipProps = {
  label: string;
  variant?: ChipVariant;
  size?: ChipSize;
  weight?: TextWeight;
  /** Small caps tag style: 12px uppercase, 1px letter-spacing, e.g. "CRAFT PILLAR". */
  caps?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
};

const variantText: Record<ChipVariant, { color: string; weight: TextWeight }> = {
  default: { color: colors.text, weight: 400 },
  selected: { color: colors.onLight, weight: 600 },
  good: { color: colors.goodSoftText, weight: 500 },
  goodSelected: { color: colors.goodSoftText, weight: 600 },
  action: { color: colors.actionSoftText, weight: 600 },
  dashed: { color: colors.muted, weight: 400 },
};

const fontSizeBySize: Record<ChipSize, number> = { sm: 13, md: 13, lg: 14, xl: 14 };

export function Chip({
  label,
  variant = 'default',
  size = 'md',
  weight,
  caps = false,
  onPress,
  style,
}: ChipProps) {
  const text = variantText[variant];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={
        onPress
          ? {
              selected:
                variant === 'selected' || variant === 'action' || variant === 'goodSelected',
            }
          : undefined
      }
      style={({ pressed }) => [
        styles.base,
        styles[size],
        styles[variant],
        pressed && styles.pressed,
        style,
      ]}>
      <Text
        size={caps ? 12 : fontSizeBySize[size]}
        weight={weight ?? text.weight}
        color={text.color}
        style={caps && styles.caps}>
        {caps ? label.toUpperCase() : label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
  },
  sm: { paddingVertical: 6, paddingHorizontal: 12 },
  md: { paddingVertical: 8, paddingHorizontal: 12 },
  lg: { paddingVertical: 8, paddingHorizontal: 14 },
  xl: { paddingVertical: 10, paddingHorizontal: 14 },
  default: {
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  selected: {
    backgroundColor: colors.text,
  },
  good: {
    backgroundColor: colors.goodSoftBg,
  },
  goodSelected: {
    backgroundColor: colors.goodSoftBg,
    borderWidth: 1.5,
    borderColor: colors.good,
  },
  action: {
    backgroundColor: colors.actionSoftBg,
    borderWidth: 1.5,
    borderColor: colors.action,
  },
  dashed: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.checkboxBorder,
  },
  pressed: {
    opacity: 0.7,
  },
  caps: {
    letterSpacing: 1,
  },
});
