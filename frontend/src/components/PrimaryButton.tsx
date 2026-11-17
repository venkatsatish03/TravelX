import { ActivityIndicator, Pressable, type ViewStyle } from 'react-native';
import { T } from './T';
import { colors } from '../theme';

interface Props {
  label: string;
  onPress?: () => void;
  bg?: string;
  fg?: string;
  loading?: boolean;
  style?: ViewStyle;
}

export function PrimaryButton({ label, onPress, bg = colors.marigold, fg = colors.onMarigold, loading, style }: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={loading}
      style={({ pressed }) => [
        {
          height: 56,
          borderRadius: 28,
          backgroundColor: pressed ? colors.darkBrown : bg,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <T w="b7" size={16} color={fg}>{label}</T>}
    </Pressable>
  );
}
