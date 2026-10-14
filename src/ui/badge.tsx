import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { colors } from './tokens';

type BadgeProps = {
  label: string;
  tone: 'good' | 'offTask' | 'muted';
};

// Small status tag, e.g. EARNED / SLIP / NOT YET on the First chill card.
export function Badge({ label, tone }: BadgeProps) {
  return (
    <View style={styles.badge}>
      <Text size={11} weight={600} color={colors[tone]} style={styles.text}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.background,
  },
  text: {
    letterSpacing: 1,
  },
});
