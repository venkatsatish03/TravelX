import { z } from 'zod';

export const TripStatusSchema = z.enum(['PLANNING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
export type TripStatus = z.infer<typeof TripStatusSchema>;

export const TripSchema = z.object({
  tripId: z.string().min(1),
  userId: z.string().min(1),
  title: z.string().min(1),
  status: TripStatusSchema.default('PLANNING'),
  origin: z.object({
    address: z.string(),
    coordinates: z.tuple([z.number(), z.number()]).optional()
  }),
  destination: z.object({
    destinationId: z.string().optional(),
    name: z.string(),
    countryCode: z.string().length(2).default('IN'),
    coordinates: z.tuple([z.number(), z.number()]).optional()
  }),
  dateRange: z.object({
    startDate: z.string(),
    endDate: z.string()
  }),
  party: z.object({
    adults: z.number().int().positive().default(1),
    children: z.number().int().nonnegative().default(0),
    elderly: z.number().int().nonnegative().default(0)
  }).default({ adults: 1, children: 0, elderly: 0 }),
  eventCriticality: z.object({
    eventType: z.enum([
      'VISA_INTERVIEW',
      'EXAM',
      'MEDICAL_APPOINTMENT',
      'WEDDING',
      'OFFICIAL_MEETING',
      'LEISURE'
    ]),
    eventTime: z.string().datetime().optional(),
    venueName: z.string().optional(),
    venueAddress: z.string().optional(),
    minimumArrivalBufferMinutes: z.number().int().default(120),
    priorDayArrivalRecommended: z.boolean().default(false)
  }).optional(),
  constraints: z.object({
    budgetCap: z.number().nonnegative().optional(),
    currency: z.string().length(3).default('INR'),
    dietaryRestrictions: z.array(z.string()).default([]),
    mobilityNeeds: z.array(z.string()).default([]),
    preferredTransitModes: z.array(z.string()).default([]),
    avoidTransitModes: z.array(z.string()).default([])
  }).default({}),
  participantUserIds: z.array(z.string()).default([]),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type ITrip = z.infer<typeof TripSchema>;

