import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from './text';
import { colors } from './tokens';

type UndoToastProps = {
  message: ReactNode;
  onUndo: () => void;
};

/** Floating "Marked kept · … Undo" bar at the bottom of a screen. The caller times it out. */
export function UndoToast({ message, onUndo }: UndoToastProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[styles.toast, { bottom: 28 + insets.bottom }]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert">
      <Text size={14} numberOfLines={1} style={styles.message}>
        {message}
      </Text>
      <Pressable onPress={onUndo} accessibilityRole="button" style={styles.undo}>
        <Text size={14} weight={600} color={colors.action}>
          Undo
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 8,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 18,
  },
  message: {
    flex: 1,
  },
  undo: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
});
