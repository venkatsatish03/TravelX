import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import {
  AuthenticationError,
  PayloadTooLargeError,
  ProviderUnavailableError,
  UnsupportedMediaTypeError,
  ValidationError,
} from '../../src/core/errors.js';
import {
  DeepLTranslationProvider,
  deepLTranslationProvider,
} from '../../src/agents/translator-agent/providers/deepl-translation.provider.js';
import {
  geminiContextProvider,
  groqContextProvider,
} from '../../src/agents/translator-agent/providers/groq-context.provider.js';
import { conversationTranslationService } from '../../src/agents/translator-agent/services/conversation-translation.service.js';
import { culturalContextService } from '../../src/agents/translator-agent/services/cultural-context.service.js';
import { imageTranslationService } from '../../src/agents/translator-agent/services/image-translation.service.js';
import { phrasebookService } from '../../src/agents/translator-agent/services/phrasebook.service.js';
import { pronunciationService } from '../../src/agents/translator-agent/services/pronunciation.service.js';
import { speechTranslationService } from '../../src/agents/translator-agent/services/speech-translation.service.js';
import { translationHistoryService } from '../../src/agents/translator-agent/services/translation-history.service.js';
import { translationService } from '../../src/agents/translator-agent/services/translation.service.js';
import { LanguageUtils } from '../../src/agents/translator-agent/utils/language-utils.js';
import { TextNormalizer } from '../../src/agents/translator-agent/utils/text-normalizer.js';
import { TranslationValidator } from '../../src/agents/translator-agent/utils/translation-validator.js';
import { translatorAgent } from '../../src/agents/translator-agent/agent.js';
import { createInitialState } from '../../src/orchestration/state.js';
import { geminiClient } from '../../src/integrations/gemini/client.js';

describe('Translator Agent — Comprehensive Test Suite', () => {
  beforeEach(() => {
    translationService.clearCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // --- 1. Language & Text Utilities ---
  describe('Language & Text Utilities', () => {
    it('1. should normalize target language codes to DeepL canonical standards', () => {
      expect(LanguageUtils.normalizeTargetLanguage('en')).toBe('EN-US');
      expect(LanguageUtils.normalizeTargetLanguage('english')).toBe('EN-US');
      expect(LanguageUtils.normalizeTargetLanguage('en-gb')).toBe('EN-GB');
      expect(LanguageUtils.normalizeTargetLanguage('ja')).toBe('JA');
      expect(LanguageUtils.normalizeTargetLanguage('japanese')).toBe('JA');
      expect(LanguageUtils.normalizeTargetLanguage('fr')).toBe('FR');
      expect(LanguageUtils.normalizeTargetLanguage('es')).toBe('ES');
      expect(LanguageUtils.normalizeTargetLanguage('pt')).toBe('PT-BR');
    });

    it('2. should detect script types accurately', () => {
      expect(LanguageUtils.detectScript('こんにちは')).toBe('japanese');
      expect(LanguageUtils.detectScript('新宿駅')).toBe('japanese');
      expect(LanguageUtils.detectScript('안녕하세요')).toBe('korean');
      expect(LanguageUtils.detectScript('Where is the station?')).toBe('latin');
      expect(LanguageUtils.detectScript('北京欢迎你')).toBe('chinese');
    });

    it('3. should clean and normalize travel terms', () => {
      expect(TextNormalizer.clean('  Please   help   me.  ')).toBe('Please help me.');
      expect(TextNormalizer.normalizeTravelTerms('train stn. w/ wifi')).toBe(
        'train station with wifi',
      );
      expect(TextNormalizer.isTranslatable('123')).toBe(true);
      expect(TextNormalizer.isTranslatable('   ')).toBe(false);
    });

    it('4. should validate translations against error responses', () => {
      expect(TranslationValidator.isValidTranslation('Hello', 'Bonjour')).toBe(true);
      expect(TranslationValidator.isValidTranslation('Hello', 'Quota exceeded')).toBe(false);
      expect(TranslationValidator.isValidTranslation('Hello', '')).toBe(false);
    });
  });

  // --- 2. DeepL Provider ---
  describe('DeepL Provider', () => {
    it('5. should correctly configure Free and Pro base URLs', () => {
      const freeProvider = new DeepLTranslationProvider(
        'mock-key:fx',
        'https://api-free.deepl.com/v2/translate',
      );
      expect((freeProvider as any).baseUrl).toBe('https://api-free.deepl.com');
      expect(freeProvider.isProAccount()).toBe(false);

      const proProvider = new DeepLTranslationProvider('mock-pro-key', 'https://api.deepl.com');
      expect((proProvider as any).baseUrl).toBe('https://api.deepl.com');
      expect(proProvider.isProAccount()).toBe(true);
    });

    it('6. should translate single text successfully with DeepL mock', async () => {
      const provider = new DeepLTranslationProvider('mock-key:fx');
      const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          translations: [{ detected_source_language: 'EN', text: '最寄りの駅はどこですか？' }],
        }),
      } as any);

      const res = await provider.translate('Where is the nearest station?', 'EN', 'JA');
      expect(res).toHaveLength(1);
      expect(res[0].text).toBe('最寄りの駅はどこですか？');
      expect(res[0].detectedSourceLanguage).toBe('EN');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('7. should handle DeepL 403 authorization failure with AuthenticationError', async () => {
      const provider = new DeepLTranslationProvider('invalid-key');
      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        text: async () => 'Authorization failure',
      } as any);

      await expect(provider.translate('Hello', 'EN', 'JA')).rejects.toThrow(AuthenticationError);
    });

    it('8. should handle DeepL 456 quota exceeded with ProviderUnavailableError', async () => {
      const provider = new DeepLTranslationProvider('quota-key:fx');
      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 456,
        statusText: 'Quota Exceeded',
        text: async () => 'Character limit reached',
      } as any);

      await expect(provider.translate('Hello', 'EN', 'JA')).rejects.toThrow(
        ProviderUnavailableError,
      );
    });

    it('9. should handle DeepL batch translation in single request', async () => {
      const provider = new DeepLTranslationProvider('mock-key:fx');
      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          translations: [
            { detected_source_language: 'EN', text: 'こんにちは' },
            { detected_source_language: 'EN', text: 'ありがとう' },
          ],
        }),
      } as any);

      const res = await provider.translate(['Hello', 'Thank you'], 'EN', 'JA');
      expect(res).toHaveLength(2);
      expect(res[0].text).toBe('こんにちは');
      expect(res[1].text).toBe('ありがとう');
    });

    it('10. should parse DeepL usage metrics accurately', async () => {
      const provider = new DeepLTranslationProvider('mock-key:fx');
      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          character_count: 50000,
          character_limit: 500000,
        }),
      } as any);

      const usage = await provider.getUsage();
      expect(usage.characterCount).toBe(50000);
      expect(usage.characterLimit).toBe(500000);
      expect(usage.percentUsed).toBe(10);
      expect(usage.isPro).toBe(false);
    });
  });

  // --- 3. Pronunciation & Cultural Guidance ---
  describe('Pronunciation & Cultural Context', () => {
    it('11. should provide romanization and syllable breakdown for Japanese travel phrases', async () => {
      const guide = await pronunciationService.getPronunciationGuide(
        '最寄りの駅はどこですか？',
        'JA',
      );
      expect(guide.romanization).toContain('Moyori no eki wa doko desu ka?');
      expect(guide.syllables.length).toBeGreaterThan(0);
      expect(guide.originalText).toBe('最寄りの駅はどこですか？');
    });

    it('12. should return cultural communication advice with non-verbal etiquette and cautions', async () => {
      const etiquette = await culturalContextService.getSituationalEtiquette(
        'ordering at a restaurant in Tokyo',
        'JA',
      );
      expect(etiquette.recommendedPhrase).toContain('注文をお願いします');
      expect(etiquette.culturalContext).toContain('waitstaff');
      expect(etiquette.nonVerbalCues).toBeDefined();
      expect(etiquette.relevantCaution).toContain('tipping');
    });
  });

  // --- 4. Conversation Translation ---
  describe('Conversation Translation', () => {
    it('13. should manage alternating traveler and local dialogue turns with session history', async () => {
      // Mock DeepL for conversation
      vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
        const u = String(url);
        if (u.includes('/translate')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              translations: [
                { detected_source_language: 'EN', text: '新宿駅へはどう行けばいいですか？' },
              ],
            }),
          } as any;
        }
        return { ok: true, json: async () => ({}) } as any;
      });

      const session = await conversationTranslationService.startSession(
        'user_test_convo',
        'EN',
        'JA',
        'taxi',
      );

      expect(session.sessionId).toBeDefined();
      expect(session.languageA).toBe('EN-US');
      expect(session.languageB).toBe('JA');

      // Traveler turn
      const turn1 = await conversationTranslationService.translateTurn(
        session.sessionId,
        'How do I get to Shinjuku Station?',
        'traveler',
      );

      expect(turn1.message.translatedText).toBe('新宿駅へはどう行けばいいですか？');
      expect(turn1.session.messageCount).toBe(1);

      // Verify session retrieval
      const retrieved = await conversationTranslationService.getSession(session.sessionId);
      expect(retrieved.messages).toHaveLength(1);

      // Close session
      await conversationTranslationService.closeSession(session.sessionId);
    });
  });

  // --- 5. Multimodal Image Translation ---
  describe('Image Translation', () => {
    it('14. should reject oversized images exceeding 10MB', async () => {
      // 15MB fake base64
      const oversized = 'A'.repeat(15 * 1024 * 1024);
      await expect(
        imageTranslationService.translateImage(oversized, 'image/jpeg', 'menu', 'EN'),
      ).rejects.toThrow(PayloadTooLargeError);
    });

    it('15. should reject unsupported image MIME types', async () => {
      await expect(
        imageTranslationService.translateImage('base64data', 'application/pdf', 'document', 'EN'),
      ).rejects.toThrow(UnsupportedMediaTypeError);
    });

    it('16. should extract menu items with explicit allergen and price intelligence', async () => {
      // Mock Gemini analyzeImage
      vi.spyOn(geminiContextProvider, 'isAvailable').mockReturnValue(true);
      vi.spyOn(geminiContextProvider, 'analyzeImage').mockResolvedValueOnce({
        detectedDocumentType: 'menu',
        detectedLanguage: 'JA',
        extractedText: '豚骨ラーメン 850円 (ピーナッツ油使用)',
        menuItems: [
          {
            originalDishName: '豚骨ラーメン',
            translatedDishName: 'Tonkotsu Ramen',
            description: 'Rich pork bone broth ramen',
            price: '850',
            currency: 'JPY',
            dietaryInfo: ['Pork'],
            visibleAllergens: ['Peanuts', 'Soy', 'Wheat'],
            cautionAdvice:
              'Explicitly prepared with peanut oil. Do not consume if allergic to peanuts.',
          },
        ],
        generalAdvice: ['Staff should be notified of severe nut allergies.'],
        allergenWarning: 'Contains peanut oil alert on item 1.',
      });

      const res = await imageTranslationService.translateImage(
        Buffer.from('fake_image_bytes').toString('base64'),
        'image/jpeg',
        'menu',
        'EN',
      );

      expect(res.documentType).toBe('menu');
      expect(res.menuItems).toHaveLength(1);
      expect(res.menuItems![0].translatedDishName).toBe('Tonkotsu Ramen');
      expect(res.menuItems![0].visibleAllergens).toContain('Peanuts');
      expect(res.allergenWarning).toBeDefined();
    });
  });

  // --- 6. Speech & Voice Translation ---
  describe('Speech Translation', () => {
    it('17. should validate 16-bit linear PCM audio chunks and calculate duration', async () => {
      // 16000 samples/sec * 2 bytes/sample * 0.5s = 16000 bytes
      const validChunk = Buffer.alloc(16000);

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          translations: [{ detected_source_language: 'EN', text: '駅はどこですか？' }],
        }),
      } as any);

      const res = await speechTranslationService.translateSpeech({
        audioBase64: validChunk.toString('base64'),
        targetLanguage: 'JA',
      });

      expect(res.durationMs).toBe(500);
      expect(res.translatedText).toBe('駅はどこですか？');
    });

    it('18. should reject odd-byte audio chunks violating 16-bit PCM specification', async () => {
      const oddChunk = Buffer.alloc(15);
      await expect(
        speechTranslationService.translateSpeech({
          audioBase64: oddChunk.toString('base64'),
          targetLanguage: 'JA',
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  // --- 7. Phrasebook & History ---
  describe('Phrasebook & History', () => {
    it('19. should list 15 travel categories and filter phrases by category and language', () => {
      const categories = phrasebookService.getCategories();
      expect(categories).toHaveLength(15);
      expect(categories.some(c => c.id === 'allergies')).toBe(true);
      expect(categories.some(c => c.id === 'lost_passport')).toBe(true);

      const allergyPhrases = phrasebookService.getPhrases({
        category: 'allergies',
        language: 'JA',
      });
      expect(allergyPhrases.length).toBeGreaterThan(0);
      expect(allergyPhrases[0].originalPhrase).toContain('peanut allergy');
    });

    it('20. should search phrases by keyword', () => {
      const found = phrasebookService.getPhrases({ search: 'taxi' });
      expect(found.length).toBeGreaterThan(0);
      expect(found.some(p => p.category === 'taxi')).toBe(true);
    });

    it('21. should support user favorites persistence and removal with user isolation', async () => {
      const userId = 'user_fav_test_1';
      const fav = await phrasebookService.addFavorite(userId, 'ph_greet_1', 'greetings');
      expect(fav.phraseId).toBe('ph_greet_1');

      const list = await phrasebookService.getFavorites(userId);
      expect(list.some(p => p.id === 'ph_greet_1')).toBe(true);

      // Verify user isolation (another user sees 0 favorites)
      const listOther = await phrasebookService.getFavorites('other_user_2');
      expect(listOther).toHaveLength(0);

      // Remove favorite
      const removed = await phrasebookService.removeFavorite(userId, 'ph_greet_1');
      expect(removed).toBe(true);
    });

    it('22. should persist translation history and support deletion', async () => {
      const userId = 'user_hist_test';
      const saved = await translationHistoryService.getHistory(userId);
      const initialCount = saved.total;

      await translationService.translateText('Hello world', {
        targetLanguage: 'JA',
        userId,
      });

      const updated = await translationHistoryService.getHistory(userId);
      expect(updated.total).toBe(initialCount + 1);

      // Clear history
      const deleted = await translationHistoryService.clearHistory(userId);
      expect(deleted).toBeGreaterThanOrEqual(1);

      const cleared = await translationHistoryService.getHistory(userId);
      expect(cleared.total).toBe(0);
    });
  });

  // --- 8. LangGraph Agent Execution ---
  describe('LangGraph Agent Integration', () => {
    it('23. should execute standard translation query via TranslatorAgent', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          translations: [{ detected_source_language: 'EN', text: '新宿駅までお願いします' }],
        }),
      } as any);

      const state = createInitialState(
        'u_trans_agent',
        's_trans_agent',
        'Please take me to Shinjuku Station',
        {},
        { country: 'Japan', destination: 'Tokyo' },
        AgentName.TRANSLATOR,
      );

      const response = await translatorAgent.execute(state);
      expect(response.agentName).toBe(AgentName.TRANSLATOR);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect((response.result as any).translatedText).toBe('新宿駅までお願いします');
      expect((response.result as any).providerUsed).toBe('deepl');
    });

    it('24. should route cultural etiquette query and return non-verbal guidance', async () => {
      const state = createInitialState(
        'u_trans_agent',
        's_trans_agent',
        'What is the polite etiquette to order food at a restaurant in Japan?',
        {},
        { country: 'Japan', destination: 'Tokyo' },
        AgentName.TRANSLATOR,
      );

      const response = await translatorAgent.execute(state);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect((response.result as any).operation).toBe('cultural_communication');
      expect((response.result as any).culturalNotes.length).toBeGreaterThan(0);
    });

    it('25. should continue working with DeepL even if Gemini is quota-exhausted', async () => {
      // Force Gemini quota exhaustion
      vi.spyOn(geminiClient, 'isQuotaExhausted').mockReturnValue(true);

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          translations: [{ detected_source_language: 'EN', text: 'こんにちは' }],
        }),
      } as any);

      const res = await translationService.translateText('Hello', {
        targetLanguage: 'JA',
      });

      expect(res.translatedText).toBe('こんにちは');
      expect(res.providerUsed).toBe('deepl');
    });
  });

  // --- 8. Translation Integrity, Validation & Mixed-Language Preservations ---
  describe('Translation Integrity, Validation & Mixed-Language Preservations', () => {
    it('26. should validate explicit source language and reject invalid codes with ValidationError', () => {
      expect(() => LanguageUtils.validateSourceLanguage('klingon')).toThrow(ValidationError);
      expect(() => LanguageUtils.validateSourceLanguage('xyz')).toThrow(ValidationError);
      expect(() => LanguageUtils.validateSourceLanguage('unknown')).toThrow(ValidationError);
    });

    it('27. should validate explicit target language and reject unsupported codes with ValidationError', () => {
      expect(() => LanguageUtils.validateTargetLanguage('invalid-target')).toThrow(ValidationError);
      expect(() => LanguageUtils.validateTargetLanguage('abc')).toThrow(ValidationError);
      expect(() => LanguageUtils.validateTargetLanguage('')).toThrow(ValidationError);
    });

    it('28. should permit omitted, auto, and detect source languages for automatic detection', () => {
      expect(LanguageUtils.validateSourceLanguage(undefined)).toBeUndefined();
      expect(LanguageUtils.validateSourceLanguage('auto')).toBeUndefined();
      expect(LanguageUtils.validateSourceLanguage('detect')).toBeUndefined();
      expect(LanguageUtils.isAutoDetectSource(undefined)).toBe(true);
      expect(LanguageUtils.isAutoDetectSource('auto')).toBe(true);
      expect(LanguageUtils.isAutoDetectSource('detect')).toBe(true);
      expect(LanguageUtils.isAutoDetectSource('EN')).toBe(false);
    });

    it('29. should reject empty or whitespace-only text with ValidationError', async () => {
      await expect(
        translationService.translateText('   ', { targetLanguage: 'JA' }),
      ).rejects.toThrow(ValidationError);
      await expect(
        translationService.translateText('', { targetLanguage: 'JA' }),
      ).rejects.toThrow(ValidationError);
    });

    it('30. should preserve mixed-language Japanese + English input and track untranslated segments', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'Please take me to Tokyo Station.', detectedSourceLanguage: 'JA' },
        { text: 'Please take me to Tokyo Station.', detectedSourceLanguage: 'EN' },
      ]);

      const res = await translationService.translateText(
        '東京駅までお願いします. Please take me to Tokyo Station.',
        { targetLanguage: 'EN-US' },
      );

      // Both sentences must be preserved in translation
      expect(res.translatedText).toBe(
        'Please take me to Tokyo Station. Please take me to Tokyo Station.',
      );
      expect(res.segments).toBeDefined();
      expect(res.segments).toHaveLength(2);
      expect(res.segments![0].originalText).toBe('東京駅までお願いします.');
      expect(res.segments![0].isTranslated).toBe(true);
      expect(res.segments![1].originalText).toBe('Please take me to Tokyo Station.');
      expect(res.segments![1].isTranslated).toBe(false);

      // Untranslated segment is tracked
      expect(res.untranslatedSegments).toBeDefined();
      expect(res.untranslatedSegments).toHaveLength(1);
      expect(res.untranslatedSegments![0].text).toBe('Please take me to Tokyo Station.');
      expect(res.untranslatedSegments![0].reason).toBe('already_target_language');
      expect(res.providerUsed).toBe('deepl');
    });

    it('31. should preserve mixed-language Hindi + English input without dropping segments', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'Hello!', detectedSourceLanguage: 'HI' },
        { text: 'Where is the hotel?', detectedSourceLanguage: 'EN' },
      ]);

      const res = await translationService.translateText('नमस्ते! Where is the hotel?', {
        targetLanguage: 'EN-US',
      });

      expect(res.translatedText).toBe('Hello! Where is the hotel?');
      expect(res.segments).toHaveLength(2);
      expect(res.untranslatedSegments).toHaveLength(1);
      expect(res.untranslatedSegments![0].text).toBe('Where is the hotel?');
      expect(res.untranslatedSegments![0].reason).toBe('already_target_language');
    });

    it('32. should preserve user-provided context and not overwrite it with inferred context', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: '東京駅まで連れて行ってください', detectedSourceLanguage: 'EN' },
      ]);

      const res = await translationService.translateText('Please take me to Tokyo Station', {
        targetLanguage: 'JA',
        context: 'Travel assistance in Japan',
      });

      // User context must not be overwritten by inferred 'transit' or 'taxi'
      expect(res.userProvidedContext).toBe('Travel assistance in Japan');
      expect(res.effectiveTranslationContext).toBe('Travel assistance in Japan');
      expect(res.context).toBe('Travel assistance in Japan');
      expect(res.inferredContext).toBe('transit');
    });

    it('33. should infer context when user-provided context is absent or general', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'タクシーをお願いします', detectedSourceLanguage: 'EN' },
      ]);

      const res = await translationService.translateText('Can you call me a taxi?', {
        targetLanguage: 'JA',
        context: 'general',
      });

      expect(res.userProvidedContext).toBeUndefined();
      expect(res.inferredContext).toBe('taxi');
      expect(res.effectiveTranslationContext).toBe('taxi');
      expect(res.context).toBe('taxi');
    });

    it('34. should report confidence as null with type unavailable for DeepL text translations', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'こんにちは', detectedSourceLanguage: 'EN' },
      ]);

      const res = await translationService.translateText('Hello', {
        targetLanguage: 'JA',
      });

      expect(res.confidence).toBeNull();
      expect(res.confidenceDetails).toBeDefined();
      expect(res.confidenceDetails?.score).toBeNull();
      expect(res.confidenceDetails?.type).toBe('unavailable');
    });

    it('35. should distinguish verified from generated cultural guidance', async () => {
      // Verified curated guidance
      const curated = culturalContextService.getCuratedAdvice('restaurant', 'JA');
      expect(curated).toBeDefined();
      expect(curated?.source).toBe('verified');

      // Generated situational guidance fallback
      vi.spyOn(groqContextProvider, 'getSituationalEtiquette').mockResolvedValueOnce({
        situation: 'asking for directions in a quiet residential alley',
        targetLanguage: 'JA',
        recommendedPhrase: 'すみません、道を教えていただけますか？',
        formalityLevel: 'polite',
        culturalContext: 'Keep voice lowered in quiet residential neighborhoods.',
        nonVerbalCues: ['Slight bow'],
        phrasesToAvoid: ['Shouting'],
        alternativeWording: [],
      });

      const advice = await culturalContextService.getSituationalEtiquette(
        'asking for directions in a quiet residential alley',
        'JA',
      );
      expect(advice.source).toBe('generated');
    });

    it('36. should propagate DeepL failures without silently switching providers', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockRejectedValueOnce(
        new ProviderUnavailableError('deepl', 'DeepL connection failed'),
      );

      await expect(
        translationService.translateText('Hello', { targetLanguage: 'JA' }),
      ).rejects.toThrow(ProviderUnavailableError);
    });

    it('37. should support formality levels and batch translation without hardcoded confidence', async () => {
      vi.spyOn(deepLTranslationProvider, 'isConfigured').mockReturnValue(true);
      vi.spyOn(deepLTranslationProvider, 'translate').mockResolvedValueOnce([
        { text: 'Guten Tag', detectedSourceLanguage: 'EN' },
        { text: 'Wie geht es Ihnen?', detectedSourceLanguage: 'EN' },
      ]);

      const batch = await translationService.translateBatch(
        ['Good day', 'How are you?'],
        'DE',
      );

      expect(batch).toHaveLength(2);
      expect(batch[0].translatedText).toBe('Guten Tag');
      expect(batch[0].confidence).toBeNull();
      expect(batch[0].confidenceDetails?.type).toBe('unavailable');
      expect(batch[1].translatedText).toBe('Wie geht es Ihnen?');
      expect(batch[1].confidence).toBeNull();
    });
  });
});
