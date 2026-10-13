import { Text } from './text';
import { colors } from './tokens';

type BigNumberProps = {
  value: string | number;
  unit?: string;
  size?: number;
  unitSize?: number;
  letterSpacing?: number;
  color?: string;
};

// Instrument Serif's natural line box is ~1.28x the font size. The mockups use
// line-height 1, but a lineHeight that small clips the digits on iOS, so keep the
// natural box and pull the extra space back in with negative margins instead.
const EXTRA_LEADING = 0.14;

// Serif value with a smaller muted unit, e.g. "25" + "m" or "1:40" + " PM".
export function BigNumber({
  value,
  unit,
  size = 42,
  unitSize = 18,
  letterSpacing,
  color,
}: BigNumberProps) {
  return (
    <Text
      serif
      size={size}
      color={color}
      style={{ marginVertical: -Math.round(size * EXTRA_LEADING), letterSpacing }}>
      {value}
      {unit ? (
        <Text serif size={unitSize} color={colors.muted}>
          {unit}
        </Text>
      ) : null}
    </Text>
  );
}
