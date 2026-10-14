import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { PressableScale } from './pressable-scale';
import { colors, layout, radius } from './tokens';

type IconButtonProps = {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel: string;
};

/** Round 44px primary button holding an icon, e.g. the + on Habits. */
export function IconButton({ children, onPress, accessibilityLabel }: IconButtonProps) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={styles.button}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    width: layout.minTouch,
    height: layout.minTouch,
    borderRadius: radius.pill,
    backgroundColor: colors.action,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
