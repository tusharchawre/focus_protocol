import { StyleSheet } from 'react-native';

import { Text, type TextProps } from './text';
import { colors } from './tokens';

// Small uppercase label: 12px, 1.2 letter-spacing, muted.
export function Label({ style, children, ...props }: TextProps) {
  return (
    <Text size={12} color={colors.muted} {...props} style={[styles.label, style]}>
      {typeof children === 'string' ? children.toUpperCase() : children}
    </Text>
  );
}

const styles = StyleSheet.create({
  label: {
    letterSpacing: 1.2,
  },
});
