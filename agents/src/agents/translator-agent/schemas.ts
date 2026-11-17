/**
 * Zod Schemas for the JOURNEY AI Translator Agent.
 */

import { z } from 'zod';

export const TranslationContextEnum = z.enum([
  'airport',
  'immigration',
  'hotel',
  'restaurant',
  'taxi',
  'transit',
  'shopping',
  'medical',
  'police',
  'emergency',
  'general',
]);

export const TranslationFormalityEnum = z.enum([
  'default',
  'formal',
  'informal',
  'more',
  'less',
  'prefer_more',
  'prefer_less',
]);

export const TranslationToneEnum = z.enum(['polite', 'casual', 'urgent', 'standard']);

export const TranslateTextSchema = z.object({
  text: z
    .string({ required_error: 'Text is required to translate' })
    .trim()
    .min(1, 'Text cannot be empty'),
  sourceLanguage: z.string().trim().optional(),
  targetLanguage: z.string().trim().default('JA'),
  context: z.string().trim().optional().default('general'),
  userProvidedContext: z.string().trim().optional(),
  formality: TranslationFormalityEnum.optional().default('default'),
  tone: TranslationToneEnum.optional().default('polite'),
  includePronunciation: z.boolean().optional().default(true),
  includeAlternatives: z.boolean().optional().default(false),
});

export type TranslateTextRequest = z.infer<typeof TranslateTextSchema>;

export const DetectLanguageSchema = z.object({
  text: z
    .string({ required_error: 'Text is required for language detection' })
    .trim()
    .min(1, 'Text cannot be empty'),
});

export const StartConversationSchema = z.object({
  languageA: z.string().trim().default('EN'),
  languageB: z.string().trim().default('JA'),
  context: TranslationContextEnum.optional().default('general'),
  speakerAName: z.string().trim().optional().default('Traveler'),
  speakerBName: z.string().trim().optional().default('Local'),
});

export const TranslateConversationTurnSchema = z.object({
  sessionId: z.string({ required_error: 'Session ID is required' }).trim().min(1),
  text: z.string({ required_error: 'Text is required' }).trim().min(1),
  speaker: z.enum(['traveler', 'local', 'speaker_a', 'speaker_b']).default('traveler'),
});

export const TranslateImageSchema = z.object({
  image: z.string({ required_error: 'Image base64 data is required' }).trim().min(1),
  mimeType: z.string().trim().default('image/jpeg'),
  documentType: z
    .enum([
      'menu',
      'street_sign',
      'transit_instructions',
      'ticket',
      'public_notice',
      'document',
      'general',
    ])
    .optional()
    .default('general'),
  targetLanguage: z.string().trim().default('EN'),
});

export const MultipartImageTranslationSchema = z.object({
  targetLanguage: z
    .string({ required_error: 'targetLanguage is required' })
    .trim()
    .min(1, 'targetLanguage cannot be empty'),
  context: z
    .enum([
      'airport',
      'immigration',
      'hotel',
      'restaurant',
      'taxi',
      'transit',
      'shopping',
      'medical',
      'police',
      'emergency',
      'directions',
      'general',
      'menu',
      'street_sign',
      'transit_instructions',
      'ticket',
      'public_notice',
      'document',
    ])
    .optional(),
  documentType: z
    .enum([
      'menu',
      'street_sign',
      'transit_instructions',
      'ticket',
      'public_notice',
      'document',
      'general',
    ])
    .optional(),
});

export const TranslateSpeechSchema = z
  .object({
    transcript: z.string().trim().optional(),
    audioBase64: z.string().trim().optional(),
    sourceLanguage: z.string().trim().optional(),
    targetLanguage: z.string().trim().default('JA'),
    sessionId: z.string().trim().optional(),
  })
  .refine(data => data.transcript || data.audioBase64, {
    message: 'Either transcript or audioBase64 must be provided.',
  });

export const PronunciationRequestSchema = z.object({
  text: z.string({ required_error: 'Text is required for pronunciation' }).trim().min(1),
  targetLanguage: z.string().trim().default('JA'),
});

export const FavoritePhraseSchema = z.object({
  phraseId: z.string({ required_error: 'phraseId is required' }).trim().min(1),
  category: z.string({ required_error: 'category is required' }).trim().min(1),
});

// LangGraph Agent Standard Input Schema
export const TranslatorInputSchema = z
  .object({
    text: z.string().optional().describe('Text or phrase to translate'),
    sourceLanguage: z.string().optional().describe('Source language code'),
    targetLanguage: z.string().default('JA').describe('Target language code'),
    context: z.string().optional().describe('Situational context e.g. restaurant, taxi'),
    operation: z
      .enum([
        'translate_text',
        'translate_conversation',
        'translate_image',
        'translate_speech',
        'pronunciation',
        'phrasebook',
        'cultural_communication',
      ])
      .optional()
      .default('translate_text'),
    sessionId: z.string().optional(),
    phraseCategory: z.string().optional(),
    situation: z.string().optional(),
    image: z.string().optional(),
    mimeType: z.string().optional(),
  })
  .describe('TranslatorInputSchema');

export type TranslatorInput = z.infer<typeof TranslatorInputSchema>;

// LangGraph Agent Standard Output Schema
export const TranslatorOutputSchema = z
  .object({
    agentName: z.literal('translator_agent').default('translator_agent'),
    status: z.enum(['success', 'partial', 'error', 'unavailable']).default('success'),
    operation: z.string(),
    translatedText: z.string().optional(),
    detectedSourceLanguage: z.string().optional(),
    targetLanguage: z.string().optional(),
    transliteration: z.string().nullable().optional(),
    phoneticPronunciation: z.string().nullable().optional(),
    syllables: z.array(z.string()).default([]),
    culturalNotes: z.array(z.string()).default([]),
    alternatives: z.array(z.string()).default([]),
    menuItems: z.array(z.any()).optional(),
    allergenWarning: z.string().optional(),
    providerUsed: z.string(),
    confidence: z.number().nullable().optional(),
    userProvidedContext: z.string().optional(),
    inferredContext: z.string().optional(),
    effectiveTranslationContext: z.string().optional(),
    segments: z.array(z.any()).optional(),
    untranslatedSegments: z.array(z.any()).optional(),
    culturalGuidance: z.array(z.any()).optional(),
    error: z.string().optional(),
    timestamp: z.string(),
  })
  .describe('TranslatorOutputSchema');

export type TranslatorOutput = z.infer<typeof TranslatorOutputSchema>;
