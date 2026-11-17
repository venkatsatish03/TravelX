/**
 * Domain types and interfaces for the JOURNEY AI Translator Agent.
 */

export type TranslationContext =
  | 'airport'
  | 'immigration'
  | 'hotel'
  | 'restaurant'
  | 'taxi'
  | 'transit'
  | 'shopping'
  | 'medical'
  | 'police'
  | 'emergency'
  | 'general'
  | (string & {});

export type TranslationFormality =
  | 'default'
  | 'formal'
  | 'informal'
  | 'more'
  | 'less'
  | 'prefer_more'
  | 'prefer_less';

export type TranslationTone = 'polite' | 'casual' | 'urgent' | 'standard';

export interface UntranslatedSegment {
  originalText: string;
  text?: string;
  reason: string;
  detectedScriptOrLanguage?: string;
  sourceLanguage?: string;
}

export interface TranslatedSegment {
  originalText: string;
  translatedText: string;
  detectedSourceLanguage?: string;
  isTranslated: boolean;
}

export interface CulturalGuidanceItem {
  note: string;
  advice?: string;
  source: 'verified' | 'generated';
  category?: 'etiquette' | 'gesture' | 'taboo' | 'custom' | string;
  relevantCaution?: string;
}

export interface ConfidenceDetails {
  score: number | null;
  type: 'provider' | 'ocr' | 'calibrated_estimate' | 'unavailable';
  explanation: string;
  reason?: string;
}

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName?: string;
  supportsFormality?: boolean;
  isSource?: boolean;
  isTarget?: boolean;
}

export interface TranslationOptions {
  sourceLanguage?: string;
  targetLanguage: string;
  context?: string;
  userProvidedContext?: string;
  inferredContext?: string;
  effectiveTranslationContext?: string;
  formality?: TranslationFormality;
  tone?: TranslationTone;
  preserveFormatting?: boolean;
  includePronunciation?: boolean;
  includeAlternatives?: boolean;
  userId?: string;
}

export interface ProviderTranslationResult {
  text: string;
  detectedSourceLanguage?: string;
}

export interface TranslationResult {
  originalText: string;
  translatedText: string;
  detectedSourceLanguage: string;
  targetLanguage: string;
  transliteration?: string | null;
  phoneticPronunciation?: string | null;
  syllables?: string[];
  context?: string;
  userProvidedContext?: string;
  inferredContext?: string;
  effectiveTranslationContext?: string;
  formality?: string;
  tone?: TranslationTone;
  providerUsed: 'deepl' | 'groq' | 'gemini' | 'cache' | 'phrasebook';
  alternatives?: string[];
  culturalNotes?: string[];
  culturalGuidance?: CulturalGuidanceItem[];
  confidence: number | null;
  confidenceDetails?: ConfidenceDetails;
  segments?: TranslatedSegment[];
  untranslatedSegments?: UntranslatedSegment[];
  timestamp: string;
}

export interface LanguageDetectionResult {
  language: string;
  confidence: number;
  isReliable: boolean;
  providerUsed: string;
}

export interface ConversationSession {
  sessionId: string;
  userId?: string;
  languageA: string;
  languageB: string;
  speakerAName?: string;
  speakerBName?: string;
  context?: TranslationContext;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  status: 'active' | 'closed';
}

export interface ConversationMessage {
  messageId: string;
  sessionId: string;
  speaker: 'traveler' | 'local' | 'speaker_a' | 'speaker_b';
  sourceLanguage: string;
  targetLanguage: string;
  originalText: string;
  translatedText: string;
  transliteration?: string | null;
  timestamp: string;
}

export type ImageDocumentType =
  | 'menu'
  | 'street_sign'
  | 'transit_instructions'
  | 'ticket'
  | 'public_notice'
  | 'document'
  | 'hotel_info'
  | 'product_label'
  | 'emergency_notice'
  | 'general';

export interface ExtractedTextRegion {
  originalText: string;
  translatedText: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
  confidence?: number;
}

export interface MenuItemTranslation {
  originalDishName: string;
  translatedDishName: string;
  description?: string;
  price?: string | null;
  currency?: string | null;
  dietaryInfo?: string[];
  visibleAllergens?: string[];
  cautionAdvice?: string;
  confidence?: number;
}

export interface ImageTranslationResult {
  documentType: ImageDocumentType;
  detectedLanguage: string;
  targetLanguage: string;
  fullExtractedText: string;
  fullTranslatedText: string;
  regions: ExtractedTextRegion[];
  sections?: Array<{ title?: string; text: string; type?: string }>;
  items?: MenuItemTranslation[];
  uncertainRegions?: string[];
  confidence?: number | null;
  sourceMetadata?: {
    provider: string;
    status: 'live' | 'mocked' | 'cached';
    processingTimeMs?: number;
    modelUsed: string;
  };
  menuItems?: MenuItemTranslation[];
  generalAdvice?: string[];
  allergenWarning?: string;
  providerUsed: string;
}

export interface SpeechTranslationResult {
  originalTranscript: string;
  translatedText: string;
  detectedLanguage: string;
  targetLanguage: string;
  transliteration?: string | null;
  audioUrl?: string;
  audioFormat?: string;
  durationMs?: number;
  providerUsed: string;
}

export interface PronunciationResult {
  originalText: string;
  language: string;
  targetLanguage?: string;
  romanization: string;
  ipaPhonetics?: string;
  syllables: string[];
  audioAvailable: boolean;
  formalityAlternatives?: { formal: string; informal: string };
}

export type PhrasebookCategory =
  | 'greetings'
  | 'airport'
  | 'immigration'
  | 'hotel'
  | 'restaurant'
  | 'allergies'
  | 'shopping'
  | 'transportation'
  | 'taxi'
  | 'directions'
  | 'medical'
  | 'emergencies'
  | 'police'
  | 'lost_passport'
  | 'lost_luggage';

export interface PhrasebookItem {
  id: string;
  category: PhrasebookCategory;
  language: string;
  originalPhrase: string;
  translation: string;
  transliteration?: string;
  pronunciation?: string;
  formality?: string;
  context?: string;
  tags: string[];
  isCurated: boolean;
  isFavorite?: boolean;
}

export interface PhrasebookFavorite {
  id: string;
  userId: string;
  phraseId: string;
  category: PhrasebookCategory;
  savedAt: string;
}

export interface CulturalCommunicationAdvice {
  situation: string;
  targetLanguage: string;
  recommendedPhrase: string;
  literalMeaning?: string;
  naturalMeaning?: string;
  formalityLevel: string;
  culturalContext: string;
  nonVerbalCues?: string[];
  phrasesToAvoid?: string[];
  alternativeWording?: string[];
  relevantCaution?: string;
  source?: 'verified' | 'generated';
}

export interface TranslationHistoryRecord {
  id: string;
  userId: string;
  sourceLanguage: string;
  targetLanguage: string;
  originalText: string;
  translatedText: string;
  context?: string;
  providerUsed: string;
  createdAt: string;
  tags?: string[];
}

export interface DeepLUsageResult {
  characterCount: number;
  characterLimit: number;
  percentUsed: number;
  isPro: boolean;
}
