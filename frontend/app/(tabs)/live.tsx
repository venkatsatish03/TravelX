import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { tabBarSpace } from '../../src/components/TabBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TripListItem } from '../../src/api/client';
import { Icon } from '../../src/components/Icon';
import { LiveMap } from '../../src/components/LiveMap';
import { T } from '../../src/components/T';
import { CircleJourneyLink } from '../../src/components/journey/CircleJourneyLink';
import { CircleList } from '../../src/components/live/CircleList';
import { TripStatusCard } from '../../src/components/live/TripStatusCard';
import { useDeviceLocation } from '../../src/hooks/useDeviceLocation';
import { useTripJourney } from '../../src/hooks/useTripJourney';
import { useTripLocation } from '../../src/hooks/useTripLocation';
import { LiveSharingToggle } from '../../src/components/LiveSharingToggle';
import { toneColor, useTravellerStatus } from '../../src/components/live/PresenceBadge';
import { initialsOf, type FamilyTrip } from '../../src/store/family';
import { useTripSharing } from '../../src/store/sharing';
import { inviteFromContact } from '../../src/lib/circleInvite';
import { routeOf } from '../../src/lib/journeyRoute';
import { bestTrip, isDraft, tripName, type TripPlans } from '../../src/lib/tripPick';
import { useTripJourneyState } from '../../src/store/journey';
import { travellerTrip, useFamilyStore } from '../../src/store/family';
import { useLiveStore } from '../../src/store/liveSync';
import { useOnboardingStore } from '../../src/store/onboarding';
import { colors, fonts, tint } from '../../src/theme';
import { KeyboardScroll } from '../../src/components/KeyboardScroll';

const MAP_HEIGHT = 300;
const EMPTY: never[] = [];

function TripChips({ trips, plans, selected, onSelect }: { trips: TripListItem[]; plans: TripPlans; selected: string | null; onSelect: (id: string) => void }) {
  if (trips.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {trips.map((t) => {
        const on = t.id === selected;
        return (
          <Pressable
            key={t.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={tripName(t, plans[t.id])}
            onPress={() => onSelect(t.id)}
            style={{ height: 34, maxWidth: 260, paddingHorizontal: 14, borderRadius: 17, justifyContent: 'center', borderWidth: 1, borderColor: on ? colors.selectedLine : colors.line, backgroundColor: on ? tint(colors.marigold, 0.1) : colors.surface }}
          >
            <T w="b8" size={12} color={on ? colors.marigold : colors.inkMuted} numberOfLines={1}>
              {t.role === 'circle' ? `Following · ${tripName(t, plans[t.id])}` : tripName(t, plans[t.id])}
            </T>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function JoinWithCode() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const join = async () => {
    if (code.length !== 8 || busy) {
      setFeedback({ ok: false, text: 'Enter the 8-character code from the invite' });
      return;
    }
    setBusy(true);
    const res = await useFamilyStore.getState().join(code);
    setBusy(false);
    if (res.ok) setCode('');
    setFeedback(res.ok ? { ok: true, text: `You're following ${res.tripTitle}` } : { ok: false, text: res.message });
  };
  return (
    <View style={{ gap: 8 }}>
      <T w="b8" size={11.5} color={colors.muted} upper>
        Follow someone’s trip
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
          placeholder="8-character invite code"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel="Invite code"
          style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, paddingHorizontal: 14, color: colors.ink, fontFamily: fonts.b7, fontSize: 13.5, letterSpacing: 1 }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Join"
          disabled={busy}
          onPress={() => void join()}
          style={({ pressed }) => ({ height: 44, paddingHorizontal: 18, borderRadius: 14, justifyContent: 'center', flexShrink: 0, backgroundColor: pressed ? colors.darkBrown : colors.marigold })}
        >
          <T w="b8" size={13} color={colors.onMarigold} numberOfLines={1}>
            {busy ? 'Joining…' : 'Join'}
          </T>
        </Pressable>
      </View>
      {feedback ? (
        <T size={12} color={feedback.ok ? colors.mint : colors.coral}>
          {feedback.text}
        </T>
      ) : null}
    </View>
  );
}

function SosButton({ tripId, position }: { tripId: string; position: { latitude: number; longitude: number } | null }) {
  const send = async () => {
    const res = await useLiveStore.getState().checkIn(tripId, 'sos', position ? { lat: position.latitude, lng: position.longitude } : null);
    const text =
      res === 'sent' ? 'Your circle was alerted.' : res === 'queued' ? 'You’re offline. The alert is sent as soon as you reconnect.' : 'The alert couldn’t be sent.';
    Alert.alert('SOS', `${text}\n\nCall 112 for emergency services.`, [
      { text: 'Close', style: 'cancel' },
      { text: 'Call 112', style: 'destructive', onPress: () => void Linking.openURL('tel:112').catch(() => undefined) },
    ]);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Send SOS to your circle"
      onPress={() =>
        Alert.alert('Send SOS?', 'Your circle gets an alert with your location, and Tavira texts them.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Send SOS', style: 'destructive', onPress: () => void send() },
        ])
      }
      style={({ pressed }) => ({ height: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, borderWidth: 1.5, borderColor: colors.coral, backgroundColor: pressed ? colors.warnBg : colors.surface })}
    >
      <Icon name="warn" color={colors.coral} size={16} strokeWidth={2.4} />
      <T w="b8" size={13.5} color={colors.coral} numberOfLines={1} style={{ flexShrink: 1 }}>
        SOS to my circle
      </T>
    </Pressable>
  );
}

function TripPanel({ trip, position }: { trip: TripListItem; position: { latitude: number; longitude: number } | null }) {
  useTripJourney(trip.id);
  const myUserId = useOnboardingStore((s) => s.user?.id ?? null);
  const myEmail = useOnboardingStore((s) => s.user?.email ?? null);
  const ownCircle = useFamilyStore((s) => s.circle);
  const followed = useFamilyStore((s) => s.following.find((f) => f.trip.id === trip.id)?.circle ?? null);
  const sharing = useTripSharing(trip.id).view;
  const owner = trip.role === 'traveller';
  const circle = owner ? ownCircle : followed;
  const isSharer = owner && (!circle || circle.travellers[0]?.userId === myUserId);

  return (
    <View style={{ gap: 14 }}>
      <TripStatusCard trip={trip} />
      <View style={{ backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 12 }}>
        {isSharer ? <LiveSharingToggle tripId={trip.id} /> : null}
        <CircleList trip={trip} circle={circle} sharing={sharing} myUserId={myUserId} myEmail={myEmail} />
        {owner ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Invite family from contacts"
            onPress={() => void inviteFromContact()}
            style={({ pressed }) => ({ height: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 16, backgroundColor: pressed ? colors.darkBrown : colors.marigold })}
          >
            <Icon name="people" color={colors.onMarigold} size={15} />
            <T w="b8" size={13} color={colors.onMarigold} numberOfLines={1} style={{ flexShrink: 1 }}>
              Invite family from contacts
            </T>
          </Pressable>
        ) : null}
      </View>
      {owner ? <CircleJourneyLink tripId={trip.id} /> : null}
      {owner ? <SosButton tripId={trip.id} position={position} /> : null}
    </View>
  );
}

export default function LiveScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { position, permission } = useDeviceLocation();
  const allTrips = useFamilyStore((s) => s.trips);
  const plans = useFamilyStore((s) => s.plans);
  // Finished trips share no location or presence, so Live leaves them out.
  const trips = useMemo(() => allTrips.filter((t) => !isDraft(t, plans) && t.status !== 'completed'), [allTrips, plans]);
  const selectedOwn = useFamilyStore((s) => s.selectedTripId);
  const loading = useFamilyStore((s) => s.loading);
  const error = useFamilyStore((s) => s.error);
  const myUserId = useOnboardingStore((s) => s.user?.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [focusedPin, setFocusedPin] = useState<string | null>(null);

  const defaultTrip = bestTrip(trips, plans) ?? travellerTrip(trips, selectedOwn, plans) ?? null;
  const trip = trips.find((t) => t.id === picked) ?? defaultTrip;
  const title = trip ? tripName(trip, plans[trip.id]) : '';
  const journey = useTripJourneyState(trip?.id ?? null).journey;
  const offline = useTripJourneyState(trip?.id ?? null).offlineAt !== null;
  useTripLocation(trip?.id ?? null, trip?.role === 'traveller' ? journey : null, offline);
  const sharing = useTripSharing(trip?.id ?? null).view;
  const ownCircle = useFamilyStore((s) => s.circle);
  const following = useFamilyStore((s) => s.following);
  const sharerName = useMemo(() => {
    if (!trip || !sharing?.enabled) return '';
    const circle = trip.role === 'traveller' ? ownCircle : following.find((f) => f.trip.id === trip.id)?.circle;
    return circle?.travellers.find((t) => t.userId === sharing.userId)?.name ?? 'Traveller';
  }, [trip, sharing, ownCircle, following]);
  const sharerFallback = useMemo(() => {
    if (!trip || !sharing?.enabled) return null;
    const circle = trip.role === 'traveller' ? ownCircle : following.find((f) => f.trip.id === trip.id)?.circle;
    return circle?.travellers.find((t) => t.userId === sharing.userId)?.presence ?? null;
  }, [trip, sharing, ownCircle, following]);
  // Same status, same clock as the Travelling row: presence first, then the last location time.
  const sharerStatus = useTravellerStatus(trip?.id, sharing?.enabled ? sharing.userId : null, sharerName, sharerFallback);
  // Offline: keep the last point, labelled with presence and when the location was last updated.
  const ago = sharerStatus ? [sharerStatus.headline, sharerStatus.detail].filter(Boolean).join(' · ') : '';
  const pins = useMemo((): FamilyTrip[] => {
    if (!sharing?.enabled || !sharing.point || sharing.userId === myUserId) return [];
    return [
      {
        id: sharing.userId,
        travelerName: sharerName,
        relation: sharerName,
        avatarInitials: initialsOf(sharerName),
        avatarBg: colors.marigold,
        tripTitle: title,
        destination: title,
        status: 'Live Now',
        currentLocationName: title,
        coords: { latitude: sharing.point.lat, longitude: sharing.point.lng },
        lastSeenAgo: ago,
        phone: '',
        checkins: [],
      },
    ];
  }, [sharing, sharerName, ago, myUserId, title]);
  const route = useMemo(() => routeOf(journey), [journey]);

  useFocusEffect(
    useCallback(() => {
      void useFamilyStore.getState().load();
    }, []),
  );


  const circleTripId = travellerTrip(trips, selectedOwn, plans)?.id ?? null;
  useEffect(() => {
    if (trip?.role === 'traveller' && trip.id !== circleTripId) useFamilyStore.getState().setSelectedTrip(trip.id);
  }, [trip?.id, trip?.role, circleTripId]);

  const select = (id: string) => {
    setPicked(id);
    setFocusedPin(null);
    const t = trips.find((x) => x.id === id);
    if (t?.role === 'traveller' && t.id !== selectedOwn) useFamilyStore.getState().setSelectedTrip(t.id);
  };

  const shared = pins.length;
  const focused = pins.find((p) => p.id === focusedPin) ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ height: MAP_HEIGHT }}>
        <LiveMap
          userLocation={position}
          stopLocation={null}
          width={width}
          height={MAP_HEIGHT}
          familyMembers={pins}
          route={route}
          locationOff={permission === 'denied'}
          activeMemberId={focusedPin}
          onSelectMember={(m) => setFocusedPin(m.id)}
        />
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 38, backgroundColor: tint(colors.surface, 0.95), borderRadius: 16, paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.line }}>
          <T w="b8" size={12} color={colors.ink} numberOfLines={1}>
            {focused ? focused.travelerName : trip ? title : 'Live'}
          </T>
          <T w="b6" size={11} color={shared && sharerStatus ? toneColor(sharerStatus.tone) : colors.muted} numberOfLines={1}>
            {focused
              ? focused.lastSeenAgo
              : shared
                ? `${pins[0]!.travelerName} · ${pins[0]!.lastSeenAgo}`
                : route.length
                  ? 'No shared locations yet · showing the journey route'
                  : 'No shared locations yet'}
          </T>
        </View>
      </View>

      <KeyboardScroll
        containerStyle={{ marginTop: -26 }}
        style={{ flex: 1, backgroundColor: colors.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30 }}
        contentContainerStyle={{ paddingTop: 18, paddingHorizontal: 16, paddingBottom: tabBarSpace(insets.bottom), gap: 14 }}
        showsVerticalScrollIndicator={false}
      >
        <T w="d7" size={20} color={colors.ink}>
          Live
        </T>
        <TripChips trips={trips} plans={plans} selected={trip?.id ?? null} onSelect={select} />
        {trip ? (
          <TripPanel key={trip.id} trip={trip} position={position} />
        ) : (
          <View style={{ backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 20, gap: 8, alignItems: 'center' }}>
            <Icon name="people" color={colors.marigold} size={24} />
            <T w="b8" size={15} color={colors.ink} style={{ textAlign: 'center' }}>
              {loading ? 'Loading your trips…' : error ? 'Couldn’t load your trips' : 'No trips yet'}
            </T>
            <T size={12.5} color={colors.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
              {error ?? 'Plan a trip to invite your family circle, or follow someone’s trip with their code.'}
            </T>
          </View>
        )}
        <View style={{ backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16 }}>
          <JoinWithCode />
        </View>
      </KeyboardScroll>
    </View>
  );
}
