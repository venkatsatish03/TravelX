import { useCallback, useMemo, useRef } from 'react';
import { ActivityIndicator, Platform, Pressable, Share, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import MapView, { Marker } from 'react-native-maps';
import type { TravelMapTrip } from '../api/client';
import { dayOf } from '../lib/journeyText';
import { useTripLifecycle } from '../store/tripLifecycle';
import { colors } from '../theme';
import { Icon } from './Icon';
import { T } from './T';

export interface TravelPin {
  key: string;
  name: string;
  lat: number;
  lng: number;
  title: string;
  completedAt: string;
}

/** One pin per destination of each finished trip. */
export function pinsOf(trips: TravelMapTrip[]): TravelPin[] {
  return trips.flatMap((t) => t.destinations.map((d, i) => ({ key: `${t.tripId}-${i}`, name: d.name, lat: d.lat, lng: d.lng, title: t.title, completedAt: t.completedAt })));
}

/** Header stats: finished trips, and unique destination names across them. */
export function travelStats(trips: TravelMapTrip[]): { trips: number; places: number } {
  return { trips: trips.length, places: new Set(trips.flatMap((t) => t.destinations.map((d) => d.name.trim().toLowerCase()))).size };
}

export function statsLine(trips: number, places: number): string {
  return `${trips} ${trips === 1 ? 'trip' : 'trips'} · ${places} ${places === 1 ? 'place' : 'places'}`;
}

const listOf = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** "I've travelled to Goa, New Delhi and Bali with Tavira 🌍 (3 trips · 4 places)" */
export function shareText(trips: TravelMapTrip[]): string {
  const seen = new Map<string, string>();
  for (const d of trips.flatMap((t) => t.destinations)) {
    const key = d.name.trim().toLowerCase();
    if (key && !seen.has(key)) seen.set(key, d.name.trim());
  }
  const stats = travelStats(trips);
  return `I've travelled to ${listOf([...seen.values()])} with Tavira 🌍 (${statsLine(stats.trips, stats.places)})`;
}

function regionFor(pins: TravelPin[]) {
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(2, (maxLat - minLat) * 1.5),
    longitudeDelta: Math.max(2, (maxLng - minLng) * 1.5),
  };
}

export function TravelMapCard() {
  const trips = useTripLifecycle((s) => s.travelMap);
  const map = useRef<MapView>(null);

  useFocusEffect(
    useCallback(() => {
      void useTripLifecycle.getState().loadTravelMap();
    }, []),
  );

  const pins = useMemo(() => pinsOf(trips ?? []), [trips]);
  const stats = travelStats(trips ?? []);
  const fit = () => {
    if (pins.length < 2) return;
    map.current?.fitToCoordinates(
      pins.map((p) => ({ latitude: p.lat, longitude: p.lng })),
      { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: false },
    );
  };

  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
      <View style={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="compass" color={colors.marigold} size={18} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="b8" size={15} color={colors.ink} numberOfLines={1}>
            My travel map
          </T>
          <T size={12} color={colors.muted} numberOfLines={1}>
            {trips === null ? 'Loading your trips…' : statsLine(stats.trips, stats.places)}
          </T>
        </View>
        {trips && pins.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share my travel map"
            hitSlop={6}
            onPress={() => void Share.share({ message: shareText(trips) }).catch(() => undefined)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: pressed ? colors.surface2 : colors.surface })}
          >
            <Icon name="share" color={colors.marigold} size={13} />
            <T w="b8" size={12} color={colors.marigold}>
              Share
            </T>
          </Pressable>
        ) : null}
      </View>
      {trips === null ? (
        <ActivityIndicator color={colors.marigold} style={{ marginBottom: 20 }} />
      ) : !pins.length ? (
        <View style={{ height: 120, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2, paddingHorizontal: 24 }}>
          <T size={12.5} color={colors.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
            Finish a trip to see it on your map
          </T>
        </View>
      ) : (
        <View style={{ height: 220 }}>
          <MapView
            ref={map}
            key={pins.map((p) => p.key).join(',')}
            style={{ width: '100%', height: '100%' }}
            initialRegion={regionFor(pins)}
            onMapReady={fit}
            mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
            rotateEnabled={false}
            pitchEnabled={false}
            showsCompass={false}
            showsPointsOfInterests={false}
            toolbarEnabled={false}
          >
            {pins.map((p) => (
              <Marker key={p.key} coordinate={{ latitude: p.lat, longitude: p.lng }} title={p.title} description={`${p.name} · ${dayOf(p.completedAt)}`} pinColor={colors.marigold} />
            ))}
          </MapView>
        </View>
      )}
    </View>
  );
}
