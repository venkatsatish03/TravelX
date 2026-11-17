import { z } from 'zod';

export const AgentIdentifierSchema = z.enum([
  'trip_planner_agent',
  'destination_agent',
  'itinerary_agent',
  'booking_agent',
  'budget_agent',
  'discovery_agent',
  'local_guide_agent',
  'safety_agent',
  'translator_agent',
  'disruption_agent',
  'problem_solver_agent',
  'personalization_agent',
  'voice_agent'
]);
export type AgentIdentifier = z.infer<typeof AgentIdentifierSchema>;

export const AuthenticatedUserContextSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
  email: z.string().email(),
  role: z.enum(['TRAVELER', 'TRIP_PARTICIPANT', 'COMMUNITY_MEMBER', 'ADMIN']),
  consentedScopes: z.array(z.string()).default([]),
  deviceId: z.string().optional(),
  timezone: z.string().optional().default('UTC'),
  preferredCurrency: z.string().length(3).optional().default('INR')
});
export type AuthenticatedUserContext = z.infer<typeof AuthenticatedUserContextSchema>;

export const ActionApprovalSchema = z.object({
  approvalId: z.string().uuid(),
  actionType: z.enum([
    'BOOKING_PURCHASE',
    'RESERVATION_HOLD',
    'BOOKING_CANCELLATION',
    'EXPENSE_PAYMENT',
    'LOCATION_SHARING',
    'COMMUNITY_PUBLICATION'
  ]),
  offerId: z.string(),
  amount: z.number().nonnegative(),
  currency: z.string().length(3),
  termsHash: z.string().min(32, 'SHA-256 hash of agreed terms'),
  expiresAt: z.string().datetime(),
  signature: z.string().min(1, 'Cryptographic or session signature'),
  approvedAt: z.string().datetime()
});
export type ActionApproval = z.infer<typeof ActionApprovalSchema>;

export const RelevantTripContextSchema = z.object({
  tripId: z.string().optional(),
  title: z.string().optional(),
  origin: z.object({
    address: z.string(),
    coordinates: z.tuple([z.number(), z.number()]).optional() // [longitude, latitude]
  }).optional(),
  destination: z.object({
    destinationId: z.string().optional(),
    name: z.string(),
    coordinates: z.tuple([z.number(), z.number()]).optional()
  }).optional(),
  dateRange: z.object({
    startDate: z.string(), // YYYY-MM-DD
    endDate: z.string()
  }).optional(),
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
    preferredTransitModes: z.array(z.enum([
      'FLIGHT', 'TRAIN', 'RTC_BUS', 'METRO', 'CAB', 'AUTO', 'WALK'
    ])).default([]),
    avoidTransitModes: z.array(z.string()).default([])
  }).default({}),
  toolBaseUrl: z.string().optional(),
  authToken: z.string().optional(),
}).passthrough();
export type RelevantTripContext = z.infer<typeof RelevantTripContextSchema>;

export const AgentRequestSchema = z
  .object({
    requestId: z.string().min(1),
    userId: z.string().min(1),
    tripId: z.string().optional(),
    sessionId: z.string().optional(),
    authenticatedUserContext: AuthenticatedUserContextSchema,
    agent: AgentIdentifierSchema,
    userMessage: z.string().min(1),
    relevantTripContext: RelevantTripContextSchema,
    explicitActionApprovals: z.array(ActionApprovalSchema).default([]),
    metadata: z.record(z.string(), z.unknown()).default({})
  })
  .refine(
    (data) => data.authenticatedUserContext.userId === data.userId,
    {
      message: 'authenticatedUserContext.userId must match request.userId',
      path: ['authenticatedUserContext', 'userId']
    }
  );
export type AgentRequest = z.infer<typeof AgentRequestSchema>;
