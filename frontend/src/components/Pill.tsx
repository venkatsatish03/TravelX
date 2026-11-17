import { View, type ViewStyle } from 'react-native';
import { T } from './T';
import type { FontWeight } from '../theme';

interface Props {
  label: string;
  bg: string;
  fg: string;
  size?: number;
  w?: FontWeight;
  upper?: boolean;
  radius?: number;
  px?: number;
  py?: number;
  style?: ViewStyle;
}

export function Pill({ label, bg, fg, size = 12, w = 'b7', upper, radius = 999, px = 11, py = 6, style }: Props) {
  return (
    <View style={[{ backgroundColor: bg, borderRadius: radius, paddingHorizontal: px, paddingVertical: py, alignSelf: 'flex-start' }, style]}>
      <T w={w} size={size} color={fg} upper={upper}>
        {label}
      </T>
    </View>
  );
}
