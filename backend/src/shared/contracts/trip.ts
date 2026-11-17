import { z } from 'zod';
import { MapPoint } from './journey.js';

export const IST_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?\+05:30$/;
export const IstDateTime = z.string().regex(IST_ISO, 'Use an ISO time with the +05:30 offset, like 2026-11-20T10:00:00+05:30');

export const TripEvent = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(120),
  at: IstDateTime,
  place: MapPoint,
  placeText: z.string().trim().min(2).max(200),
});
export type TripEvent = z.infer<typeof TripEvent>;

export const TripEventInput = TripEvent.pick({ label: true, at: true, placeText: true });
export type TripEventInput = z.infer<typeof TripEventInput>;

export const MAX_TRIP_EVENTS = 10;

export const TripDraft = z.object({
  origin: z.string().trim().min(2),
  destination: z.string().trim().min(2),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  deadline: z.string().datetime({ offset: true }).nullable().default(null),
  deadlineLabel: z.string().nullable().default(null),
  travellers: z.number().int().min(1).max(12).default(1),
  budgetPerPerson: z.number().int().positive().nullable().default(null),
  purpose: z.enum(['business', 'leisure']).default('leisure'),
  title: z.string().trim().min(1).max(200).optional(),
  events: z.array(TripEventInput).max(MAX_TRIP_EVENTS).optional(),
});
export type TripDraft = z.infer<typeof TripDraft>;

export const TripCreateBody = TripDraft.extend({ origin: TripDraft.shape.origin.optional() });
export type TripCreateBody = z.infer<typeof TripCreateBody>;

export interface City {
  name: string;
  aliases: string[];
  state: string;
  lat: number;
  lng: number;
  station: { code: string; name: string } | null;
  airport: { iata: string; name: string; distanceKm: number } | null;
  metro: boolean;
}
