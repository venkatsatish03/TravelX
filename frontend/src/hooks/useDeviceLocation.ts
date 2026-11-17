import { useEffect, useState } from 'react';
import * as Location from 'expo-location';

export interface DeviceLocation {
  latitude: number;
  longitude: number;
}

export type LocationPermissionState = 'granted' | 'denied' | 'unknown';

export interface UseDeviceLocationResult {
  position: DeviceLocation | null;
  permission: LocationPermissionState;
  error: string | null;
}

export function useDeviceLocation(): UseDeviceLocationResult {
  const [position, setPosition] = useState<DeviceLocation | null>(null);
  const [permission, setPermission] = useState<LocationPermissionState>('unknown');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let active = true;

    async function start() {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (!active) return;
        if (status !== 'granted') {
          setPermission('denied');
          return;
        }
        setPermission('granted');

        const initial = await Location.getLastKnownPositionAsync().catch(() => null);
        if (active && initial?.coords) {
          setPosition({
            latitude: initial.coords.latitude,
            longitude: initial.coords.longitude,
          });
        }

        sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 10,
            timeInterval: 5000,
          },
          (loc) => {
            if (active && loc?.coords) {
              setPosition({
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
              });
            }
          }
        );
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : 'Failed to obtain location');
        }
      }
    }

    start();

    return () => {
      active = false;
      sub?.remove();
    };
  }, []);

  return { position, permission, error };
}

