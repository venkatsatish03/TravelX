import { z } from 'zod';

export const CabinClassSchema = z.enum([
  'ECONOMY',
  'PREMIUM_ECONOMY',
  'BUSINESS',
  'FIRST',
]);
export type CabinClass = z.infer<typeof CabinClassSchema>;

export const TripTypeSchema = z.enum(['ONE_WAY', 'ROUND_TRIP']);
export type TripType = z.infer<typeof TripTypeSchema>;

export const FlightSearchRequestSchema = z.object({
  origin: z
    .string()
    .min(2, 'Origin must be at least 2 characters (e.g. airport code or city name)')
    .trim(),
  destination: z
    .string()
    .min(2, 'Destination must be at least 2 characters (e.g. airport code or city name)')
    .trim(),
  departureDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Departure date must be in YYYY-MM-DD format'),
  returnDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Return date must be in YYYY-MM-DD format')
    .optional(),
  tripType: TripTypeSchema.default('ONE_WAY'),
  adults: z.coerce.number().int().min(1).max(9).default(1),
  children: z.coerce.number().int().min(0).max(9).default(0),
  infants: z.coerce.number().int().min(0).max(9).default(0),
  cabinClass: CabinClassSchema.default('ECONOMY'),
  currency: z.string().length(3).default('INR'),
  language: z.string().min(2).max(5).default('en'),
  country: z.string().min(2).max(5).optional(),
  nonStop: z.boolean().default(false),
});
export type FlightSearchRequest = z.infer<typeof FlightSearchRequestSchema>;
export type FlightSearchInput = z.input<typeof FlightSearchRequestSchema>;

export const LayoverDetailSchema = z.object({
  airport: z.string(),
  airportCode: z.string(),
  durationMinutes: z.number().int().nonnegative(),
  overnight: z.boolean().default(false),
});
export type LayoverDetail = z.infer<typeof LayoverDetailSchema>;

export const FlightLegSchema = z.object({
  departureAirport: z.string(),
  departureAirportCode: z.string(),
  departureTerminal: z.string().nullable().optional(),
  departureTime: z.string(),
  arrivalAirport: z.string(),
  arrivalAirportCode: z.string(),
  arrivalTerminal: z.string().nullable().optional(),
  arrivalTime: z.string(),
  durationMinutes: z.number().int().positive(),
  airline: z.string(),
  airlineCode: z.string().nullable().optional(),
  airlineLogo: z.string().url().nullable().optional(),
  flightNumber: z.string().nullable().optional(),
  aircraft: z.string().nullable().optional(),
  travelClass: z.string().optional(),
  extensions: z.array(z.string()).default([]),
});
export type FlightLeg = z.infer<typeof FlightLegSchema>;

export const NormalizedFlightSchema = z.object({
  id: z.string(),
  offerId: z.string(),
  provider: z.literal('SERPAPI'),
  airline: z.object({
    name: z.string(),
    code: z.string().nullable(),
    logo: z.string().url().nullable(),
  }),
  flightNumber: z.string().nullable(),
  departure: z.object({
    airport: z.string(),
    airportCode: z.string(),
    terminal: z.string().nullable(),
    time: z.string(),
    date: z.string(),
  }),
  arrival: z.object({
    airport: z.string(),
    airportCode: z.string(),
    terminal: z.string().nullable(),
    time: z.string(),
    date: z.string(),
  }),
  duration: z.object({
    totalMinutes: z.number().int().positive(),
    formatted: z.string(),
  }),
  stops: z.number().int().nonnegative(),
  layovers: z.array(LayoverDetailSchema).default([]),
  aircraft: z.string().nullable(),
  travelClass: z.string(),
  price: z.object({
    amount: z.number().nonnegative(),
    currency: z.string().length(3),
    formatted: z.string(),
  }),
  carbonEmissions: z
    .object({
      thisFlightGrams: z.number().nullable(),
      typicalForRouteGrams: z.number().nullable(),
      differencePercent: z.number().nullable(),
    })
    .nullable(),
  bookingUrl: z.string().url().nullable(),
  searchTimestamp: z.string().datetime(),
  resultSource: z.enum(['LIVE_API', 'DATABASE_CACHE', 'SIMULATED_MOCK']),

  // Pricing & Booking Safety flags
  searchStatus: z.literal('SEARCH_RESULT'),
  priceStatus: z.literal('PRICE_UNVERIFIED'),
  bookingStatus: z.literal('NOT_SUPPORTED'),
  bookingLinkStatus: z.enum(['BOOKING_LINK_AVAILABLE', 'NO_LINK']),

  legs: z.array(FlightLegSchema).default([]),
  extensions: z.array(z.string()).default([]),
  type: z.enum(['best_flight', 'other_flight']).default('best_flight'),
});
export type NormalizedFlight = z.infer<typeof NormalizedFlightSchema>;

export const FlightSearchResponseSchema = z.object({
  success: z.boolean(),
  provider: z.literal('SERPAPI'),
  searchStatus: z.enum(['COMPLETED', 'NO_FLIGHTS_FOUND', 'ERROR', 'NOT_CONFIGURED']),
  bookingStatus: z.literal('NOT_SUPPORTED'),
  searchTimestamp: z.string().datetime(),
  currency: z.string().length(3),
  totalResults: z.number().int().nonnegative(),
  flights: z.array(NormalizedFlightSchema),
  priceInsights: z
    .object({
      lowestPrice: z.number().optional(),
      priceLevel: z.string().optional(),
      typicalPriceRange: z.tuple([z.number(), z.number()]).optional(),
    })
    .optional(),
  warnings: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type FlightSearchResponse = z.infer<typeof FlightSearchResponseSchema>;
