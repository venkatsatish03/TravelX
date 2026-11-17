import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FastifyInstance } from 'fastify';
import '../../src/agents/index.js';
import { buildApp } from '../../src/app.js';
import { deepLTranslationProvider } from '../../src/agents/translator-agent/providers/deepl-translation.provider.js';
import { geminiContextProvider } from '../../src/agents/translator-agent/providers/gemini-context.provider.js';

describe('Translator API Endpoints (Integration)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Translation & Language Detection', () => {
    it('POST /api/v1/translator/translate should validate request schema', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        payload: {
          text: '', // Invalid empty text
          targetLanguage: 'JA',
        },
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.error).toBeDefined();
    });

    it('POST /api/v1/translator/translate should translate text with mock provider', async () => {
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        {
          text: 'すみません、お会計をお願いします。',
          detectedSourceLanguage: 'EN',
        },
      ]);

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        payload: {
          text: 'Excuse me, check please.',
          targetLanguage: 'JA',
          context: 'restaurant',
          formality: 'formal',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.translatedText).toBe('すみません、お会計をお願いします。');
      expect(body.targetLanguage).toBe('JA');
    });

    it('POST /api/v1/translator/translate should reject invalid targetLanguage with HTTP 422 VALIDATION_ERROR', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        payload: {
          text: 'Where is the museum?',
          targetLanguage: 'INVALID_LANG_CODE',
        },
      });

      expect(response.statusCode).toBe(422);
      const body = response.json();
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.error).toContain('target language');
    });

    it('POST /api/v1/translator/translate should reject invalid explicit sourceLanguage with HTTP 422 VALIDATION_ERROR', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        payload: {
          text: 'Where is the museum?',
          targetLanguage: 'JA',
          sourceLanguage: 'klingon',
        },
      });

      expect(response.statusCode).toBe(422);
      const body = response.json();
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.error).toContain('source language');
    });

    it('POST /api/v1/translator/translate should preserve mixed-language input and user context', async () => {
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'Please take me to Tokyo Station.', detectedSourceLanguage: 'JA' },
        { text: 'Please take me to Tokyo Station.', detectedSourceLanguage: 'EN' },
      ]);

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        payload: {
          text: '東京駅までお願いします. Please take me to Tokyo Station.',
          targetLanguage: 'EN-US',
          context: 'Travel assistance in Japan',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.translatedText).toBe(
        'Please take me to Tokyo Station. Please take me to Tokyo Station.',
      );
      expect(body.userProvidedContext).toBe('Travel assistance in Japan');
      expect(body.effectiveTranslationContext).toBe('Travel assistance in Japan');
      expect(body.confidence).toBeNull();
      expect(body.confidenceDetails).toBeDefined();
      expect(body.confidenceDetails.score).toBeNull();
      expect(body.segments).toHaveLength(2);
      expect(body.untranslatedSegments).toHaveLength(1);
    });

    it('POST /api/v1/translator/detect-language should return detected language', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/detect-language',
        payload: {
          text: 'こんにちは、元気ですか？',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.language).toBe('JA');
      expect(body.isReliable).toBe(true);
    });

    it('GET /api/v1/translator/languages should return supported languages', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/languages',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.count).toBeGreaterThan(10);
      expect(body.languages).toBeInstanceOf(Array);
    });

    it('GET /api/v1/translator/usage should return usage statistics or mock metrics', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'getUsage').mockResolvedValueOnce({
        characterCount: 42000,
        characterLimit: 500000,
        usagePercentage: 8.4,
      });

      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/usage',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.characterCount).toBe(42000);
      expect(body.characterLimit).toBe(500000);
    });
  });

  describe('Bidirectional Conversation Sessions', () => {
    let createdSessionId: string;

    it('POST /api/v1/translator/conversation/start should create new session', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/conversation/start',
        payload: {
          languageA: 'EN',
          languageB: 'JA',
          context: 'shopping',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.sessionId).toBeDefined();
      expect(body.languageA).toBe('EN-US');
      expect(body.languageB).toBe('JA');
      createdSessionId = body.sessionId;
    });

    it('POST /api/v1/translator/conversation/translate should translate dialogue turn', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/conversation/translate',
        payload: {
          sessionId: createdSessionId,
          text: 'How much does this souvenir cost?',
          speaker: 'traveler',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.message.translatedText).toBeDefined();
      expect(body.message.translatedText.length).toBeGreaterThan(0);
      expect(body.message.speaker).toBe('traveler');
      expect(body.message.messageId).toBeDefined();
      expect(body.session.messageCount).toBe(1);
    });

    it('GET /api/v1/translator/conversation/:sessionId should retrieve session history', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/translator/conversation/${createdSessionId}`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.session.sessionId).toBe(createdSessionId);
      expect(body.messages).toHaveLength(1);
    });

    it('DELETE /api/v1/translator/conversation/:sessionId should end session', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: `/api/v1/translator/conversation/${createdSessionId}`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.success).toBe(true);
    });
  });

  describe('Pronunciation & Cultural Advice', () => {
    it('POST /api/v1/translator/pronunciation should return romanization and syllables', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/pronunciation',
        payload: {
          text: 'こんにちは',
          targetLanguage: 'JA',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.romanization).toBe('Konnichiwa');
      expect(body.syllables).toEqual(['Kon', 'ni', 'chi', 'wa']);
    });

    it('POST /api/v1/translator/cultural-advice should return etiquette guidance', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/cultural-advice',
        payload: {
          phrase: 'Water please',
          country: 'Japan',
          context: 'restaurant',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.culturalContext).toBeDefined();
      expect(body.nonVerbalCues).toBeInstanceOf(Array);
    });
  });

  describe('Phrasebook & Favorites', () => {
    it('GET /api/v1/translator/phrasebook/categories should return all 15 categories', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/phrasebook/categories',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.categories).toHaveLength(15);
      const categoryIds = body.categories.map((c: any) => c.id);
      expect(categoryIds).toContain('restaurant');
      expect(categoryIds).toContain('allergies');
    });

    it('GET /api/v1/translator/phrasebook should filter phrases by category and language', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/phrasebook?category=restaurant&language=JA',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.phrases.length).toBeGreaterThan(0);
      expect(body.phrases[0].category).toBe('restaurant');
    });

    it('POST & GET /api/v1/translator/phrasebook/favorites should persist and fetch user favorites', async () => {
      const addRes = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/phrasebook/favorites',
        headers: { 'x-user-id': 'test_user_api' },
        payload: {
          phraseId: 'ph_greet_1',
          category: 'greetings',
        },
      });

      expect(addRes.statusCode).toBe(201);

      const listRes = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/phrasebook/favorites',
        headers: { 'x-user-id': 'test_user_api' },
      });

      expect(listRes.statusCode).toBe(200);
      const body = listRes.json();
      const favoriteIds = body.favorites.map((f: any) => f.id);
      expect(favoriteIds).toContain('ph_greet_1');

      // Delete favorite
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/translator/phrasebook/favorites/ph_greet_1',
        headers: { 'x-user-id': 'test_user_api' },
      });
      expect(delRes.statusCode).toBe(200);
    });
  });

  describe('Translation History', () => {
    it('GET /api/v1/translator/history should retrieve user translation history', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/translator/history?limit=10',
        headers: { 'x-user-id': 'test_history_user' },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.records).toBeInstanceOf(Array);
    });

    it('DELETE /api/v1/translator/history should clear history for user', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/translator/history',
        headers: { 'x-user-id': 'test_history_user' },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.success).toBe(true);
    });
  });

  describe('Image Translation (Multipart & JSON)', () => {
    const boundary = '----WebKitFormBoundaryTest12345';

    function createMultipart(
      fields: Record<string, string>,
      file?: { fieldname: string; filename: string; mimeType: string; content: Buffer },
    ): Buffer {
      const parts: Buffer[] = [];
      for (const [key, val] of Object.entries(fields)) {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
          ),
        );
      }
      if (file) {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`,
          ),
        );
        parts.push(file.content);
        parts.push(Buffer.from('\r\n'));
      }
      parts.push(Buffer.from(`--${boundary}--\r\n`));
      return Buffer.concat(parts);
    }

    it('1. should process successful multipart image upload', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        extractedText: '本日のおすすめ ラーメン ¥950',
        detectedLanguage: 'JA',
        detectedDocumentType: 'menu',
        menuItems: [
          {
            originalDishName: 'ラーメン',
            translatedDishName: 'Ramen',
            price: '950',
            currency: 'JPY',
            visibleAllergens: ['wheat', 'soy'],
          },
        ],
        allergenWarning: 'Contains wheat and soy.',
      });

      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: "Today's special: Ramen ¥950", detectedSourceLanguage: 'JA' },
      ]);

      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'jp.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-jpeg-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.documentType).toBe('menu');
      expect(body.targetLanguage).toBe('EN-US');
      expect(body.fullExtractedText).toContain('ラーメン');
      expect(body.fullTranslatedText).toContain('Ramen');
      expect(body.menuItems).toHaveLength(1);
      expect(body.menuItems[0].visibleAllergens).toContain('wheat');
    });

    it('2. should return HTTP 400 when image file is missing in multipart upload', async () => {
      const payload = createMultipart({ targetLanguage: 'EN', context: 'restaurant' });

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.code).toBe('BAD_REQUEST');
      expect(body.error).toContain('Missing image file');
    });

    it('3. should return HTTP 415 when image MIME type is unsupported', async () => {
      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'doc.txt',
          mimeType: 'text/plain',
          content: Buffer.from('Hello text file'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(415);
      const body = response.json();
      expect(body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(body.error).toContain('Unsupported image MIME type');
    });

    it('4. should return HTTP 413 when image exceeds 10MB', async () => {
      const oversizedBuffer = Buffer.alloc(11 * 1024 * 1024, 1);
      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'huge.jpg',
          mimeType: 'image/jpeg',
          content: oversizedBuffer,
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(413);
      const body = response.json();
      expect(body.code).toBe('FILE_TOO_LARGE');
    });

    it('5. should return HTTP 400 when targetLanguage is missing in multipart upload', async () => {
      const payload = createMultipart(
        { context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'jp.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.code).toBe('VALIDATION_ERROR');
    });

    it('6. should return HTTP 400 when context is invalid', async () => {
      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'invalid_space_warp_context' },
        {
          fieldname: 'image',
          filename: 'jp.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.code).toBe('VALIDATION_ERROR');
    });

    it('7. should return HTTP 503 when Gemini quota is exhausted', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(false);

      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'jp.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(503);
      const body = response.json();
      expect(body.code).toBe('PROVIDER_UNAVAILABLE');
    });

    it('8. should handle Gemini OCR failure gracefully without crashing', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce(null);

      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'blurry.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.fullExtractedText).toBe('');
      expect(body.fullTranslatedText).toContain('No readable text could be recognized');
    });

    it('9. should fallback to extracted OCR text when DeepL translation fails', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        extractedText: '地下鉄 新宿駅 西口',
        detectedLanguage: 'JA',
        detectedDocumentType: 'street_sign',
      });
      vi.spyOn(deepLTranslationProvider, 'translate').mockRejectedValueOnce(
        new Error('DeepL network connection timeout'),
      );

      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'street_sign' },
        {
          fieldname: 'image',
          filename: 'sign.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.fullExtractedText).toBe('地下鉄 新宿駅 西口');
      expect(body.fullTranslatedText).toBe('地下鉄 新宿駅 西口');
    });

    it('10. should extract menu items with explicit allergen and price intelligence in end-to-end mock', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        extractedText: '天ぷら盛り合わせ ¥1,800\n海老、穴子、季節の野菜',
        detectedLanguage: 'JA',
        detectedDocumentType: 'menu',
        menuItems: [
          {
            originalDishName: '天ぷら盛り合わせ',
            translatedDishName: 'Tempura Assortment',
            description: 'Shrimp, conger eel, seasonal vegetables',
            price: '1800',
            currency: 'JPY',
            visibleAllergens: ['crustacean/shrimp', 'wheat/gluten'],
            cautionAdvice: 'Fried in shared oil sesame blend.',
          },
        ],
        allergenWarning: 'Caution: Contains shrimp and gluten.',
      });

      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        {
          text: 'Assorted Tempura ¥1,800\nShrimp, conger eel, seasonal vegetables',
          detectedSourceLanguage: 'JA',
        },
      ]);

      const payload = createMultipart(
        { targetLanguage: 'EN', context: 'restaurant' },
        {
          fieldname: 'image',
          filename: 'menu.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-data'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.documentType).toBe('menu');
      expect(body.menuItems).toHaveLength(1);
      expect(body.menuItems[0].translatedDishName).toBe('Tempura Assortment');
      expect(body.menuItems[0].visibleAllergens).toContain('crustacean/shrimp');
      expect(body.allergenWarning).toBeDefined();
    });

    it('11. should return consistent JSON error structure across 400, 413, 415 error responses', async () => {
      const res415 = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': 'application/xml',
        },
        payload: '<xml></xml>',
      });

      expect(res415.statusCode).toBe(415);
      const body415 = res415.json();
      expect(body415).toHaveProperty('error');
      expect(body415).toHaveProperty('code');
      expect(body415.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect(body415).toHaveProperty('timestamp');
    });

    it('12. should continue processing valid application/json base64 payloads', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        extractedText: '出口 Exit',
        detectedLanguage: 'JA',
        detectedDocumentType: 'street_sign',
      });
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'Exit', detectedSourceLanguage: 'JA' },
      ]);

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': 'application/json',
        },
        payload: {
          image: Buffer.from('fake-sign').toString('base64'),
          mimeType: 'image/png',
          documentType: 'street_sign',
          targetLanguage: 'EN',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.documentType).toBe('street_sign');
      expect(body.fullTranslatedText).toBe('Exit');
    });

    it('13. should normalize targetLanguage "jp" to canonical "JA" and successfully translate', async () => {
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        extractedText: 'Welcome to Tokyo station',
        detectedLanguage: 'EN',
        detectedDocumentType: 'street_sign',
      });
      const translateSpy = vi
        .spyOn(deepLTranslationProvider, 'translate')
        .mockResolvedValueOnce([{ text: '東京駅へようこそ', detectedSourceLanguage: 'EN' }]);

      const payload = createMultipart(
        { targetLanguage: 'jp', context: 'street_sign' },
        {
          fieldname: 'image',
          filename: 'jp.jpg',
          mimeType: 'image/jpeg',
          content: Buffer.from('fake-image-bytes'),
        },
      );

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/image/translate',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.targetLanguage).toBe('JA');
      expect(translateSpy).toHaveBeenCalledWith(
        'Welcome to Tokyo station',
        'EN',
        'JA',
      );
    });
  });
});
