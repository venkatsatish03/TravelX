import { z } from 'zod';
import { EtiquetteItemSchema, TransitPassOptionSchema } from '../../shared/contracts/domain-payloads.schema.js';

export const LocalGuideSchema = z.object({
  guideId: z.string().min(1),
  destinationId: z.string().min(1),
  countryCode: z.string().length(2),
  etiquetteAndRules: z.array(EtiquetteItemSchema),
  tippingNorms: z.object({
    restaurants: z.string(),
    taxisAndRides: z.string(),
    hotelStaff: z.string()
  }),
  transitGuidance: z.object({
    passOptions: z.array(TransitPassOptionSchema),
    generalAdvice: z.string()
  }),
  scenarioPhrases: z.array(z.object({
    scenario: z.string(),
    phraseOriginal: z.string(),
    phoneticTransliteration: z.string(),
    englishMeaning: z.string()
  })),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type ILocalGuide = z.infer<typeof LocalGuideSchema>;

