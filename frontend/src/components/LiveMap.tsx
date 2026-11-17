import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import type { LatLng } from '../lib/geo';
import type { FamilyTrip } from '../store/family';
import { colors } from '../theme';
import { T } from './T';

interface Props {
  userLocation: LatLng | null;
  stopLocation: LatLng | null;
  stopTitle?: string;
  height: number;
  width: number;
  familyMembers?: FamilyTrip[];
  activeMemberId?: string | null;
  onSelectMember?: (member: FamilyTrip) => void;
  /** The focused traveller's recent trail (GET /locations/trail), oldest first. */
  trail?: LatLng[];
  /** The journey's stage points, shown when no location arrives (or location is off). */
  route?: LatLng[];
  /** True when the device location can't arrive (permission off): skip the wait. */
  locationOff?: boolean;
}

const LOCATION_WAIT_MS = 5000;

const darkMapStyle = [
  { elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7C7469' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#1C1917' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FAF6EF' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#EAE1D2' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#F8F1EB' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#E5D3C5' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#F2ECE0' }] },
];

function calculateRegion(
  user: LatLng | null,
  stop: LatLng | null,
  activeMember?: FamilyTrip | null,
  members?: FamilyTrip[],
  extra: LatLng[] = [],
) {
  if (activeMember && activeMember.coords) {
    return {
      latitude: activeMember.coords.latitude,
      longitude: activeMember.coords.longitude,
      latitudeDelta: 0.04,
      longitudeDelta: 0.04,
    };
  }

  const allPoints: LatLng[] = [];
  if (user) allPoints.push(user);
  if (stop) allPoints.push(stop);
  allPoints.push(...extra);
  if (members && members.length > 0) {
    members.forEach((m) => {
      if (m.coords) allPoints.push(m.coords);
    });
  }

  if (allPoints.length >= 2) {
    let minLat = allPoints[0].latitude;
    let maxLat = allPoints[0].latitude;
    let minLon = allPoints[0].longitude;
    let maxLon = allPoints[0].longitude;

    allPoints.forEach((p) => {
      if (p.latitude < minLat) minLat = p.latitude;
      if (p.latitude > maxLat) maxLat = p.latitude;
      if (p.longitude < minLon) minLon = p.longitude;
      if (p.longitude > maxLon) maxLon = p.longitude;
    });

    const latDelta = Math.max(0.04, (maxLat - minLat) * 1.5);
    const lonDelta = Math.max(0.04, (maxLon - minLon) * 1.5);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLon + maxLon) / 2,
      latitudeDelta: Math.min(latDelta, 8.0),
      longitudeDelta: Math.min(lonDelta, 8.0),
    };
  }

  const single = allPoints[0];
  if (single) {
    return {
      latitude: single.latitude,
      longitude: single.longitude,
      latitudeDelta: 0.05,
      longitudeDelta: 0.05,
    };
  }
  return null;
}

export function LiveMap({
  userLocation,
  stopLocation,
  stopTitle,
  height,
  width,
  familyMembers = [],
  activeMemberId,
  onSelectMember,
  trail = [],
  route = [],
  locationOff = false,
}: Props) {
  const mapRef = useRef<MapView | null>(null);
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setWaited(true), LOCATION_WAIT_MS);
    return () => clearTimeout(t);
  }, []);

  const activeMember = familyMembers.find((m) => m.id === activeMemberId) || null;
  const live = calculateRegion(userLocation, stopLocation, activeMember, familyMembers);
  const gaveUp = waited || locationOff;
  const showRoute = gaveUp && route.length > 0 && !userLocation && familyMembers.length === 0;
  const region = live ?? (showRoute ? calculateRegion(null, null, null, [], route) : null);

  useEffect(() => {
    if (activeMember && activeMember.coords && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: activeMember.coords.latitude,
          longitude: activeMember.coords.longitude,
          latitudeDelta: 0.035,
          longitudeDelta: 0.035,
        },
        500
      );
    }
  }, [activeMemberId]);

  if (Platform.OS === 'web') {
    return (
      <View
        style={{
          width,
          height,
          backgroundColor: '#FAF6EF',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          gap: 8,
          borderWidth: 1,
          borderColor: colors.line,
        }}
      >
        <T w="b7" size={14} color={colors.ink} numberOfLines={1} style={{ textAlign: 'center' }}>
          📍 Live Group Tracking Active
        </T>
        <T size={12} color={colors.inkMuted} style={{ textAlign: 'center' }}>
          Showing {familyMembers.length} shared locations from your family circle.
        </T>
      </View>
    );
  }

  if (!region) {
    return (
      <View style={{ width, height, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        {gaveUp ? null : <ActivityIndicator color={colors.marigold} size="small" />}
        <T size={12} color={colors.muted}>{gaveUp ? 'No location shared yet' : 'Finding map position…'}</T>
      </View>
    );
  }

  return (
    <MapView
      ref={mapRef}
      style={{ width, height }}
      initialRegion={region}
      customMapStyle={darkMapStyle}
      rotateEnabled={false}
      pitchEnabled={false}
    >
      {/* Current User Marker */}
      {userLocation && (
        <Marker coordinate={userLocation} title="You are here" zIndex={40}>
          <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.marigold, borderWidth: 3.5, borderColor: colors.cream, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.3, shadowRadius: 3 }} />
        </Marker>
      )}

      {/* Next Stop Marker */}
      {stopLocation && (
        <Marker coordinate={stopLocation} title={stopTitle ?? 'Next stop'} zIndex={30}>
          <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: colors.mint, borderWidth: 3, borderColor: colors.cream }} />
        </Marker>
      )}

      {/* Polyline between user and next stop */}
      {userLocation && stopLocation && (
        <Polyline
          coordinates={[userLocation, stopLocation]}
          strokeColor={colors.marigold}
          strokeWidth={3}
          lineDashPattern={[6, 6]}
        />
      )}

      {showRoute && route.length >= 2 ? <Polyline coordinates={route} strokeColor={colors.marigold} strokeWidth={3} /> : null}
      {showRoute
        ? route.map((p, i) => (
            <Marker key={`route-${i}`} coordinate={p} zIndex={20}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: i === route.length - 1 ? colors.mint : colors.marigold, borderWidth: 2, borderColor: colors.white }} />
            </Marker>
          ))
        : null}

      {/* Focused traveller's trail */}
      {trail.length >= 2 && <Polyline coordinates={trail} strokeColor={colors.mint} strokeWidth={3} />}

      {/* Live Family & Group Members Markers on Map */}
      {familyMembers.map((m) => {
        const isSelected = activeMemberId === m.id;
        return (
          <Marker
            key={m.id}
            coordinate={m.coords}
            title={m.relation && m.relation !== m.travelerName ? `${m.travelerName} (${m.relation})` : m.travelerName}
            description={m.lastSeenAgo}
            onPress={() => onSelectMember?.(m)}
            zIndex={isSelected ? 60 : 35}
          >
            <View style={{ alignItems: 'center' }}>
              {/* Outer Pulsing Halo */}
              {m.isSosActive ? (
                <View
                  style={{
                    position: 'absolute',
                    width: 46,
                    height: 46,
                    borderRadius: 23,
                    backgroundColor: 'rgba(235, 87, 87, 0.45)',
                    borderWidth: 2,
                    borderColor: colors.coral,
                  }}
                />
              ) : isSelected ? (
                <View
                  style={{
                    position: 'absolute',
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: 'rgba(140, 83, 43, 0.45)',
                    borderWidth: 2,
                    borderColor: colors.marigold,
                  }}
                />
              ) : null}

              {/* Avatar Initial Bubble */}
              <View
                style={{
                  width: isSelected ? 34 : 30,
                  height: isSelected ? 34 : 30,
                  borderRadius: isSelected ? 17 : 15,
                  backgroundColor: m.avatarBg || colors.marigold,
                  borderWidth: 2.5,
                  borderColor: isSelected ? colors.marigold : colors.cream,
                  alignItems: 'center',
                  justifyContent: 'center',
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.35,
                  shadowRadius: 3,
                  elevation: 5,
                }}
              >
                <T w="b8" size={isSelected ? 12 : 10.5} color={colors.cream}>
                  {m.avatarInitials}
                </T>
              </View>

              {/* Name Tag */}
              <View
                style={{
                  backgroundColor: 'rgba(14, 42, 47, 0.95)',
                  borderRadius: 7,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  marginTop: 2,
                  borderWidth: 1,
                  borderColor: isSelected ? colors.marigold : colors.line,
                }}
              >
                <T w="b8" size={9.5} color={isSelected ? colors.marigold : colors.cream} numberOfLines={1} style={{ maxWidth: 96 }}>
                  {m.relation || m.travelerName.split(' ')[0]}
                </T>
              </View>
            </View>
          </Marker>
        );
      })}
    </MapView>
  );
}
