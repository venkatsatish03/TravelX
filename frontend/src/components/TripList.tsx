import { useCallback, useMemo, useRef } from 'react';
import { ActivityIndicator, Alert, Animated, PanResponder, Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import type { TripListItem } from '../api/client';
import { dayOf } from '../lib/journeyText';
import { openSpeak } from '../lib/openSpeak';
import { useFamilyStore } from '../store/family';
import { isDraft, tripName, type TripPlan } from '../lib/tripPick';
import { colors, tint } from '../theme';
import { Avatar, ownerTripLabel } from './Avatar';
import { Icon } from './Icon';
import { PrimaryButton } from './PrimaryButton';
import { T } from './T';
import { openTripMenu } from './trips/tripMenu';
import { useTripLifecycle } from '../store/tripLifecycle';

const ACTION_W = 92;

/** Swipe left to reveal Delete (owner) or Leave (everyone else). */
function SwipeRow({ children, label, onAction }: { children: React.ReactNode; label: string; onAction: () => void }) {
  const x = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const settle = (to: number) => {
    open.current = to !== 0;
    Animated.spring(x, { toValue: to, useNativeDriver: true, bounciness: 0 }).start();
  };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderMove: (_, g) => x.setValue(Math.min(0, Math.max(-ACTION_W - 20, g.dx + (open.current ? -ACTION_W : 0)))),
        onPanResponderRelease: (_, g) => settle(g.dx + (open.current ? -ACTION_W : 0) < -ACTION_W / 2 ? -ACTION_W : 0),
        onPanResponderTerminate: () => settle(open.current ? -ACTION_W : 0),
      }),
    [x],
  );
  return (
    <View style={{ borderRadius: 20, overflow: 'hidden' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          settle(0);
          onAction();
        }}
        style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: ACTION_W, backgroundColor: colors.coral, alignItems: 'center', justifyContent: 'center', gap: 4 }}
      >
        <Icon name="trash" color={colors.onCoral} size={18} />
        <T w="b8" size={12} color={colors.onCoral}>
          {label}
        </T>
      </Pressable>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...responder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const finishedOn = (iso: string | null | undefined) => (iso ? `Finished ${dayOf(iso)}` : 'Finished');

export function openTrip(trip: TripListItem) {
  const tripId = trip.slug ?? trip.id;
  if (trip.role === 'circle') router.push({ pathname: '/family-journey', params: { tripId: trip.id } });
  else router.push({ pathname: '/journey/[tripId]', params: { tripId } });
}

function TripCard({ trip, plan }: { trip: TripListItem; plan: TripPlan | undefined }) {
  const circle = trip.role === 'circle';
  const name = tripName(trip, plan);
  const draft = plan?.ready === false;
  const finished = trip.status === 'completed';
  const owner = trip.isOwner !== false && !circle;
  const destination = (plan?.ready ? plan.destination : null) ?? trip.destination ?? null;
  const act = () => {
    if (owner) return void useTripLifecycle.getState().askDelete(trip, { destination, draft });
    Alert.alert('Leave this trip?', 'You’ll stop following it and lose access.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void useTripLifecycle.getState().leave(trip) },
    ]);
  };
  return (
    <SwipeRow label={owner ? 'Delete' : 'Leave'} onAction={act}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}`}
      onPress={() => openTrip(trip)}
      style={({ pressed }) => ({
        backgroundColor: pressed ? colors.surface2 : colors.surface,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: colors.line,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
      })}
    >
      {circle && trip.ownerName ? (
        <Avatar name={trip.ownerName} size={42} />
      ) : (
      <View style={{ width: 42, height: 42, borderRadius: 21, flexShrink: 0, backgroundColor: tint(colors.marigold, 0.12), alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={finished ? 'check' : circle ? 'people' : 'ticket'} color={finished ? colors.mint : colors.marigold} size={18} strokeWidth={finished ? 2.5 : 2} />
      </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        {circle && trip.ownerName ? (
          <T w="b8" size={11} color={colors.marigold} numberOfLines={1}>
            {ownerTripLabel(trip.ownerName)}
          </T>
        ) : null}
        <T w="b8" size={15} color={colors.ink} numberOfLines={2}>
          {name}
        </T>
        <T size={12} color={colors.muted} numberOfLines={1}>
          {draft
            ? 'Draft, not planned'
            : finished
              ? `✓ ${finishedOn(trip.completedAt)} · ${circle ? 'Followed' : 'Your trip'}`
              : `${plan?.ready ? dayOf(plan.startAt) : trip.startDate ? dayOf(trip.startDate) : 'No date yet'} · ${circle ? 'Following' : 'Your trip'}`}
        </T>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More options for ${name}`}
        hitSlop={8}
        onPress={() => openTripMenu(trip, { name, destination, draft })}
        style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}
      >
        <T w="b8" size={18} color={colors.muted}>
          ⋯
        </T>
      </Pressable>
    </Pressable>
    </SwipeRow>
  );
}

export function TripList() {
  const trips = useFamilyStore((s) => s.trips);
  const loading = useFamilyStore((s) => s.loading);
  const error = useFamilyStore((s) => s.error);

  useFocusEffect(
    useCallback(() => {
      void useFamilyStore.getState().load();
    }, []),
  );

  const plans = useFamilyStore((s) => s.plans);
  const finished = (t: TripListItem) => t.status === 'completed';
  const own = trips.filter((t) => t.role === 'traveller' && !isDraft(t, plans) && !finished(t));
  const followed = trips.filter((t) => t.role === 'circle' && !isDraft(t, plans) && !finished(t));
  const past = trips.filter(finished).sort((a, b) => Date.parse(b.completedAt ?? '') - Date.parse(a.completedAt ?? ''));
  const drafts = trips.filter((t) => isDraft(t, plans) && !finished(t));
  const clearDrafts = () =>
    Alert.alert(`Delete ${drafts.length === 1 ? 'this draft' : `all ${drafts.length} drafts`}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void useTripLifecycle.getState().clearDrafts() },
    ]);

  if (!trips.length) {
    if (loading) return <ActivityIndicator color={colors.marigold} style={{ marginTop: 24 }} />;
    return (
      <View style={{ backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 22, gap: 12, alignItems: 'center' }}>
        <Icon name="trips" color={colors.marigold} size={26} />
        <T w="d7" size={17} color={colors.ink} style={{ textAlign: 'center' }}>
          {error ? 'Couldn’t load your trips' : 'No trips yet'}
        </T>
        <T size={13} color={colors.muted} style={{ textAlign: 'center', lineHeight: 19 }}>
          {error ?? 'Tell Tavira where you’re going and it plans the whole journey, door to door.'}
        </T>
        {error ? (
          <PrimaryButton label="Try again" onPress={() => void useFamilyStore.getState().load()} />
        ) : (
          <PrimaryButton label="Plan a trip" onPress={() => openSpeak()} />
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 18 }}>
      {own.length ? (
        <View style={{ gap: 10 }}>
          <T w="b8" size={12} color={colors.muted} upper>
            Your trips
          </T>
          {own.map((t) => (
            <TripCard key={t.id} trip={t} plan={plans[t.id]} />
          ))}
        </View>
      ) : null}
      {followed.length ? (
        <View style={{ gap: 10 }}>
          <T w="b8" size={12} color={colors.muted} upper>
            Trips you follow
          </T>
          {followed.map((t) => (
            <TripCard key={t.id} trip={t} plan={plans[t.id]} />
          ))}
        </View>
      ) : null}
      {past.length ? (
        <View style={{ gap: 10 }}>
          <T w="b8" size={12} color={colors.muted} upper>
            Past trips
          </T>
          {past.map((t) => (
            <TripCard key={t.id} trip={t} plan={plans[t.id]} />
          ))}
        </View>
      ) : null}
      {drafts.length ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <T w="b8" size={12} color={colors.muted} upper>
              Drafts
            </T>
            {drafts.some((t) => t.role === 'traveller') ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear all drafts" hitSlop={8} onPress={clearDrafts}>
                <T w="b8" size={12} color={colors.marigold}>
                  Clear all drafts
                </T>
              </Pressable>
            ) : null}
          </View>
          {drafts.map((t) => (
            <TripCard key={t.id} trip={t} plan={plans[t.id]} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
