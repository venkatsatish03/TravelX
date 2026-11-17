import { View } from 'react-native';
import { router } from 'expo-router';
import { IconButton } from './IconButton';
import { T } from './T';
import { colors } from '../theme';

export function ScreenHeader({ title, subtitle, onBack }: { title: string; subtitle: string; onBack?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <IconButton icon="back" label="Back" onPress={onBack ?? (() => router.back())} />
      <View style={{ flex: 1 }}>
        <T w="d7" size={22}>{title}</T>
        <T size={13} color={colors.muted}>{subtitle}</T>
      </View>
    </View>
  );
}
