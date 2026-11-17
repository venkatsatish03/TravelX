import { Pressable } from 'react-native';
import { Icon, type IconName } from './Icon';
import { colors } from '../theme';

interface Props {
  icon: IconName;
  label: string;
  onPress?: () => void;
  bg?: string;
  fg?: string;
  size?: number;
}

export function IconButton({ icon, label, onPress, bg = colors.surface, fg = colors.cream, size = 44 }: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} color={fg} size={Math.round(size * 0.45)} />
    </Pressable>
  );
}
