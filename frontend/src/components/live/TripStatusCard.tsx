import { ActivityIndicator, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import type { TripListItem } from '../../api/client';
import { isBoardable } from '../../lib/journeyStages';
import { stageIcon } from '../../lib/journeyText';
import { tripNow } from '../../lib/stageNow';
import { tripName } from '../../lib/tripPick';
import { useFamilyStore } from '../../store/family';
import { useTripJourneyState } from '../../store/journey';
import { colors, tint } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';
import { StageStatusChip } from '../journey/StageChips';
import { OfflineLabel } from '../journey/OfflineLabel';

export function TripStatusCard({ trip }: { trip: TripListItem }) {
  const state = useTripJourneyState(trip.id);
  const plan = useFamilyStore((s) => s.plans[trip.id]);
  const journey = state.journey;
  const now = journey ? tripNow(journey) : null;
  const open = () =>
    trip.role === 'circle'
      ? router.push({ pathname: '/family-journey', params: { tripId: trip.id } })
      : router.push({ pathname: '/journey/[tripId]', params: { tripId: trip.slug ?? trip.id } });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${tripName(trip, plan)}`}
      onPress={open}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T w="b8" size={11} color={colors.marigold} upper style={{ flex: 1 }}>
          {trip.role === 'circle' ? 'Trip you follow' : 'Your trip'}
        </T>
        <Icon name="chevron" color={colors.muted} size={15} />
      </View>
      <T w="d7" size={17} color={colors.ink} numberOfLines={2}>
        {tripName({ ...trip, title: journey?.title ?? trip.title }, plan)}
      </T>
      {state.offlineAt ? <OfflineLabel at={state.offlineAt} /> : null}
      {!journey ? (
        state.error ? (
          <T size={12.5} color={colors.coral}>
            {state.error}
          </T>
        ) : (
          <ActivityIndicator color={colors.marigold} />
        )
      ) : now?.stage ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: tint(colors.marigold, 0.12), alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={stageIcon(now.stage)} color={colors.marigold} size={18} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <T w="b8" size={14} color={colors.ink} numberOfLines={2}>
              {now.stage.title}
            </T>
            <T size={12} color={colors.muted}>
              {now.label}
            </T>
          </View>
          {isBoardable(now.stage) ? <StageStatusChip status={now.stage.status} /> : null}
        </View>
      ) : (
        <T size={13} color={colors.muted}>
          {now?.label}
        </T>
      )}
    </Pressable>
  );
}
