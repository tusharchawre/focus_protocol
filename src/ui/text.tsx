import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { colors, fonts } from './tokens';

export type TextWeight = 400 | 500 | 600 | 700;

export type TextProps = RNTextProps & {
  size?: number;
  weight?: TextWeight;
  serif?: boolean;
  /** Serif italic (Instrument Serif has its own italic face). */
  italic?: boolean;
  color?: string;
  /** Equal-width digits, so a changing number doesn't jiggle (sans only). */
  tabular?: boolean;
};

const sansByWeight: Record<TextWeight, string> = {
  400: fonts.sans400,
  500: fonts.sans500,
  600: fonts.sans600,
  700: fonts.sans700,
};

export function fontFamily(weight: TextWeight = 400, serif = false) {
  return serif ? fonts.serif : sansByWeight[weight];
}

/**
 * Large serif display text (titles, big numbers, the timer) is already huge and sits in fixed
 * layouts, so it doesn't follow the system font size; everything else scales, capped at 1.5×.
 */
const DISPLAY_SIZE = 28;
const MAX_SCALE = 1.5;

export function Text({
  size = 15,
  weight = 400,
  serif = false,
  italic = false,
  color = colors.text,
  tabular = false,
  style,
  ...props
}: TextProps) {
  return (
    <RNText
      allowFontScaling={!(serif && size >= DISPLAY_SIZE)}
      maxFontSizeMultiplier={MAX_SCALE}
      {...props}
      style={[
        {
          fontFamily: serif && italic ? fonts.serifItalic : fontFamily(weight, serif),
          fontSize: size,
          color,
        },
        tabular && { fontVariant: ['tabular-nums'] },
        style,
      ]}
    />
  );
}
