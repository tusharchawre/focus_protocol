import { StyleSheet, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { digitIn } from './motion';
import { Text } from './text';

type TabularNumberProps = {
  value: string;
  size: number;
  /** Each digit that changes rolls in from below, like the count habit's number. */
  roll?: boolean;
};

/** Width per character, as a share of the font size (Instrument Serif digits are narrow). */
const DIGIT = 0.44;
const SEPARATOR = 0.24;

/**
 * Serif number where every digit sits in a fixed-width cell, so a running timer doesn't
 * shift as digits change (Instrument Serif has no tabular figures).
 */
export function TabularNumber({ value, size, roll = false }: TabularNumberProps) {
  const chars = value.split('');
  const entering = roll ? digitIn(Math.round(size * 0.18)) : undefined;
  return (
    <LayoutAnimationConfig skipEntering>
      <View style={styles.row} accessible accessibilityLabel={value}>
        {chars.map((char, i) => (
          // Keyed from the right, so 59:59 → 1:00:00 keeps the existing cells in place.
          <View
            key={chars.length - i}
            style={[
              styles.cell,
              { width: size * (/\d/.test(char) ? DIGIT : SEPARATOR) },
              // Same trim as BigNumber: keep the natural line box, pull the spare leading in.
              { marginVertical: -Math.round(size * 0.14) },
            ]}>
            {/* Keyed by the character: only a changed digit remounts, so only it rolls. */}
            <Animated.View key={char} entering={entering}>
              {/* Wider than the cell and centred, so the glyph is never clipped by the cell. */}
              <Text
                serif
                size={size}
                style={{ width: size, textAlign: 'center' }}
                numberOfLines={1}>
                {char}
              </Text>
            </Animated.View>
          </View>
        ))}
      </View>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
  },
  cell: {
    alignItems: 'center',
    overflow: 'visible',
  },
});
