import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { PressableScale } from './pressable-scale';
import { colors, layout, radius } from './tokens';

type IconButtonProps = {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel: string;
  /** Blue (default) for the main action, or a quiet chip for secondary ones like Settings. */
  variant?: 'primary' | 'chip';
};

/** Round 44px primary button holding an icon, e.g. the + on Habits. */
export function IconButton({
  children,
  onPress,
  accessibilityLabel,
  variant = 'primary',
}: IconButtonProps) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.button, variant === 'chip' && styles.chip]}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    width: layout.minTouch,
    height: layout.minTouch,
    borderRadius: radius.control,
    backgroundColor: colors.action,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
});
