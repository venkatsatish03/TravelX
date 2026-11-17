import { z } from 'zod';
import { RiskConfidence, RiskLevel, SafetyAssessmentStatus, TravelMode } from './types.js';
import { LocationNormalizer } from './utils/location-normalizer.js';

export const TravelModeEnum = z.enum(['public_transit', 'walking', 'rental_car', 'rideshare']);

export const TravelModeSchema = z.preprocess(
  val => {
    if (typeof val === 'string' && val.trim().toLowerCase() === 'public_transport') {
      return 'public_transit';
    }
    return val;
  },
  z.enum(
    [TravelMode.PUBLIC_TRANSIT, TravelMode.WALKING, TravelMode.RENTAL_CAR, TravelMode.RIDESHARE],
    {
      errorMap: () => ({
        message:
          "Invalid travel mode. Allowed values: 'public_transit' (or 'public_transport'), 'walking', 'rental_car', 'rideshare'",
      }),
    },
  ),
);

export const StructuredDestinationSchema = z
  .object({
    country: z
      .string({ invalid_type_error: 'Country must be a string' })
      .trim()
      .min(1, 'Country cannot be empty')
      .optional(),
    city: z
      .string({ invalid_type_error: 'City must be a string' })
      .trim()
      .min(1, 'City cannot be empty')
      .optional(),
    area: z
      .string({ invalid_type_error: 'Area must be a string' })
      .trim()
      .min(1, 'Area cannot be empty')
      .optional(),
    subArea: z
      .string({ invalid_type_error: 'SubArea must be a string' })
      .trim()
      .min(1, 'SubArea cannot be empty')
      .optional(),
    name: z
      .string({ invalid_type_error: 'Name must be a string' })
      .trim()
      .min(1, 'Name cannot be empty')
      .optional(),
  })
  .refine(
    val => {
      const anyField = val.country || val.city || val.area || val.subArea || val.name;
      return LocationNormalizer.isValidLocationString(anyField);
    },
    {
      message:
        "Structured destination must contain at least one of 'city', 'country', 'area', 'subArea', or 'name' with valid letters",
    },
  );

export const DestinationInputSchema = z.union(
  [
    z
      .string({
        invalid_type_error: 'Destination must be a string or structured destination object',
        required_error: 'Destination is required',
      })
      .trim()
      .min(1, 'Destination string cannot be empty')
      .refine(
        val => LocationNormalizer.isValidLocationString(val),
        'Destination must contain a valid geographical name with letters (not only numbers or symbols)',
      ),
    StructuredDestinationSchema,
  ],
  {
    errorMap: (issue, ctx) => {
      if (issue.code === z.ZodIssueCode.invalid_union) {
        return {
          message:
            'Destination must be a non-empty string or a structured object with at least one valid location name (e.g. city, country, area)',
        };
      }
      return { message: ctx.defaultError };
    },
  },
);

const RawSafetyInputSchema = z
  .object({
    destination: DestinationInputSchema.describe(
      'Target city/country string or structured destination object',
    ),
    country: z.string().trim().min(1).optional().describe('Destination country name or ISO code'),
    city: z.string().trim().min(1).optional().describe('Destination city'),
    area: z.string().trim().min(1).optional().describe('Specific neighborhood or district'),
    subArea: z.string().trim().min(1).optional().describe('Specific micro-district or street'),
    userLocation: z.string().optional().describe('Current user coordinates or city'),
    checkAdvisories: z.boolean().default(true).describe('Whether to fetch government advisories'),
    travelDates: z.object({ start: z.string().optional(), end: z.string().optional() }).optional(),
    timeOfDay: z.enum(['day', 'night', 'any']).optional().default('any'),
    travelerProfile: z
      .object({
        travelerType: z.enum(['solo', 'family', 'group', 'senior', 'business']).optional(),
        hasChildren: z.boolean().optional(),
        accessibilityNeeds: z.array(z.string()).optional(),
        plannedNightTravel: z.boolean().optional(),
        nationality: z.string().optional(),
        travelMode: TravelModeSchema.optional(),
      })
      .optional(),
  })
  .describe('SafetyInputSchema');

export const SafetyInputSchema = RawSafetyInputSchema.transform(data => {
  let rawDestinationStr: string;
  let rawCountry = data.country;
  let rawCity = data.city;
  let rawArea = data.area;
  let rawSubArea = data.subArea;

  if (typeof data.destination === 'string') {
    rawDestinationStr = data.destination;
  } else {
    const struct = data.destination;
    rawCountry = rawCountry || struct.country;
    rawCity = rawCity || struct.city;
    rawArea = rawArea || struct.area;
    rawSubArea = rawSubArea || struct.subArea;
    const parts: string[] = [];
    if (struct.subArea) parts.push(struct.subArea);
    if (struct.area) parts.push(struct.area);
    if (struct.city) parts.push(struct.city);
    else if (struct.name) parts.push(struct.name);
    if (struct.country) parts.push(struct.country);
    rawDestinationStr =
      parts.join(', ') || struct.name || struct.country || struct.city || 'Unknown';
  }

  const normalized = LocationNormalizer.normalize({
    destination: rawDestinationStr,
    country: rawCountry,
    city: rawCity,
    area: rawArea,
    subArea: rawSubArea,
  });

  return {
    ...data,
    destination: normalized.destination,
    country: normalized.country || undefined,
    city: normalized.city || undefined,
    area: normalized.area || undefined,
    subArea: normalized.subArea || undefined,
  };
});

export type SafetyInput = z.output<typeof SafetyInputSchema>;
export type SafetyInputRequest = z.input<typeof SafetyInputSchema>;

export const SourceProvenanceSchema = z.object({
  sourceName: z.string(),
  sourceUrl: z.string(),
  sourceType: z.enum([
    'official_government_advisory',
    'official_tourism_portal',
    'consular_archive',
    'scam_database',
    'government',
    'official_tourism',
    'other',
  ]),
  isOfficial: z.boolean().default(true),
  retrievedAt: z.string(),
  publishedAt: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  httpStatus: z.number().nullable().default(null),
  isCached: z.boolean().default(false),
  isStale: z.boolean().default(false),
  evidenceExcerpt: z.string().default(''),
  confidence: z.enum(['high', 'medium', 'low']).default('high'),
});

export type SourceProvenance = z.infer<typeof SourceProvenanceSchema>;

export const GovernmentAdvisorySchema = z.object({
  sourceCountry: z.string(),
  sourceName: z.string(),
  destinationCountry: z.string(),
  advisoryLevel: z.string(),
  summary: z.string(),
  detailsUrl: z.string(),
  publishedAt: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  retrievedAt: z.string(),
  isOfficial: z.boolean().default(true),
  isCached: z.boolean().default(false),
  isStale: z.boolean().default(false),
  httpStatus: z.number().nullable().optional(),
  evidence: z.string().optional(),
  evidenceExcerpt: z.string().optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
});

export const ScamReportSchema = z.object({
  scamName: z.string(),
  description: z.string().default(''),
  howItOperates: z.string(),
  location: z.string().default(''),
  typicalLocations: z.array(z.string()),
  riskLevel: z.nativeEnum(RiskLevel).default(RiskLevel.MODERATE),
  severity: z.nativeEnum(RiskLevel).default(RiskLevel.MODERATE),
  warningSigns: z.array(z.string()),
  preventionSteps: z.array(z.string()),
  victimActionSteps: z.array(z.string()),
  sourceUrl: z.string().optional(),
  sourceTitle: z.string().optional(),
  evidenceExcerpt: z.string().optional(),
  retrievedAt: z.string().optional(),
  publishedAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']).default('high'),
  isOfficial: z.boolean().default(true),
  isCached: z.boolean().default(false),
  sources: z.array(z.string()),
});

export const EmergencyContactSchema = z.object({
  type: z.enum([
    'police',
    'ambulance',
    'fire',
    'tourist_police',
    'tourist_assistance',
    'embassy',
    'hospital',
    'helpline',
  ]),
  name: z.string(),
  number: z.string(),
  country: z.string().optional(),
  coverageScope: z.string().optional(),
  operatingHours: z.string().nullable().optional(),
  languages: z.array(z.string()).optional(),
  isOfficial: z.boolean(),
  verifiedAt: z.string(),
  sourceUrl: z.string().optional(),
  notes: z.string().optional(),
  address: z.string().optional(),
});

export const AreaRiskAssessmentSchema = z.object({
  areaName: z.string(),
  city: z.string(),
  country: z.string(),
  riskLevel: z.nativeEnum(RiskLevel),
  knownHazards: z.array(z.string()),
  timeSpecificRisks: z.array(z.string()),
  emergencyInfrastructureNearby: z.boolean(),
  publicTransitSafety: z.string(),
  sources: z.array(z.string()),
  sourceUrl: z.string().optional(),
  evidence: z.string().optional(),
  evidenceExcerpt: z.string().optional(),
  geographicScope: z.string().optional(),
  retrievedAt: z.string().optional(),
  publishedAt: z.string().nullable().optional(),
  confidence: z.nativeEnum(RiskConfidence).optional(),
  isOfficial: z.boolean().optional(),
});

export const LevelRiskAssessmentSchema = z.object({
  level: z.nativeEnum(RiskLevel),
  explanation: z.string(),
  confidence: z.nativeEnum(RiskConfidence),
  confidenceReasons: z.array(z.string()).default([]),
  evidenceSources: z.array(z.string()).default([]),
});

export const RiskBreakdownSchema = z.object({
  countryRisk: LevelRiskAssessmentSchema,
  cityRisk: LevelRiskAssessmentSchema.nullable().default(null),
  neighborhoodRisk: LevelRiskAssessmentSchema.nullable().default(null),
  subAreaRisk: LevelRiskAssessmentSchema.nullable().default(null),
});

export const ProviderExecutionStatusSchema = z.object({
  providerId: z.string(),
  providerName: z.string(),
  status: z.enum(['live', 'cached', 'stale', 'unavailable', 'not_applicable']),
  httpStatus: z.number().nullable().optional(),
  sourceUrl: z.string().optional(),
  lastUpdated: z.string().nullable().optional(),
  retrievedAt: z.string(),
  reason: z.string().optional(),
});

export const SafetyOutputSchema = z
  .object({
    agentName: z.literal('safety_agent').default('safety_agent'),
    status: z.nativeEnum(SafetyAssessmentStatus),
    destination: z.object({
      country: z.string().nullable().default(null),
      city: z.string().nullable().default(null),
      area: z.string().nullable().default(null),
      subArea: z.string().nullable().default(null),
    }),
    normalizationWarnings: z.array(z.string()).default([]),
    overallRisk: z.object({
      level: z.nativeEnum(RiskLevel),
      explanation: z.string(),
      confidence: z.nativeEnum(RiskConfidence),
    }),
    riskBreakdown: RiskBreakdownSchema.optional(),
    riskFactors: z.array(z.string()).default([]),
    governmentAdvisories: z.array(GovernmentAdvisorySchema).default([]),
    neighborhoodAssessments: z.array(AreaRiskAssessmentSchema).default([]),
    localScams: z.array(ScamReportSchema).default([]),
    emergencyContacts: z.array(EmergencyContactSchema).default([]),
    officialPrecautions: z.array(z.string()).default([]),
    aiGeneratedRecommendations: z.array(z.string()).default([]),
    recommendations: z.array(z.string()).default([]),
    providerStatuses: z.array(ProviderExecutionStatusSchema).default([]),
    provenanceSources: z.array(SourceProvenanceSchema).default([]),
    sources: z.array(z.string()).default([]),
    limitations: z.array(z.string()).default([]),
    lastCheckedAt: z.string(),
  })
  .describe('SafetyOutputSchema');

export type SafetyOutput = z.infer<typeof SafetyOutputSchema>;
