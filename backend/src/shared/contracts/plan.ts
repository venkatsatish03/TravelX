import { z } from 'zod';
import { MapPoint } from './journey.js';

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const StateLabel = z.enum(['Estimate', 'Quote', 'Optional', 'Confirmed', 'Not booked', 'Pay at gate']);
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type StateLabel = z.infer<typeof StateLabel>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const LegOption = z.object({
  label: z.string(),
  amount: z.number().int().nonnegative(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type LegOption = z.infer<typeof LegOption>;

export { MapPoint } from './journey.js';

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const Leg = z.object({
  id: z.string(),
  kind: z.enum(['road', 'train', 'flight', 'stay']),
  title: z.string(),
  subtitle: z.string(),
  state: StateLabel,
  amount: z.number().int().nonnegative().nullable().optional(),
  options: z.array(LegOption).min(1).optional(),
  change: z.object({ label: z.string(), picker: z.enum(['train', 'flight', 'bus']).optional() }).optional(),
  handoffUrl: z.string().url().nullable().optional(),
  from: MapPoint.optional(),
  to: MapPoint.optional(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type Leg = z.infer<typeof Leg>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const CostLine = z.object({
  label: z.string(),
  tag: z.string().optional(),
  amount: z.number().int().nullable(),
  note: z.string().optional(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type CostLine = z.infer<typeof CostLine>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const Plan = z.object({
  id: z.string(),
  tab: z.enum(['recommended', 'budget', 'comfort']),
  tabLabel: z.string(),
  badge: z.string(),
  badgeTone: z.enum(['ink', 'green', 'coral']),
  title: z.string(),
  subtitle: z.string(),
  total: z.number().int().nonnegative(),
  stats: z.array(z.object({ value: z.string(), label: z.string() })).length(3),
  costs: z.array(CostLine).min(1),
  why: z.string(),
  legs: z.array(Leg).min(1),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type Plan = z.infer<typeof Plan>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const TripPlans = z.object({
  tripId: z.string(),
  title: z.string(),
  subtitle: z.string(),
  perLabel: z.string(),
  travellers: z.number().int().positive(),
  backup: z.object({ title: z.string(), subtitle: z.string() }),
  ctaNote: z.string(),
  plans: z.array(Plan).length(3),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type TripPlans = z.infer<typeof TripPlans>;
