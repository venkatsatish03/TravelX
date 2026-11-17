import { ActivityIndicator, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useTripJourney } from '../hooks/useTripJourney';
import { sortStages } from '../lib/journeyStages';
import { dayOf, headlineTotal, stageIcon, timeOf } from '../lib/journeyText';
import { openSpeak } from '../lib/openSpeak';
import { travellerTrip, useFamilyStore } from '../store/family';
import { bestTrip, isDraft, tripName } from '../lib/tripPick';
import { colors, formatINR, tint } from '../theme';
import { Icon } from './Icon';
import { T } from './T';
import { openTrip } from './TripList';
import { FinishPrompt } from './trips/FinishPrompt';
import { tripHasEnded } from '../store/tripLifecycle';

const sameDay = (a: string, b: string) => dayOf(a) === dayOf(b);

function Empty({ loading }: { loading: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Plan your first trip"
      onPress={() => openSpeak()}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 })}
    >
      <View style={{ width: 40, height: 40, borderRadius: 20, flexShrink: 0, backgroundColor: tint(colors.marigold, 0.12), alignItems: 'center', justifyContent: 'center' }}>
        {loading ? <ActivityIndicator color={colors.marigold} /> : <Icon name="ticket" color={colors.marigold} size={18} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T w="b8" size={14.5} color={colors.ink}>
          {loading ? 'Loading your trips…' : 'No trips yet'}
        </T>
        <T size={12} color={colors.muted} numberOfLines={2}>
          {loading ? ' ' : 'Say where you’re going and Tavira plans it door to door.'}
        </T>
      </View>
    </Pressable>
  );
}

export function HomeTripCard() {
  const trips = useFamilyStore((s) => s.trips);
  const selectedTripId = useFamilyStore((s) => s.selectedTripId);
  const loading = useFamilyStore((s) => s.loading);
  const plans = useFamilyStore((s) => s.plans);
  const planned = trips.filter((t) => !isDraft(t, plans) && t.status !== 'completed');
  const trip = bestTrip(planned, plans) ?? travellerTrip(planned, selectedTripId, plans) ?? null;
  const state = useTripJourney(trip ? (trip.slug ?? trip.id) : null);

  if (!trip) return <Empty loading={loading && !trips.length} />;

  const journey = state.journey;
  const stages = journey ? sortStages(journey.stages) : [];
  const now = Date.now();
  const next = stages.find((s) => new Date(s.endAt).getTime() > now && s.status !== 'done' && s.status !== 'took_other') ?? null;
  const total = journey ? headlineTotal(journey) : null;
  const name = tripName({ ...trip, title: journey?.title ?? trip.title }, plans[trip.id]);
  const dates = journey
    ? sameDay(journey.totals.startAt, journey.totals.endAt)
      ? dayOf(journey.totals.startAt)
      : `${dayOf(journey.totals.startAt)} – ${dayOf(journey.totals.endAt)}`
    : trip.startDate
      ? dayOf(trip.startDate)
      : '';

  // Ask about the most recently ended trip the user hasn't finished, even if Home shows an upcoming one.
  const ended = planned
    .filter((t) => t.role === 'traveller')
    .flatMap((t) => {
      const p = plans[t.id];
      return p?.ready && tripHasEnded(p.endAt) ? [{ t, p }] : [];
    })
    .sort((a, b) => Date.parse(b.p.endAt) - Date.parse(a.p.endAt))[0];

  return (
    <View style={{ gap: 12 }}>
    {ended ? <FinishPrompt trip={ended.t} endAt={ended.p.endAt} destination={ended.p.destination ?? ended.t.destination ?? null} /> : null}
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}`}
      onPress={() => openTrip(trip)}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 18, gap: 14 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <T w="b8" size={11} color={colors.marigold} upper numberOfLines={1}>
            {trip.role === 'circle' ? 'Trip you follow' : 'Your trip'}
          </T>
          <T w="d7" size={18} color={colors.ink} numberOfLines={2}>
            {name}
          </T>
          {dates ? (
            <T size={12.5} color={colors.muted} numberOfLines={1}>
              {dates}
            </T>
          ) : null}
        </View>
        {total && trip.role !== 'circle' ? (
          <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
            <T size={10.5} color={colors.muted} upper w="b7" numberOfLines={1}>
              {total.label}
            </T>
            <T w="d8" size={18} color={colors.ink} numberOfLines={1}>
              {formatINR(total.amount)}
            </T>
          </View>
        ) : null}
      </View>

      {journey ? (
        next ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface2, borderRadius: 16, padding: 12 }}>
            <Icon name={stageIcon(next)} color={colors.ink} size={16} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="b7" size={11} color={colors.muted} upper numberOfLines={1}>
                {`Next · ${dayOf(next.startAt)} ${timeOf(next.startAt)}`}
              </T>
              <T w="b8" size={13.5} color={colors.ink} numberOfLines={1}>
                {next.title}
              </T>
            </View>
            <Icon name="chevron" color={colors.muted} size={14} />
          </View>
        ) : (
          <T size={12.5} color={colors.muted}>
            This journey is over.
          </T>
        )
      ) : state.error && !state.loading ? (
        <T size={12.5} color={colors.muted}>
          {state.error}
        </T>
      ) : (
        <ActivityIndicator color={colors.marigold} />
      )}
    </Pressable>
    </View>
  );
}
