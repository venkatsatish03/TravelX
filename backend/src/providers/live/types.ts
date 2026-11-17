import type { TransportOption } from '../../shared/contracts/tools.js';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Place extends LatLng {
  name: string;
  formatted: string;
  city: string;
  district?: string;
  state: string;
  placeId: string;
  /** Name the rail lookup searches when the main station is not named after the city (Goa → Madgaon). */
  stationQuery?: string;
  /** Set when the typed name was swapped for a travel hub (state, region or city alias). */
  resolvedFrom?: ResolvedFrom;
  /** The country, for places outside India (unset for Indian places). */
  country?: string;
}

export interface ResolvedFrom {
  input: string;
  city: string;
  reason: 'region_hub' | 'city' | 'region_town' | 'country_hub' | 'access_hub';
  /** country_hub: the country's arrival cities to offer ("Which city in Vietnam?"). */
  options?: string[];
}

export interface LiveTransportOption extends TransportOption {
  fromCode: string;
  fromName: string;
  toCode: string;
  toName: string;
}

export interface StayOption {
  id: string;
  name: string;
  subtitle: string;
  amount: number;
  valueState: 'quote' | 'estimate';
  rating: number | null;
  tier: 'budget' | 'mid' | 'comfort';
  handoffUrl: string | null;
  lat?: number;
  lng?: number;
  retrievedAt: string;
}

export interface LocalFareOption {
  mode: 'cab' | 'auto';
  label: string;
  amount: number;
  durationMin: number;
  valueState: 'estimate';
}
