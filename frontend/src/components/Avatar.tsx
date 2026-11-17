import { View } from 'react-native';
import { initialsOf } from '../lib/circle';
import { colors, tint } from '../theme';
import { T } from './T';

const HUES = [colors.marigold, colors.mint, colors.coral, colors.green];

/** Circle with a person's initials; the colour is stable per name. */
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const hue = HUES[Array.from(name).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % HUES.length]!;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ width: size, height: size, borderRadius: size / 2, flexShrink: 0, backgroundColor: tint(hue, 0.16), alignItems: 'center', justifyContent: 'center' }}
    >
      <T w="b8" size={size * 0.38} color={hue}>
        {initialsOf(name)}
      </T>
    </View>
  );
}

export const ownerTripLabel = (name: string) => `${name.trim()}’s trip`;
