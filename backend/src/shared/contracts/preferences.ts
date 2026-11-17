import { z } from 'zod';

export const INTERESTS = ['beaches', 'mountains', 'heritage', 'nightlife', 'adventure', 'food', 'nature', 'spiritual', 'shopping'] as const;
export const TRANSPORT_MODES = ['train', 'flight', 'bus', 'road'] as const;
export const TRAIN_CLASSES = ['SL', '3A', '2A', '1A', 'any'] as const;
export const BUDGET_STYLES = ['budget', 'mid', 'comfort'] as const;
export const PACES = ['RELAXED', 'BALANCED', 'PACKED'] as const;
export const TRAVELS_WITH = ['solo', 'partner', 'family', 'friends'] as const;
export const DIETS = ['veg', 'nonveg', 'vegan', 'jain'] as const;
export const STAYS = ['hostel', 'budget_hotel', 'premium', 'homestay'] as const;

function uniqueList<T extends readonly [string, ...string[]]>(values: T) {
  return z
    .array(z.enum(values))
    .max(values.length * 2)
    .transform((list) => [...new Set(list)]);
}

export const TransportPreference = z
  .strictObject({
    preferred: uniqueList(TRANSPORT_MODES).default([]),
    avoid: uniqueList(TRANSPORT_MODES).default([]),
  })
  .superRefine((value, ctx) => {
    const both = value.preferred.filter((mode) => value.avoid.includes(mode));
    if (both.length) ctx.addIssue({ code: 'custom', path: ['avoid'], message: `A mode can't be both preferred and avoided: ${both.join(', ')}` });
  });
export type TransportPreference = z.infer<typeof TransportPreference>;

/** Same shape as tools.ts ResolvedFrom (tools.ts imports this file, so it can't be imported here). */
const HomeCityResolvedFrom = z.object({ input: z.string(), city: z.string(), reason: z.enum(['region_hub', 'city', 'region_town']) });

/**
 * The home city, resolved like search_transport places (providers resolvePlace). `name` is what the app shows and what
 * trips start from: the typed text, or the hub city when the text was swapped (Delhi → New Delhi). `city` is the resolved
 * town, `label` the text as typed, and `resolvedFrom` says why it was swapped. Older saved home cities have only name, lat, lng.
 */
export const HomeCity = z.object({
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  city: z.string().optional(),
  label: z.string().optional(),
  resolvedFrom: HomeCityResolvedFrom.optional(),
});
export type HomeCity = z.infer<typeof HomeCity>;

const answerShape = {
  interests: uniqueList(INTERESTS),
  transport: TransportPreference,
  trainClass: z.enum(TRAIN_CLASSES),
  budgetStyle: z.enum(BUDGET_STYLES),
  pace: z.enum(PACES),
  travelsWith: uniqueList(TRAVELS_WITH),
  diet: z.enum(DIETS),
  stay: uniqueList(STAYS),
};

const HomeCityText = z.string().trim().min(2).max(120);

export const PreferencesInput = z.strictObject({
  interests: answerShape.interests.optional(),
  transport: answerShape.transport.optional(),
  trainClass: answerShape.trainClass.optional(),
  budgetStyle: answerShape.budgetStyle.optional(),
  pace: answerShape.pace.optional(),
  travelsWith: answerShape.travelsWith.optional(),
  diet: answerShape.diet.optional(),
  stay: answerShape.stay.optional(),
  homeCity: HomeCityText.optional(),
});
export type PreferencesInput = z.infer<typeof PreferencesInput>;

export const PreferencesPatch = z.strictObject({
  interests: answerShape.interests.nullable().optional(),
  transport: answerShape.transport.nullable().optional(),
  trainClass: answerShape.trainClass.nullable().optional(),
  budgetStyle: answerShape.budgetStyle.nullable().optional(),
  pace: answerShape.pace.nullable().optional(),
  travelsWith: answerShape.travelsWith.nullable().optional(),
  diet: answerShape.diet.nullable().optional(),
  stay: answerShape.stay.nullable().optional(),
  homeCity: HomeCityText.nullable().optional(),
});
export type PreferencesPatch = z.infer<typeof PreferencesPatch>;

export const Preferences = z.object({
  interests: answerShape.interests.optional(),
  transport: answerShape.transport.optional(),
  trainClass: answerShape.trainClass.optional(),
  budgetStyle: answerShape.budgetStyle.optional(),
  pace: answerShape.pace.optional(),
  travelsWith: answerShape.travelsWith.optional(),
  diet: answerShape.diet.optional(),
  stay: answerShape.stay.optional(),
  homeCity: HomeCity.optional(),
});
export type Preferences = z.infer<typeof Preferences>;

export const PreferencesView = z.object({
  preferences: Preferences,
  onboardingComplete: z.boolean(),
});
export type PreferencesView = z.infer<typeof PreferencesView>;

export const PREFERENCE_KEYS = Object.keys(PreferencesInput.shape) as (keyof PreferencesInput)[];
