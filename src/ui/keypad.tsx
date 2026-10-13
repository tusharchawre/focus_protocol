import { Pressable, StyleSheet, View } from 'react-native';

import { BackspaceIcon } from './icons';
import { Text } from './text';
import { colors } from './tokens';

type KeypadProps = {
  onDigit: (digit: string) => void;
  onBackspace: () => void;
};

const ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['', '0', 'back'],
];

/** 3×4 number pad (design/screens/12-count-habit.html). */
export function Keypad({ onDigit, onBackspace }: KeypadProps) {
  return (
    <View style={styles.grid}>
      {ROWS.map((row, r) => (
        <View key={r} style={styles.row}>
          {row.map((key, k) =>
            key === '' ? (
              <View key={k} style={styles.cell} />
            ) : key === 'back' ? (
              <Pressable
                key={k}
                onPress={onBackspace}
                accessibilityRole="button"
                accessibilityLabel="Delete"
                style={({ pressed }) => [styles.cell, styles.center, pressed && styles.pressed]}>
                <BackspaceIcon color={colors.text} />
              </Pressable>
            ) : (
              <Pressable
                key={k}
                onPress={() => onDigit(key)}
                accessibilityRole="button"
                accessibilityLabel={key}
                style={({ pressed }) => [
                  styles.cell,
                  styles.key,
                  styles.center,
                  pressed && styles.pressed,
                ]}>
                <Text size={22}>{key}</Text>
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  cell: {
    flex: 1,
    height: 46,
  },
  key: {
    borderRadius: 14,
    backgroundColor: colors.chip,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
