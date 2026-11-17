export interface LatLng {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_METRES = 6371000;

export function distanceMetres(a: LatLng, b: LatLng): number {
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const lat2 = (b.latitude * Math.PI) / 180;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(EARTH_RADIUS_METRES * c);
}

export function minutesToLeave(metres: number, speedKmh = 25): number {
  if (metres <= 0 || speedKmh <= 0) return 0;
  return Math.max(1, Math.round((metres * 60) / (speedKmh * 1000)));
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${metres} m`;
  const km = (metres / 1000).toFixed(1);
  return `${km} km`;
}

export function cleanStopName(raw: string): string {
  let s = raw;
  if (s.includes('→')) s = s.split('→')[1];
  s = s.replace(/^(Cab|Auto|Metro|Train|Bus|Shared cab|Drive|Ride|Walk)\s+to\s+/i, '');
  s = s.replace(/,\s*(not booked|booked|quote|estimate).*$/i, '');
  return s.trim();
}
