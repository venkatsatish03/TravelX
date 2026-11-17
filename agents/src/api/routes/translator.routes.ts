import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { deepLTranslationProvider } from '../../agents/translator-agent/providers/deepl-translation.provider.js';
import {
  DetectLanguageSchema,
  FavoritePhraseSchema,
  MultipartImageTranslationSchema,
  PronunciationRequestSchema,
  StartConversationSchema,
  TranslateConversationTurnSchema,
  TranslateImageSchema,
  TranslateSpeechSchema,
  TranslateTextSchema,
} from '../../agents/translator-agent/schemas.js';
import { conversationTranslationService } from '../../agents/translator-agent/services/conversation-translation.service.js';
import { culturalContextService } from '../../agents/translator-agent/services/cultural-context.service.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_IMAGE_BYTES,
  imageTranslationService,
} from '../../agents/translator-agent/services/image-translation.service.js';
import { languageDetectionService } from '../../agents/translator-agent/services/language-detection.service.js';
import { phrasebookService } from '../../agents/translator-agent/services/phrasebook.service.js';
import { pronunciationService } from '../../agents/translator-agent/services/pronunciation.service.js';
import { speechTranslationService } from '../../agents/translator-agent/services/speech-translation.service.js';
import { translationHistoryService } from '../../agents/translator-agent/services/translation-history.service.js';
import { translationService } from '../../agents/translator-agent/services/translation.service.js';
import {
  ImageDocumentType,
  PhrasebookCategory,
  TranslationContext,
} from '../../agents/translator-agent/types.js';
import {
  BadRequestError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
} from '../../core/errors.js';

export const translatorRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Helper for Zod validation errors
  const formatZodErrors = (error: any) => ({
    error: 'Validation failed',
    code: 'VALIDATION_ERROR',
    message: 'Invalid request body provided',
    details: error.flatten(),
    fieldErrors: error.issues.map((issue: any) => ({
      field: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    })),
    timestamp: new Date().toISOString(),
  });

  // 1. Text Translation
  fastify.post('/translator/translate', async (request, reply) => {
    const parse = TranslateTextSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || undefined;
    const result = await translationService.translateText(parse.data.text, {
      ...parse.data,
      userId,
    });
    return reply.status(200).send(result);
  });

  // 2. Language Detection
  fastify.post('/translator/detect-language', async (request, reply) => {
    const parse = DetectLanguageSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await languageDetectionService.detectLanguage(parse.data.text);
    return reply.status(200).send(result);
  });

  // 3. Conversation - Start Session
  fastify.post('/translator/conversation/start', async (request, reply) => {
    const parse = StartConversationSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || undefined;
    const session = await conversationTranslationService.startSession(
      userId,
      parse.data.languageA,
      parse.data.languageB,
      parse.data.context,
      parse.data.speakerAName,
      parse.data.speakerBName,
    );
    return reply.status(201).send(session);
  });

  // 4. Conversation - Translate Turn
  fastify.post('/translator/conversation/translate', async (request, reply) => {
    const parse = TranslateConversationTurnSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await conversationTranslationService.translateTurn(
      parse.data.sessionId,
      parse.data.text,
      parse.data.speaker,
    );
    return reply.status(200).send(result);
  });

  // 5. Conversation - Get Session and History
  fastify.get('/translator/conversation/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const result = await conversationTranslationService.getSession(sessionId);
    return reply.status(200).send(result);
  });

  // 6. Conversation - Close Session
  fastify.delete('/translator/conversation/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const success = await conversationTranslationService.closeSession(sessionId);
    return reply.status(200).send({ success, sessionId });
  });

  // 7. Image Translation (Menus, Signs, Notices) - Supports Multipart and JSON
  fastify.post('/translator/image/translate', async (request, reply) => {
    // A. Handle multipart/form-data upload (e.g. Postman, Mobile, Web Form)
    if (request.isMultipart()) {
      let imageBuffer: Buffer | null = null;
      let mimeType: string | null = null;
      let fileCount = 0;
      let truncated = false;
      const textFields: Record<string, string> = {};

      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            fileCount++;
            if (fileCount > 1) {
              await part.toBuffer();
              continue;
            }
            if (part.fieldname === 'image') {
              mimeType = part.mimetype;
              const buf = await part.toBuffer();
              if ((part.file as any)?.truncated) {
                truncated = true;
              }
              imageBuffer = buf;
            } else {
              await part.toBuffer();
            }
          } else {
            textFields[part.fieldname] =
              typeof part.value === 'string' ? part.value : String(part.value ?? '');
          }
        }
      } catch (err: any) {
        if (
          err.code === 'FST_REQ_FILE_TOO_LARGE' ||
          err.code === 'FST_FILES_LIMIT' ||
          err.statusCode === 413 ||
          err.message?.includes('File size exceeds')
        ) {
          throw new PayloadTooLargeError('Image file size exceeds maximum allowed limit of 10MB.');
        }
        throw err;
      }

      if (truncated) {
        throw new PayloadTooLargeError('Image file size exceeds maximum allowed limit of 10MB.');
      }

      // 1. Validate image presence
      if (!imageBuffer || imageBuffer.length === 0) {
        throw new BadRequestError('Missing image file in multipart upload. Expected field: image.');
      }

      // 2. Validate MIME type
      const cleanMime = (mimeType || '').toLowerCase().trim();
      if (!ALLOWED_MIME_TYPES.includes(cleanMime)) {
        throw new UnsupportedMediaTypeError(
          `Unsupported image MIME type '${mimeType}'. Supported formats: ${ALLOWED_MIME_TYPES.join(', ')}.`,
        );
      }

      // 3. Validate image size
      if (imageBuffer.length > MAX_IMAGE_BYTES) {
        throw new PayloadTooLargeError('Image file size exceeds maximum allowed limit of 10MB.');
      }

      // 4. Validate multipart text fields using Zod
      const parseResult = MultipartImageTranslationSchema.safeParse(textFields);
      if (!parseResult.success) {
        return reply.status(400).send(formatZodErrors(parseResult.error));
      }

      const { targetLanguage, context, documentType } = parseResult.data;

      // 5. Context to documentType mapping
      let mappedDocType: ImageDocumentType = (documentType as ImageDocumentType) || 'general';
      if (!documentType && context) {
        if (context === 'restaurant' || context === 'menu') {
          mappedDocType = 'menu';
        } else if (context === 'transit' || context === 'transit_instructions') {
          mappedDocType = 'transit_instructions';
        } else if (context === 'street_sign' || context === 'directions') {
          mappedDocType = 'street_sign';
        } else if (context === 'ticket') {
          mappedDocType = 'ticket';
        } else if (context === 'public_notice') {
          mappedDocType = 'public_notice';
        } else if (context === 'document') {
          mappedDocType = 'document';
        }
      }

      try {
        const result = await imageTranslationService.translateImage(
          imageBuffer,
          cleanMime,
          mappedDocType,
          targetLanguage,
        );
        return reply.status(200).send(result);
      } finally {
        imageBuffer = null;
      }
    }

    // B. Handle application/json payload (Base64 encoded image)
    const parse = TranslateImageSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await imageTranslationService.translateImage(
      parse.data.image,
      parse.data.mimeType,
      parse.data.documentType,
      parse.data.targetLanguage,
    );
    return reply.status(200).send(result);
  });

  // 8. Speech Translation
  fastify.post('/translator/speech/translate', async (request, reply) => {
    const parse = TranslateSpeechSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || undefined;
    const result = await speechTranslationService.translateSpeech({
      ...parse.data,
      userId,
    });
    return reply.status(200).send(result);
  });

  // 9. Pronunciation Guidance
  fastify.post('/translator/pronunciation', async (request, reply) => {
    const parse = PronunciationRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await pronunciationService.getPronunciationGuide(
      parse.data.text,
      parse.data.targetLanguage,
    );
    return reply.status(200).send(result);
  });

  // 10. Languages Availability
  fastify.get('/translator/languages', async (request, reply) => {
    const { type } = request.query as { type?: 'source' | 'target' };
    const languages = await deepLTranslationProvider.getSupportedLanguages(type || 'target');
    return reply.status(200).send({ languages, count: languages.length });
  });

  // 11. Usage Metrics
  fastify.get('/translator/usage', async (_request, reply) => {
    if (!deepLTranslationProvider.isConfigured()) {
      return reply.status(503).send({
        error: 'DeepL API is not configured',
        code: 'PROVIDER_UNAVAILABLE',
        timestamp: new Date().toISOString(),
      });
    }

    const usage = await deepLTranslationProvider.getUsage();
    return reply.status(200).send(usage);
  });

  // 12. Phrasebook Categories
  fastify.get('/translator/phrasebook/categories', async (_request, reply) => {
    const categories = phrasebookService.getCategories();
    return reply.status(200).send({ categories });
  });

  // 13. Phrasebook Items
  fastify.get('/translator/phrasebook', async (request, reply) => {
    const { category, language, search, limit } = request.query as {
      category?: string;
      language?: string;
      search?: string;
      limit?: string;
    };

    const phrases = phrasebookService.getPhrases({
      category: category as PhrasebookCategory | undefined,
      language,
      search,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
    return reply.status(200).send({ phrases, count: phrases.length });
  });

  // 14. Phrasebook Favorites - Add
  fastify.post('/translator/phrasebook/favorites', async (request, reply) => {
    const parse = FavoritePhraseSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const favorite = await phrasebookService.addFavorite(
      userId,
      parse.data.phraseId,
      parse.data.category as PhrasebookCategory,
    );
    return reply.status(201).send(favorite);
  });

  // 15. Phrasebook Favorites - List
  fastify.get('/translator/phrasebook/favorites', async (request, reply) => {
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const favorites = await phrasebookService.getFavorites(userId);
    return reply.status(200).send({ favorites, count: favorites.length });
  });

  // 16. Phrasebook Favorites - Remove
  fastify.delete('/translator/phrasebook/favorites/:phraseId', async (request, reply) => {
    const { phraseId } = request.params as { phraseId: string };
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const success = await phrasebookService.removeFavorite(userId, phraseId);
    return reply.status(200).send({ success, phraseId });
  });

  // 17. Translation History - List
  fastify.get('/translator/history', async (request, reply) => {
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const { limit, offset } = request.query as { limit?: string; offset?: string };
    const history = await translationHistoryService.getHistory(
      userId,
      limit ? parseInt(limit, 10) : 50,
      offset ? parseInt(offset, 10) : 0,
    );
    return reply.status(200).send(history);
  });

  // 18. Translation History - Single
  fastify.get('/translator/history/:translationId', async (request, reply) => {
    const { translationId } = request.params as { translationId: string };
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const record = await translationHistoryService.getHistoryItem(translationId, userId);
    if (!record) {
      return reply.status(404).send({
        error: 'Translation history record not found',
        code: 'NOT_FOUND',
        timestamp: new Date().toISOString(),
      });
    }
    return reply.status(200).send(record);
  });

  // 19. Translation History - Delete Single
  fastify.delete('/translator/history/:translationId', async (request, reply) => {
    const { translationId } = request.params as { translationId: string };
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const success = await translationHistoryService.deleteHistoryItem(translationId, userId);
    return reply.status(200).send({ success, translationId });
  });

  // 20. Translation History - Clear All
  fastify.delete('/translator/history', async (request, reply) => {
    const userId = (request.headers['x-user-id'] as string) || 'default_user';
    const deletedCount = await translationHistoryService.clearHistory(userId);
    return reply.status(200).send({ success: true, deletedCount });
  });

  // 21. Cultural Communication Advice
  fastify.post('/translator/cultural-advice', async (request, reply) => {
    const body = request.body as {
      phrase?: string;
      country?: string;
      context?: TranslationContext;
    };
    if (!body?.phrase || !body?.country) {
      return reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        message: 'Both phrase and country are required.',
        timestamp: new Date().toISOString(),
      });
    }
    const advice = await culturalContextService.getAdvice(body.phrase, body.country, body.context);
    return reply.status(200).send(advice);
  });
};
