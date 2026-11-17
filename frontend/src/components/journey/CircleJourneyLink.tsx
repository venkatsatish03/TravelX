import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { colors, tint } from '../../theme';
import { useTripJourneyState } from '../../store/journey';
import { Icon } from '../Icon';
import { T } from '../T';

export function CircleJourneyLink({ tripId }: { tripId: string }) {
  const notice = useTripJourneyState(tripId).notice;
  const subtitle = notice ? notice.title : 'Stage status and booking status, read-only';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open circle view of your journey"
      onPress={() => router.push({ pathname: '/family-journey', params: { tripId, preview: '1' } })}
      style={({ pressed }) => ({
        backgroundColor: pressed ? colors.surface2 : colors.surface,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: notice ? colors.selectedLine : colors.line,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
      })}
    >
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: tint(colors.marigold, 0.12), alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="trips" color={colors.marigold} size={17} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T w="b8" size={14} color={colors.ink}>
          What your circle sees
        </T>
        <T size={12} color={colors.muted} numberOfLines={1}>
          {subtitle}
        </T>
      </View>
      <Icon name="chevron" color={colors.muted} size={16} />
    </Pressable>
  );
}
