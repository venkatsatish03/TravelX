import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import type { LatLng } from '../lib/geo';

const cache = new Map<string, LatLng | null>();

export interface UseStopCoordinatesResult {
  coords: LatLng | null;
  loading: boolean;
}

export function useStopCoordinates(name: string | null | undefined): UseStopCoordinatesResult {
  const trimmed = name?.trim();
  const [coords, setCoords] = useState<LatLng | null>(() => (trimmed ? (cache.get(trimmed) ?? null) : null));
  const [loading, setLoading] = useState<boolean>(() => Boolean(trimmed && !cache.has(trimmed)));

  useEffect(() => {
    if (!trimmed) {
      setCoords(null);
      setLoading(false);
      return;
    }

    if (cache.has(trimmed)) {
      setCoords(cache.get(trimmed) ?? null);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);

    Location.geocodeAsync(trimmed)
      .then((results) => {
        const first = results[0];
        const next = first ? { latitude: first.latitude, longitude: first.longitude } : null;
        cache.set(trimmed, next);
        if (active) {
          setCoords(next);
          setLoading(false);
        }
      })
      .catch(() => {
        cache.set(trimmed, null);
        if (active) {
          setCoords(null);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [trimmed]);

  return { coords, loading };
}

