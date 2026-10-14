import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { colors, Text } from '@/ui';

/**
 * ▲/▼ change against the average. The arrow shows direction; the colour shows better (green)
 * or worse (orange), so "▼ 1h 17m" Junk is green.
 */
export function Delta({
  value,
  better,
  format,
  suffix,
}: {
  value: number;
  /** Which direction is good for this number. */
  better: 'up' | 'down';
  format: (absolute: number) => string;
  suffix?: string;
}) {
  if (Math.round(value) === 0) {
    return (
      <Text size={12} color={colors.muted}>
        same{suffix ? ` ${suffix}` : ''}
      </Text>
    );
  }
  const up = value > 0;
  const good = up === (better === 'up');
  const color = good ? colors.goodSoftText : colors.offTaskSoftText;
  return (
    <View style={styles.row}>
      <Svg width={9} height={9} viewBox="0 0 12 12">
        <Path d={up ? 'M6 2L11 10H1z' : 'M6 10L11 2H1z'} fill={color} />
      </Svg>
      <Text size={12} color={color} tabular>
        {format(Math.abs(value))}
      </Text>
      {suffix ? (
        <Text size={12} color={colors.muted}>
          {suffix}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
