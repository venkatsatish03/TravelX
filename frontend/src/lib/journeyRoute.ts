import type { Journey } from '../api/types';
import type { LatLng } from './geo';

export function routeOf(journey: Pick<Journey, 'stages'> | null): LatLng[] {
  if (!journey) return [];
  const out: LatLng[] = [];
  const push = (p: { lat: number; lng: number } | undefined) => {
    if (!p) return;
    const last = out[out.length - 1];
    if (last && Math.abs(last.latitude - p.lat) < 1e-4 && Math.abs(last.longitude - p.lng) < 1e-4) return;
    out.push({ latitude: p.lat, longitude: p.lng });
  };
  [...journey.stages]
    .sort((a, b) => a.order - b.order)
    .forEach((s) => {
      push(s.from);
      push(s.to);
      if (s.kind === 'event') push(s.event?.place);
    });
  return out;
}
