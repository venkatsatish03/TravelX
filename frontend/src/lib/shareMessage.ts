import type { LatLng } from './geo';

export interface ShareMessageParams {
  tripTitle: string;
  stopName?: string | null;
  position?: LatLng | null;
}

export function buildShareMessage({ tripTitle, stopName, position }: ShareMessageParams): string {
  const parts: string[] = [`Tavira: ${tripTitle}.`];
  if (stopName) {
    parts.push(`I'm heading to ${stopName}.`);
  }
  if (position) {
    parts.push(`My location: https://maps.google.com/?q=${position.latitude},${position.longitude}`);
  }
  return parts.join(' ');
}

