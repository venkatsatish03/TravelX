/**
 * Groq Contextual & Multimodal Intelligence Provider.
 * Powers Translator Agent with Groq Vision OCR, pronunciation, and cultural etiquette.
 */

import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/groq.client.js';
import {
  CulturalCommunicationAdvice,
  ImageDocumentType,
  MenuItemTranslation,
  TranslationContext,
} from '../types.js';

const logger = getLogger('GroqContextProvider');

export interface ImageAnalysisResult {
  detectedDocumentType: ImageDocumentType;
  detectedLanguage: string;
  extractedText: string;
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
}

export class GroqContextProvider {
  readonly name = 'groq';

  public isAvailable(): boolean {
    return groqClient.isConfigured() && !groqClient.isRateLimited();
  }

  private async executeBoundedGroq<T>(fn: () => Promise<T>, timeoutMs = 2500): Promise<T | null> {
    try {
      const timeoutPromise = new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error('Groq enrichment timeout')), timeoutMs),
      );
      return await Promise.race([fn(), timeoutPromise]);
    } catch {
      return null;
    }
  }

  /**
   * Generates romanization/transliteration and phonetic pronunciation guidance via Groq.
   */
  public async getPronunciation(
    text: string,
    targetLanguage: string,
  ): Promise<{ transliteration: string; phonetics: string; syllables: string[] } | null> {
    if (!this.isAvailable()) return null;

    const prompt = `You are a linguistic pronunciation expert for international travelers.
For the following text in target language '${targetLanguage}':
"${text}"

Return STRICT JSON in the following exact format:
{
  "transliteration": "Romanized text (e.g. Romaji for Japanese, Pinyin for Chinese, Hangul/Romaja for Korean, or clear phonetic latin spelling)",
  "phonetics": "International phonetic or easy-to-read English phonetic guide (e.g. 'Moh-yoh-ree noh eh-kee')",
  "syllables": ["Moh", "yoh", "ree", "noh", "eh", "kee"]
}
DO NOT include markdown fences, backticks, or other text outside the JSON.`;

    try {
      const res = await this.executeBoundedGroq(async () => {
        return groqClient.generateText(
          prompt,
          'You are a linguistic pronunciation assistant. Output strictly JSON.',
        );
      });
      if (!res) return null;
      const cleanJson = res
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(cleanJson);
      return {
        transliteration: parsed.transliteration || '',
        phonetics: parsed.phonetics || '',
        syllables: Array.isArray(parsed.syllables) ? parsed.syllables : [],
      };
    } catch (err) {
      logger.warn(`Groq pronunciation generation skipped: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Enriches translated text with situational cultural notes and alternative phrasing via Groq.
   */
  public async getCulturalContextNotes(
    text: string,
    translatedText: string,
    targetLanguage: string,
    context?: TranslationContext,
  ): Promise<{ notes: string[]; alternatives?: string[] } | null> {
    if (!this.isAvailable()) return null;

    const prompt = `You are an authentic cultural travel etiquette advisor.
Original phrase: "${text}"
Translation in ${targetLanguage}: "${translatedText}"
Travel Setting: ${context || 'general travel'}

Provide concise, objective cultural communication etiquette for a tourist using this phrase.
Important rules:
- Keep guidance grounded in standard everyday authentic customs.
- Do NOT invent unnatural honorifics, fabricated etiquette, or unrealistic social rules.
- Keep tips practical, brief, and directly relevant to the situation.

Return STRICT JSON:
{
  "notes": ["1 to 2 short practical cultural tips or gestures (e.g. bowing slightly, presenting with two hands)"],
  "alternatives": ["1 natural alternative phrase if applicable"]
}
DO NOT include markdown fences, backticks, or explanation.`;

    try {
      const res = await this.executeBoundedGroq(async () => {
        return groqClient.generateText(
          prompt,
          'You are a cultural etiquette advisor. Output strictly JSON.',
        );
      });
      if (!res) return null;
      const cleanJson = res
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(cleanJson);
      return {
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        alternatives: Array.isArray(parsed.alternatives) ? parsed.alternatives : [],
      };
    } catch (err) {
      logger.warn(`Groq cultural notes skipped: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Multimodal Image Analysis via Groq Vision OCR: Extracts text, structures layout, and interprets menus.
   */
  public async analyzeImage(
    imageBase64: string,
    mimeType: string,
    documentTypeHint?: ImageDocumentType,
    targetLanguage = 'EN',
  ): Promise<ImageAnalysisResult | null> {
    if (!this.isAvailable()) return null;

    try {
      const ocrResult = await groqClient.extractTextFromImage(imageBase64, mimeType, {
        documentTypeHint: documentTypeHint || 'general',
        targetLanguage,
      });

      const menuItems: MenuItemTranslation[] = ocrResult.items.map(item => ({
        originalDishName: item.name,
        translatedDishName: item.translatedName || item.name,
        description: item.description,
        price: item.price,
        currency: item.currency,
        dietaryInfo: item.dietaryInfo,
        visibleAllergens: item.visibleAllergens,
        cautionAdvice: item.notes,
        confidence: ocrResult.confidence ?? 0.95,
      }));

      return {
        detectedDocumentType: (ocrResult.sections.length > 0 &&
        ocrResult.items.length > 0 &&
        documentTypeHint === 'menu'
          ? 'menu'
          : documentTypeHint || 'general') as ImageDocumentType,
        detectedLanguage: ocrResult.detectedLanguage || 'JA',
        extractedText: ocrResult.extractedText || '',
        sections: ocrResult.sections,
        items: menuItems,
        uncertainRegions: ocrResult.uncertainRegions,
        confidence: ocrResult.confidence,
        sourceMetadata: ocrResult.sourceMetadata,
        menuItems: menuItems.length > 0 ? menuItems : undefined,
        generalAdvice: ocrResult.generalAdvice,
        allergenWarning: ocrResult.allergenWarning,
      };
    } catch (err) {
      logger.warn(`Groq image multimodal OCR failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Situational communication advice for sensitive travel scenarios via Groq.
   */
  public async getSituationalEtiquette(
    situation: string,
    targetLanguage: string,
  ): Promise<CulturalCommunicationAdvice | null> {
    if (!this.isAvailable()) return null;

    const prompt = `You are an expert intercultural communication coach for travelers.
Situation: "${situation}"
Target Language / Culture: ${targetLanguage}

Provide culturally respectful and actionable communication guidance.
Return STRICT JSON:
{
  "situation": "${situation}",
  "targetLanguage": "${targetLanguage}",
  "recommendedPhrase": "Primary recommended phrase in target language script",
  "literalMeaning": "Literal translation",
  "naturalMeaning": "Natural colloquial meaning in English",
  "formalityLevel": "polite / formal / honorific",
  "culturalContext": "Why this phrase is appropriate in this specific culture",
  "nonVerbalCues": ["Specific physical gestures or body language to accompany the phrase"],
  "phrasesToAvoid": ["Phrases or behaviors that would be considered rude or impolite"],
  "alternativeWording": ["Alternative phrasing for different levels of urgency or closeness"],
  "relevantCaution": "Any specific legal, social, or safety precaution"
}
NO MARKDOWN.`;

    try {
      const response = await groqClient.generateText(
        prompt,
        'You are an intercultural communication coach. Output strictly valid JSON.',
      );
      const cleanJson = response
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      return JSON.parse(cleanJson) as CulturalCommunicationAdvice;
    } catch (err) {
      logger.warn(`Groq situational etiquette skipped: ${(err as Error).message}`);
      return null;
    }
  }
}

export const groqContextProvider = new GroqContextProvider();

// Export alias for backward compatibility during phased migration
export const geminiContextProvider = groqContextProvider;

