/**
 * Image Translation Service (Menus, Street Signs, Transit Notices).
 * Uses Groq Vision for multimodal OCR and layout understanding, with DeepL for translation.
 */

import {
  BadRequestError,
  PayloadTooLargeError,
  ProviderUnavailableError,
  UnsupportedMediaTypeError,
} from '../../../core/errors.js';
import { getLogger } from '../../../core/logger.js';
import { deepLTranslationProvider } from '../providers/deepl-translation.provider.js';
import { groqContextProvider } from '../providers/groq-context.provider.js';
import { ImageDocumentType, ImageTranslationResult, MenuItemTranslation } from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';

const logger = getLogger('ImageTranslationService');

export const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

export class ImageTranslationService {
  /**
   * Processes a travel image (restaurant menu, transit sign, document) and returns structured translation.
   */
  public async translateImage(
    image: string | Buffer,
    mimeType: string,
    documentTypeHint: ImageDocumentType = 'general',
    targetLanguage = 'EN',
  ): Promise<ImageTranslationResult> {
    // 1. Validation
    if (!image) {
      throw new BadRequestError('Image data must not be empty.');
    }

    const cleanMime = (mimeType || '').toLowerCase().trim();
    if (!ALLOWED_MIME_TYPES.includes(cleanMime)) {
      throw new UnsupportedMediaTypeError(
        `Unsupported image format '${mimeType}'. Allowed formats: ${ALLOWED_MIME_TYPES.join(', ')}`,
      );
    }

    const byteLength = Buffer.isBuffer(image) ? image.length : Math.ceil((image.length * 3) / 4);
    if (byteLength > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeError(
        `Image exceeds maximum allowed size of 10MB (current: ${(byteLength / (1024 * 1024)).toFixed(1)}MB).`,
      );
    }

    // Convert Buffer to base64 if needed, clean data URL prefix if string
    const pureBase64 = Buffer.isBuffer(image)
      ? image.toString('base64')
      : image.replace(/^data:[a-z/]+;base64,/i, '').trim();

    if (!pureBase64) {
      throw new BadRequestError('Image data must not be empty.');
    }

    // 2. Multimodal OCR & Layout Extraction via Groq Vision
    if (!groqContextProvider.isAvailable()) {
      throw new ProviderUnavailableError(
        'groq',
        'Image translation requires Groq Vision multimodal OCR capabilities. Groq is currently unavailable or rate-limited.',
        503,
      );
    }

    const analysis = await groqContextProvider.analyzeImage(
      pureBase64,
      cleanMime,
      documentTypeHint,
      targetLanguage,
    );

    if (!analysis || !analysis.extractedText) {
      return {
        documentType: documentTypeHint,
        detectedLanguage: 'UNKNOWN',
        targetLanguage,
        fullExtractedText: '',
        fullTranslatedText:
          'No readable text could be recognized in the provided image. Ensure the image is clear, well-lit, and in focus.',
        regions: [],
        providerUsed: 'groq',
      };
    }

    const detectedLang = analysis.detectedLanguage || 'JA';
    const normTarget = LanguageUtils.normalizeTargetLanguage(targetLanguage);

    // 3. Translate extracted text through DeepL
    let fullTranslated = '';
    if (deepLTranslationProvider.isConfigured()) {
      try {
        const transRes = await deepLTranslationProvider.translate(
          analysis.extractedText,
          detectedLang,
          normTarget,
        );
        fullTranslated = transRes[0]?.text || analysis.extractedText;
      } catch (err) {
        logger.warn(
          `DeepL translation of image text failed: ${(err as Error).message}. Using raw extracted text.`,
        );
        fullTranslated = analysis.extractedText;
      }
    } else {
      fullTranslated = analysis.extractedText;
    }

    // 4. Translate Menu Items if present
    const menuItems: MenuItemTranslation[] = [];
    if (analysis.menuItems && analysis.menuItems.length > 0) {
      for (const item of analysis.menuItems) {
        menuItems.push({
          originalDishName: item.originalDishName,
          translatedDishName: item.translatedDishName,
          description: item.description,
          price: item.price,
          currency: item.currency || (detectedLang === 'JA' ? 'JPY' : undefined),
          dietaryInfo: item.dietaryInfo,
          visibleAllergens: item.visibleAllergens,
          cautionAdvice: item.cautionAdvice,
          confidence: item.confidence ?? 0.95,
        });
      }
    }

    return {
      documentType: analysis.detectedDocumentType || documentTypeHint,
      detectedLanguage: detectedLang,
      targetLanguage: normTarget,
      fullExtractedText: analysis.extractedText,
      fullTranslatedText: fullTranslated,
      regions: [
        {
          originalText: analysis.extractedText,
          translatedText: fullTranslated,
          confidence: 0.95,
        },
      ],
      sections: analysis.sections,
      items: menuItems,
      uncertainRegions: analysis.uncertainRegions,
      confidence: analysis.confidence,
      sourceMetadata: analysis.sourceMetadata,
      menuItems: menuItems.length > 0 ? menuItems : undefined,
      generalAdvice: analysis.generalAdvice,
      allergenWarning:
        analysis.allergenWarning ||
        'Important Allergen Notice: Visual translations and menu printings may not list all ingredients or cooking oils. If you have severe food allergies, always inform the restaurant staff before consuming.',
      providerUsed: 'groq_deepl_hybrid',
    };
  }
}

export const imageTranslationService = new ImageTranslationService();
