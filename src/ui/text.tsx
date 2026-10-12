import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { colors, fonts } from './tokens';

export type TextWeight = 400 | 500 | 600 | 700;

export type TextProps = RNTextProps & {
  size?: number;
  weight?: TextWeight;
  serif?: boolean;
  color?: string;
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

export function Text({
  size = 15,
  weight = 400,
  serif = false,
  color = colors.text,
  style,
  ...props
}: TextProps) {
  return (
    <RNText
      {...props}
      style={[{ fontFamily: fontFamily(weight, serif), fontSize: size, color }, style]}
    />
  );
}
