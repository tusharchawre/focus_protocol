import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { colors } from '@/ui';

const HEIGHT = 84;
const PAD = 6;

/**
 * Success rate per week from week 1, as a line over a fading green area (mockup 10). Weeks with
 * nothing scheduled are skipped; the selected week gets a dot.
 */
export function SuccessLine({
  rates,
  selected,
}: {
  rates: (number | null)[];
  /** Index of the week being reviewed. */
  selected: number;
}) {
  const [width, setWidth] = useState(0);
  const points = rates
    .map((rate, i) => ({ i, rate }))
    .filter((p): p is { i: number; rate: number } => p.rate !== null);
  const x = (i: number) => (rates.length > 1 ? (i / (rates.length - 1)) * width : width / 2);
  const y = (rate: number) => PAD + (1 - rate) * (HEIGHT - 2 * PAD);
  const line = points.map((p, k) => `${k === 0 ? 'M' : 'L'}${x(p.i)} ${y(p.rate)}`).join(' ');
  const area =
    points.length > 1
      ? `${line} L${x(points[points.length - 1].i)} ${HEIGHT} L${x(points[0].i)} ${HEIGHT} Z`
      : '';
  const dot = points.find((p) => p.i === selected);
  const label = `Success rate by week: ${rates.map((r) => (r === null ? 'none' : `${Math.round(r * 100)}`)).join(', ')} percent`;

  return (
    <View
      style={{ height: HEIGHT }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}>
      {width > 0 && points.length > 0 ? (
        <Svg width={width} height={HEIGHT}>
          <Defs>
            <LinearGradient id="success" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={colors.good} stopOpacity={0.35} />
              <Stop offset="1" stopColor={colors.good} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {area ? <Path d={area} fill="url(#success)" /> : null}
          {points.length > 1 ? (
            <Path
              d={line}
              fill="none"
              stroke={colors.good}
              strokeWidth={2.4}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
          {dot ? (
            <Circle
              cx={Math.min(Math.max(x(dot.i), 4), width - 4)}
              cy={y(dot.rate)}
              r={4}
              fill={colors.good}
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}
