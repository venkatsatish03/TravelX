import { z } from 'zod';
import { MapPoint } from './journey.js';

export const Season = z.enum(['winter', 'summer', 'monsoon', 'post_monsoon']);
export type Season = z.infer<typeof Season>;

export const CommunityGroup = z.enum(['solo', 'pair', 'family', 'group']);
export type CommunityGroup = z.infer<typeof CommunityGroup>;

export const Experience = z.enum(['travelled', 'planned']);
export type Experience = z.infer<typeof Experience>;

export const AuthorDisplay = z.string().min(1).max(60).nullable();
export type AuthorDisplay = z.infer<typeof AuthorDisplay>;

export const ItineraryLeg = z.object({
  kind: z.enum(['road', 'train', 'flight', 'stay']),
  title: z.string(),
  subtitle: z.string(),
  amount: z.number().int().nonnegative().nullable(),
  from: MapPoint.optional(),
  to: MapPoint.optional(),
});
export type ItineraryLeg = z.infer<typeof ItineraryLeg>;

export const CommunityCosts = z.object({
  planned: z.number().int().nonnegative(),
  actual: z.number().int().nonnegative().nullable(),
  label: z.enum(['planned', 'actual']),
});
export type CommunityCosts = z.infer<typeof CommunityCosts>;

export const SourceItinerary = z.object({
  communityTripId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  origin: z.string(),
  destination: z.string(),
  durationDays: z.number().int().positive(),
  season: Season,
  legs: z.array(ItineraryLeg),
  costs: CommunityCosts,
  experience: Experience.nullable(),
  tips: z.array(z.string()),
});
export type SourceItinerary = z.infer<typeof SourceItinerary>;

export const CommunityTripSummary = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  status: z.enum(['draft', 'published', 'unlisted', 'removed']),
  title: z.string(),
  origin: z.string(),
  destination: z.string(),
  durationDays: z.number().int().positive(),
  season: Season,
  travelStyle: z.array(z.string()),
  group: CommunityGroup,
  transportModes: z.array(z.string()),
  interests: z.array(z.string()),
  costs: CommunityCosts,
  experience: Experience.nullable(),
  authorDisplay: AuthorDisplay,
  publishedAt: z.string().nullable(),
  followers: z.number().int().nonnegative(),
  clones: z.number().int().nonnegative(),
  isAuthor: z.boolean(),
});
export type CommunityTripSummary = z.infer<typeof CommunityTripSummary>;

export const CommunityTripDetail = CommunityTripSummary.extend({
  accessibility: z.string().nullable(),
  itinerary: z.array(ItineraryLeg),
  tips: z.array(z.string()),
  heldForReview: z.boolean().optional(),
});
export type CommunityTripDetail = z.infer<typeof CommunityTripDetail>;
