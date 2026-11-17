import { View } from 'react-native';
import { timeOf } from '../../lib/journeyText';
import { colors } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';

export const NEEDS_INTERNET = 'Needs internet';

export function OfflineLabel({ at }: { at: string }) {
  const label = `Offline, last updated ${timeOf(at)}`;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: colors.warnBg, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 }}
    >
      <Icon name="clock" color={colors.warnFg} size={13} strokeWidth={2.2} />
      <T w="b8" size={12} color={colors.warnFg}>
        {label}
      </T>
    </View>
  );
}
