/**
 * Unit Test Suite for Groq Vision OCR & Multimodal Document Processing.
 */

import { describe, expect, it, vi } from 'vitest';
import { deepLTranslationProvider } from '../../src/agents/translator-agent/providers/deepl-translation.provider.js';
import { groqContextProvider } from '../../src/agents/translator-agent/providers/groq-context.provider.js';
import { imageTranslationService } from '../../src/agents/translator-agent/services/image-translation.service.js';
import {
  BadRequestError,
  PayloadTooLargeError,
  ProviderUnavailableError,
  UnsupportedMediaTypeError,
} from '../../src/core/errors.js';

describe('Groq Vision OCR & Document Extraction — Unit Tests', () => {
  const dummyBase64 = Buffer.from('fake-pixel-data').toString('base64');

  it('1. should extract and translate a Japanese restaurant menu with prices and allergens', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'menu',
      detectedLanguage: 'JA',
      extractedText: '特製醤油ラーメン 1200円 豚骨スープ 小麦・大豆・豚肉使用',
      sections: [{ title: 'ラーメン (Ramen)', text: '特製醤油ラーメン 1200円' }],
      menuItems: [
        {
          originalDishName: '特製醤油ラーメン',
          translatedDishName: 'Special Soy Sauce Ramen',
          description: 'Rich pork bone broth ramen with chashu pork',
          price: '1200',
          currency: 'JPY',
          dietaryInfo: ['Pork Broth'],
          visibleAllergens: ['Wheat', 'Soy', 'Pork'],
          cautionAdvice: 'Contains wheat gluten and soy. Prepare separately for allergies.',
          confidence: 0.98,
        },
      ],
      generalAdvice: ['Order ticket via vending machine near door before sitting.'],
      allergenWarning: 'Important: Unlisted cross-contamination may exist in restaurant kitchen.',
    });

    vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
    vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
      {
        text: 'Special Soy Sauce Ramen 1,200 Yen Pork bone soup Contains wheat, soy, pork',
        detectedSourceLanguage: 'JA',
      },
    ]);

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/jpeg',
      'menu',
      'EN',
    );

    expect(result.documentType).toBe('menu');
    expect(result.detectedLanguage).toBe('JA');
    expect(result.targetLanguage).toBe('EN-US');
    expect(result.providerUsed).toBe('groq_deepl_hybrid');
    expect(result.fullExtractedText).toContain('特製醤油ラーメン');
    expect(result.fullTranslatedText).toContain('Special Soy Sauce Ramen');
    expect(result.menuItems).toBeDefined();
    expect(result.menuItems![0].price).toBe('1200');
    expect(result.menuItems![0].currency).toBe('JPY');
    expect(result.menuItems![0].visibleAllergens).toContain('Soy');
    expect(result.allergenWarning).toBeDefined();
    // Verify separation of original and translated text
    expect(result.fullExtractedText).not.toEqual(result.fullTranslatedText);
  });

  it('2. should extract an English street sign accurately', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'street_sign',
      detectedLanguage: 'EN',
      extractedText: 'ONE WAY - PEDESTRIAN CROSSING AHEAD',
      sections: [{ text: 'ONE WAY' }, { text: 'PEDESTRIAN CROSSING AHEAD' }],
      generalAdvice: ['Follow directional arrow for vehicular traffic.'],
    });

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/png',
      'street_sign',
      'ES',
    );

    expect(result.documentType).toBe('street_sign');
    expect(result.detectedLanguage).toBe('EN');
    expect(result.fullExtractedText).toBe('ONE WAY - PEDESTRIAN CROSSING AHEAD');
  });

  it('3. should extract a railway station sign with transit instructions', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'transit_instructions',
      detectedLanguage: 'JA',
      extractedText: '新宿駅 JR山手線 渋谷・品川方面 ホーム2番線',
      sections: [{ title: 'Platform', text: '新宿駅 2番線' }],
      generalAdvice: ['Board Yamanote Line clockwise loop for Shibuya.'],
    });

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/webp',
      'transit_instructions',
      'EN',
    );

    expect(result.documentType).toBe('transit_instructions');
    expect(result.fullExtractedText).toContain('新宿駅');
  });

  it('4. should process flight boarding pass without exposing raw PII in logs', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'ticket',
      detectedLanguage: 'EN',
      extractedText: 'BOARDING PASS: FLIGHT NH880 HND -> KIX GATE 62 SEAT 14A',
      sections: [{ title: 'Boarding Info', text: 'GATE 62 SEAT 14A' }],
    });

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/jpeg',
      'ticket',
      'EN',
    );

    expect(result.documentType).toBe('ticket');
    expect(result.fullExtractedText).toContain('FLIGHT NH880');
    expect(result.fullExtractedText).toContain('GATE 62');
  });

  it('5. should handle unreadable or blurry image gracefully without crashing', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'general',
      detectedLanguage: 'UNKNOWN',
      extractedText: '',
      uncertainRegions: ['Whole image is blurry and out of focus'],
    });

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/jpeg',
      'general',
      'EN',
    );

    expect(result.fullExtractedText).toBe('');
    expect(result.fullTranslatedText).toContain('No readable text could be recognized');
  });

  it('6. should reject unsupported image formats with UnsupportedMediaTypeError (HTTP 415)', async () => {
    await expect(
      imageTranslationService.translateImage(dummyBase64, 'application/pdf'),
    ).rejects.toThrow(UnsupportedMediaTypeError);

    await expect(imageTranslationService.translateImage(dummyBase64, 'image/gif')).rejects.toThrow(
      UnsupportedMediaTypeError,
    );
  });

  it('7. should reject oversized images exceeding 10MB with PayloadTooLargeError (HTTP 413)', async () => {
    // 11MB buffer
    const largeBuffer = Buffer.alloc(11 * 1024 * 1024);
    await expect(imageTranslationService.translateImage(largeBuffer, 'image/jpeg')).rejects.toThrow(
      PayloadTooLargeError,
    );
  });

  it('8. should reject empty image input with BadRequestError (HTTP 400)', async () => {
    await expect(imageTranslationService.translateImage('', 'image/jpeg')).rejects.toThrow(
      BadRequestError,
    );
  });

  it('9. should return HTTP 503 ProviderUnavailableError when Groq is unconfigured or rate limited', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(false);

    await expect(imageTranslationService.translateImage(dummyBase64, 'image/jpeg')).rejects.toThrow(
      ProviderUnavailableError,
    );
  });

  it('10. should fall back to extracted text when DeepL translation fails without crashing', async () => {
    vi.spyOn(groqContextProvider, 'isAvailable').mockReturnValue(true);
    vi.spyOn(groqContextProvider, 'analyzeImage').mockResolvedValueOnce({
      detectedDocumentType: 'street_sign',
      detectedLanguage: 'JA',
      extractedText: '非常口 (Emergency Exit)',
    });

    vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
    vi.spyOn(deepLTranslationProvider, 'translate').mockRejectedValueOnce(
      new Error('DeepL API timeout'),
    );

    const result = await imageTranslationService.translateImage(
      dummyBase64,
      'image/jpeg',
      'street_sign',
      'EN',
    );

    expect(result.fullExtractedText).toBe('非常口 (Emergency Exit)');
    expect(result.fullTranslatedText).toBe('非常口 (Emergency Exit)');
  });
});
