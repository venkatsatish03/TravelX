import { Pressable, View } from 'react-native';
import type { CommunityGroup, CommunityTripSummary, Season } from '../../api/types';
import { colors, formatINR, tint } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';
import { VoteButtons } from '../VoteButtons';
import { seedScore } from '../../store/votes';

export const SEASONS: Record<Season, string> = { winter: 'Winter', summer: 'Summer', monsoon: 'Monsoon', post_monsoon: 'Post-monsoon' };
export const GROUPS: Record<CommunityGroup, string> = { solo: 'Solo', pair: 'Pair', family: 'Family', group: 'Group' };

export function costLine(trip: CommunityTripSummary) {
  const amount = trip.costs.label === 'actual' && trip.costs.actual != null ? trip.costs.actual : trip.costs.planned;
  return `${formatINR(amount)} per person · ${trip.costs.label === 'actual' ? 'actually spent' : 'planned'}`;
}

export function TripSummaryCard({ trip, onPress }: { trip: CommunityTripSummary; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${trip.title}`}
      onPress={onPress}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 10 })}
    >
      <View style={{ gap: 3 }}>
        <T w="b8" size={11} color={colors.marigold} upper>
          {`${trip.origin} → ${trip.destination}`}
        </T>
        <T w="d7" size={17} color={colors.ink}>
          {trip.title}
        </T>
        <T size={12.5} color={colors.muted}>
          {`${trip.durationDays} ${trip.durationDays === 1 ? 'day' : 'days'} · ${GROUPS[trip.group]} · ${SEASONS[trip.season]}${trip.authorDisplay ? ` · by ${trip.authorDisplay}` : ''}`}
        </T>
      </View>
      <T w="b8" size={13} color={colors.ink}>
        {costLine(trip)}
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <VoteButtons id={`community-${trip.id}`} score={seedScore(trip.id)} compact />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: tint(colors.marigold, 0.1) }}>
          <Icon name="people" color={colors.marigold} size={12} />
          <T w="b8" size={11} color={colors.marigold}>
            {`${trip.followers} following · ${trip.clones} used`}
          </T>
        </View>
      </View>
    </Pressable>
  );
}
