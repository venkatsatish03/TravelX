import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, ownerTripLabel } from '../src/components/Avatar';
import { Icon } from '../src/components/Icon';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { T } from '../src/components/T';
import { PresenceBadge } from '../src/components/live/PresenceBadge';
import { HealBanner } from '../src/components/journey/HealBanner';
import { OfflineLabel } from '../src/components/journey/OfflineLabel';
import { BookingChip, StageStatusChip } from '../src/components/journey/StageChips';
import { useTripJourney } from '../src/hooks/useTripJourney';
import { isBookable, isBoardable, sortStages } from '../src/lib/journeyStages';
import { dayOf, stageIcon, timeOf } from '../src/lib/journeyText';
import { useFamilyStore } from '../src/store/family';
import { useJourneyStore } from '../src/store/journey';
import { colors } from '../src/theme';

const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default function FamilyJourneyScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tripId?: string; preview?: string }>();
  const following = useFamilyStore((s) => s.following);
  const tripId = param(params.tripId) ?? following[0]?.trip.id ?? null;
  const preview = param(params.preview) === '1';
  const state = useTripJourney(tripId);
  const journey = state.journey;
  const stages = journey ? sortStages(journey.stages) : [];
  const listItem = useFamilyStore((s) => s.trips.find((t) => t.id === tripId || t.slug === tripId));
  const finished = listItem?.status === 'completed';
  // Deleted by the owner (trip.deleted): the trip left the store, so leave this screen.
  const known = useFamilyStore((s) => s.trips.length > 0);
  useEffect(() => {
    if (tripId && known && !listItem && !preview) router.canGoBack() ? router.back() : router.replace('/(tabs)/live');
  }, [tripId, known, listItem, preview]);
  const travellerEntry = following.find((f) => f.trip.id === tripId)?.circle?.travellers[0];
  const traveller = travellerEntry?.name;
  const ownerName = preview ? null : listItem?.ownerName ?? null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 40, gap: 14 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/live'))}
          style={{ width: 40, height: 40, borderRadius: 20, flexShrink: 0, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="back" color={colors.ink} size={18} />
        </Pressable>
        {ownerName ? <Avatar name={ownerName} size={40} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="b8" size={11} color={colors.marigold} upper numberOfLines={1}>
            {preview ? 'What your circle sees' : ownerName ? ownerTripLabel(ownerName) : traveller ? `Following ${traveller}` : 'Circle view'}
          </T>
          <T w="d7" size={18} color={colors.ink} numberOfLines={1}>
            {journey?.title ?? 'Journey'}
          </T>
          {!preview && tripId && travellerEntry && !finished ? <PresenceBadge tripId={tripId} userId={travellerEntry.userId} name={travellerEntry.name} fallback={travellerEntry.presence} /> : null}
        </View>
      </View>

      {!tripId ? (
        <T size={13} color={colors.muted}>
          You aren’t following a trip yet. Ask the traveller for their invite code.
        </T>
      ) : !journey ? (
        state.error && !state.loading ? (
          <View style={{ gap: 12 }}>
            <T size={14} color={colors.coral}>
              {state.error}
            </T>
            <PrimaryButton label="Try again" onPress={() => void state.reload()} />
          </View>
        ) : (
          <ActivityIndicator color={colors.marigold} size="large" />
        )
      ) : (
        <>
          {state.offlineAt ? <OfflineLabel at={state.offlineAt} /> : null}
          {finished ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.mint, padding: 12 }}>
              <Icon name="check" color={colors.mint} size={16} strokeWidth={2.5} />
              <T w="b8" size={13.5} color={colors.ink} style={{ flex: 1 }}>
                {`Trip finished${listItem?.completedAt ? ` · ${dayOf(listItem.completedAt)}` : ''}`}
              </T>
            </View>
          ) : (
            <T size={12.5} color={colors.muted}>
              Read-only. Updates appear here as the journey changes.
            </T>
          )}

          {state.notice && <HealBanner notice={state.notice} onDismiss={() => tripId && useJourneyStore.getState().setNotice(tripId, null)} />}

          <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line }}>
            {stages.map((stage, index) => {
              const newDay = index === 0 || dayOf(stage.startAt) !== dayOf(stages[index - 1]!.startAt);
              const bookable = isBookable(stage);
              const boardable = isBoardable(stage);
              return (
                <View key={stage.id}>
                  {newDay ? (
                    <T w="b8" size={11.5} color={colors.muted} upper style={{ paddingHorizontal: 14, paddingTop: index === 0 ? 14 : 18, letterSpacing: 0.8 }}>
                      {dayOf(stage.startAt)}
                    </T>
                  ) : null}
                  <View style={{ flexDirection: 'row', gap: 12, padding: 14, borderTopWidth: index === 0 || newDay ? 0 : 1, borderTopColor: colors.line }}>
                    <T w="d8" size={13.5} color={colors.ink} style={{ width: 44, flexShrink: 0, paddingTop: 2 }} numberOfLines={1}>
                      {timeOf(stage.startAt)}
                    </T>
                    <View style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={stageIcon(stage)} color={colors.ink} size={16} strokeWidth={2} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                      <T w="b8" size={14} color={colors.ink} numberOfLines={2}>
                        {stage.title}
                      </T>
                      {(boardable || bookable) && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {boardable && <StageStatusChip status={stage.status} />}
                          {bookable && <BookingChip booking={state.bookings[stage.id]} />}
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}
