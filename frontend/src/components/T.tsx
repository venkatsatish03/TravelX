import { Text, type TextProps } from 'react-native';
import { colors, fonts, type FontWeight } from '../theme';

interface Props extends TextProps {
  w?: FontWeight;
  size?: number;
  color?: string;
  upper?: boolean;
}

/** Text scales with the iOS/Android font size, capped so one or two steps up never breaks a layout. */
export const MAX_FONT_SCALE = 1.3;

export function T({ w = 'b4', size = 14, color = colors.cream, upper, style, children, maxFontSizeMultiplier = MAX_FONT_SCALE, ...rest }: Props) {
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      {...rest}
      style={[
        { fontFamily: fonts[w], fontSize: size, color },
        upper && { textTransform: 'uppercase', letterSpacing: size * 0.1 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
