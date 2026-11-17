/**
 * Production Centralized Groq Provider Client.
 *
 * Provides resilient, bounded-retry AI inference for:
 * - Text generation and reasoning (Llama 3.3 70B, DeepSeek R1)
 * - Multimodal vision and OCR (Qwen 3.8 27B Vision, Llama 3.2 Vision)
 * - Audio transcription (Whisper Large v3)
 * - Structured JSON output & classification
 */

import { randomUUID } from 'node:crypto';
import { Groq, toFile } from 'groq-sdk';
import { z } from 'zod';
import { ProviderUnavailableError } from '../../core/errors.js';
import { getLogger } from '../../core/logger.js';
import { getGroqConfig } from './groq.config.js';
import {
  GroqAuthenticationError,
  GroqError,
  GroqModelUnavailableError,
  GroqRateLimitError,
  GroqTimeoutError,
  GroqTranscriptionError,
  GroqVisionError,
} from './groq.errors.js';
import {
  GroqChatOptions,
  GroqClassificationResult,
  GroqClientConfig,
  GroqHealthStatus,
  GroqOcrResult,
  GroqTranscriptionResult,
  GroqVisionOptions,
  TokenUsage,
} from './groq.types.js';

const logger = getLogger('GroqClient');

export class GroqClient {
  private client: Groq | null = null;
  private readonly config: GroqClientConfig;
  private rateLimitedUntil: number | null = null;
  private lastTokenUsage?: TokenUsage;

  constructor(configOverride?: Partial<GroqClientConfig>) {
    this.config = getGroqConfig(configOverride);

    if (this.config.apiKey) {
      try {
        const cleanBase =
          this.config.baseURL.replace(/\/openai\/v1\/?$/, '').replace(/\/+$/, '') ||
          'https://api.groq.com';

        // Override process.env so groq-sdk does not re-append /openai/v1 internally
        if (process.env.GROQ_BASE_URL?.includes('/openai/v1')) {
          process.env.GROQ_BASE_URL = cleanBase;
        }

        this.client = new Groq({
          apiKey: this.config.apiKey,
          baseURL: cleanBase,
        });
        logger.info(
          {
            textModel: this.config.textModel,
            visionModel: this.config.visionModel,
            transcriptionModel: this.config.transcriptionModel,
            baseURL: cleanBase,
          },
          'Groq client initialized successfully',
        );
      } catch (err) {
        logger.warn(`Failed to initialize Groq SDK client: ${(err as Error).message}`);
        this.client = null;
      }
    }
  }

  public isConfigured(): boolean {
    return Boolean(this.config.apiKey && this.client !== null);
  }

  public isRateLimited(): boolean {
    if (this.rateLimitedUntil === null) return false;
    if (Date.now() >= this.rateLimitedUntil) {
      this.rateLimitedUntil = null;
      return false;
    }
    return true;
  }

  public getRateLimitResetTime(): Date | null {
    if (!this.isRateLimited() || this.rateLimitedUntil === null) return null;
    return new Date(this.rateLimitedUntil);
  }

  public resetRateLimitState(): void {
    this.rateLimitedUntil = null;
  }

  public getLastTokenUsage(): TokenUsage | undefined {
    return this.lastTokenUsage;
  }

  /**
   * Parses retry delay seconds from Groq error headers or response body.
   */
  private parseRetryDelay(err: unknown): number | undefined {
    const errorObj = err as {
      headers?: Record<string, string>;
      message?: string;
      error?: { message?: string };
    };
    const retryHeader = errorObj.headers?.['retry-after'] || errorObj.headers?.['retry-after-ms'];
    if (retryHeader) {
      const val = parseFloat(retryHeader);
      if (!isNaN(val)) {
        return retryHeader.includes('ms') ? Math.ceil(val / 1000) : Math.ceil(val);
      }
    }

    const msg = errorObj.message || errorObj.error?.message || '';
    const match = msg.match(/retry in (\d+(?:\.\d+)?)s/i) || msg.match(/try again in (\d+)s/i);
    if (match && match[1]) {
      return Math.ceil(parseFloat(match[1]));
    }
    return undefined;
  }

  /**
   * Normalizes low-level SDK/HTTP errors into typed Groq domain errors.
   */
  private normalizeError(err: unknown, modelName: string): Error {
    const errorObj = err as {
      status?: number;
      statusCode?: number;
      code?: string;
      message?: string;
    };
    const status = errorObj.status || errorObj.statusCode || 500;
    const msg = errorObj.message || 'Unknown Groq error';

    if (status === 401 || msg.includes('invalid_api_key') || msg.includes('Unauthorized')) {
      return new GroqAuthenticationError(
        'Groq API key is invalid or not configured. Set GROQ_API_KEY in .env.',
      );
    }

    if (status === 429 || msg.includes('rate_limit_exceeded') || msg.includes('Quota exceeded')) {
      const retryDelay = this.parseRetryDelay(err);
      return new GroqRateLimitError(retryDelay, `Groq rate limit exceeded: ${msg}`);
    }

    if (status === 404 || msg.includes('model_not_found') || msg.includes('does not exist')) {
      return new GroqModelUnavailableError(modelName, msg, 404);
    }

    if (msg.includes('timeout') || msg.includes('ETIMEDOUT') || msg.includes('aborted')) {
      return new GroqTimeoutError(this.config.timeoutMs);
    }

    return new GroqError(`Groq inference error: ${msg}`, 'GROQ_INFERENCE_ERROR', status);
  }

  /**
   * Executes an inference call with timeout, rate-limit check, and bounded exponential backoff.
   */
  private async executeWithRetry<T>(
    operationName: string,
    modelName: string,
    action: (client: Groq, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (!this.isConfigured() || !this.client) {
      throw new ProviderUnavailableError(
        'groq',
        'GROQ_API_KEY is not configured or client failed to initialize.',
      );
    }

    if (this.isRateLimited()) {
      const resetTime = this.getRateLimitResetTime();
      logger.warn(
        `Groq API call skipped: Rate limit cooldown active until ${resetTime?.toISOString()}`,
      );
      throw new GroqRateLimitError(
        this.rateLimitedUntil ? Math.ceil((this.rateLimitedUntil - Date.now()) / 1000) : 0,
        `Groq rate limit cooldown active until ${resetTime?.toISOString()}`,
      );
    }

    const maxRetries = this.config.maxRetries;
    let attempt = 0;

    while (attempt <= maxRetries) {
      const abortController = new AbortController();
      const timeoutId = setTimeout(() => abortController.abort(), this.config.timeoutMs);

      try {
        const result = await action(this.client, abortController.signal);
        clearTimeout(timeoutId);
        return result;
      } catch (err) {
        clearTimeout(timeoutId);
        const normalized = this.normalizeError(err, modelName);

        // Rate limit: handle cooldown or transient retry
        if (normalized instanceof GroqRateLimitError) {
          const delay = normalized.retryDelaySeconds || 5;
          this.rateLimitedUntil = Date.now() + delay * 1000;

          if (delay > 60) {
            // Sustained rate limit / quota cooldown
            logger.error(`Groq rate limit cooldown activated for ${delay}s on model ${modelName}`);
            throw normalized;
          }

          if (attempt < maxRetries) {
            attempt++;
            const backoffMs = Math.min(delay * 1000, 3000) + Math.random() * 300;
            logger.warn(
              `Groq rate limit (429) hit. Retrying attempt ${attempt}/${maxRetries} in ${Math.round(backoffMs)}ms...`,
            );
            await new Promise(res => setTimeout(res, backoffMs));
            continue;
          }
          throw normalized;
        }

        // Transient 5xx server errors: retry with backoff
        const isServerTransient =
          (err as { status?: number })?.status === 500 ||
          (err as { status?: number })?.status === 502 ||
          (err as { status?: number })?.status === 503;

        if (isServerTransient && attempt < maxRetries) {
          attempt++;
          const backoffMs = Math.pow(2, attempt) * 1000 + Math.random() * 400;
          logger.warn(
            `Groq server transient error (${(err as Error).message}). Retrying ${attempt}/${maxRetries} in ${Math.round(backoffMs)}ms...`,
          );
          await new Promise(res => setTimeout(res, backoffMs));
          continue;
        }

        logger.error(`Groq ${operationName} failed: ${normalized.message}`);
        throw normalized;
      }
    }

    throw new GroqError(
      `Groq ${operationName} failed after ${maxRetries} retries`,
      'GROQ_MAX_RETRIES_EXCEEDED',
      500,
    );
  }

  /**
   * Generates natural language text.
   */
  public async generateText(
    prompt: string,
    systemInstruction?: string,
    modelOverride?: string,
    options?: GroqChatOptions,
  ): Promise<string> {
    const model = modelOverride || options?.model || this.config.textModel;
    const correlationId = options?.correlationId || randomUUID();

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];

    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const doInference = async (targetModel: string) => {
      return this.executeWithRetry('generateText', targetModel, async (client, signal) => {
        const completion = await client.chat.completions.create(
          {
            model: targetModel,
            messages,
            temperature: options?.temperature ?? 0.2,
            max_tokens: options?.maxTokens ?? 2048,
            response_format: options?.jsonMode ? { type: 'json_object' } : undefined,
          },
          { signal },
        );

        if (completion.usage) {
          this.lastTokenUsage = {
            promptTokens: completion.usage.prompt_tokens,
            completionTokens: completion.usage.completion_tokens,
            totalTokens: completion.usage.total_tokens,
          };
        }

        logger.debug(
          { correlationId, model: targetModel, tokens: completion.usage?.total_tokens },
          'Groq text completion generated',
        );

        return completion.choices[0]?.message?.content?.trim() || '';
      });
    };

    try {
      return await doInference(model);
    } catch (err) {
      if (err instanceof GroqModelUnavailableError && model !== 'openai/gpt-oss-120b') {
        logger.warn(
          `Configured model '${model}' is unavailable on Groq account. Falling back to 'openai/gpt-oss-120b'.`,
        );
        return doInference('openai/gpt-oss-120b');
      }
      throw err;
    }
  }

  /**
   * Generates strictly validated structured JSON output matching a Zod schema.
   */
  public async generateStructuredOutput<T>(
    prompt: string,
    schema: z.ZodType<T>,
    systemInstruction?: string,
    modelOverride?: string,
  ): Promise<T> {
    const systemPrompt = [
      systemInstruction || 'You are a precise JSON generation assistant.',
      'Output STRICT JSON only matching the requested schema. Do not enclose the output in markdown fences, backticks, or explanatory commentary.',
    ].join('\n');

    const text = await this.generateText(prompt, systemPrompt, modelOverride, {
      jsonMode: true,
      temperature: 0.1,
    });

    const cleanJson = text
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/i, '')
      .trim();

    try {
      const parsed = JSON.parse(cleanJson);
      return schema.parse(parsed);
    } catch (parseErr) {
      logger.error(
        { error: (parseErr as Error).message, rawPreview: cleanJson.slice(0, 150) },
        'Failed to parse or validate Groq structured output',
      );
      throw new GroqError(
        `Failed to parse Groq response into expected structure: ${(parseErr as Error).message}`,
        'GROQ_SCHEMA_VALIDATION_ERROR',
        422,
        { raw: cleanJson },
      );
    }
  }

  /**
   * Classifies input text into one of the designated categories.
   */
  public async classify(
    input: string,
    categories: string[],
    systemInstruction?: string,
  ): Promise<GroqClassificationResult> {
    const prompt = `Classify the following text into exactly ONE of these categories:
Categories: [${categories.map(c => `"${c}"`).join(', ')}]

Input: "${input}"

Return STRICT JSON ONLY:
{
  "category": "one_exact_category_from_list",
  "confidence": 0.95,
  "explanation": "Brief reasoning"
}`;

    const schema = z.object({
      category: z.string(),
      confidence: z.number().min(0).max(1),
      explanation: z.string().optional(),
    });

    return this.generateStructuredOutput(
      prompt,
      schema,
      systemInstruction || 'You are an accurate categorization engine.',
    );
  }

  /**
   * Performs deep reasoning and analytical synthesis over unstructured input.
   */
  public async analyze(content: string, instructions: string): Promise<string> {
    const model = this.config.reasoningModel;
    return this.generateText(content, instructions, model);
  }

  /**
   * Performs multimodal vision inference on an image (base64).
   */
  public async generateWithVision(
    prompt: string,
    imageBase64: string,
    mimeType: string,
    systemInstruction?: string,
    modelOverride?: string,
    options?: GroqVisionOptions,
  ): Promise<string> {
    const model = modelOverride || options?.model || this.config.visionModel;
    const correlationId = options?.correlationId || randomUUID();

    return this.executeWithRetry('generateWithVision', model, async (client, signal) => {
      const dataUri = `data:${mimeType};base64,${imageBase64}`;

      const messages: Array<{
        role: 'system' | 'user';
        content:
          | string
          | Array<
              { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
            >;
      }> = [];

      if (systemInstruction) {
        messages.push({ role: 'system', content: systemInstruction });
      }

      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: {
              url: dataUri,
            },
          },
        ],
      });

      const completion = await client.chat.completions.create(
        {
          model,
          messages: messages as Parameters<typeof client.chat.completions.create>[0]['messages'],
          temperature: options?.temperature ?? 0.2,
          max_tokens: options?.maxTokens ?? 3000,
          response_format: options?.jsonMode ? { type: 'json_object' } : undefined,
        },
        { signal },
      );

      logger.debug(
        { correlationId, model, tokens: completion.usage?.total_tokens },
        'Groq vision completion generated',
      );

      return completion.choices[0]?.message?.content?.trim() || '';
    });
  }

  /**
   * Extracts text, structured sections, items, and layout details from an image via Groq Vision OCR.
   */
  public async extractTextFromImage(
    imageBase64: string,
    mimeType: string,
    options?: {
      documentTypeHint?: string;
      targetLanguage?: string;
      model?: string;
    },
  ): Promise<GroqOcrResult> {
    const startTime = Date.now();
    const model = options?.model || this.config.visionModel;
    const targetLang = options?.targetLanguage || 'EN';
    const typeHint = options?.documentTypeHint || 'unknown';

    const prompt = `You are an expert travel OCR and multimodal document analysis specialist powered by Groq Vision.
Analyze this travel image (e.g. restaurant menu, street sign, transport instruction, ticket, or public notice).
Document Type Hint: ${typeHint}
Target translation language for traveler: ${targetLang}

Tasks:
1. Extract all clearly visible text in its original script and reading order.
2. Determine the exact document type ('menu', 'street_sign', 'transit_instructions', 'ticket', 'public_notice', 'document', or 'general').
3. Detect the primary source language code (e.g. 'JA', 'FR', 'ES', 'IT', 'DE', 'ZH', 'KO', 'EN').
4. Identify sections, headings, labels, and text groupings.
5. If it is a restaurant menu:
   - Extract individual dish items with original name, description, price, and currency.
   - Look ONLY for explicitly visible allergen indications (e.g. peanuts, shellfish, gluten, dairy, pork, egg). Do NOT invent allergens.
   - If allergen safety is not explicitly verified by visible text, specify an explicit warning that cross-contamination or hidden ingredients may exist.
6. Identify any unreadable or uncertain regions explicitly.
7. Provide 1 to 2 short practical travel guidelines based on the image.

Return STRICT JSON ONLY:
{
  "detectedDocumentType": "menu",
  "detectedLanguage": "JA",
  "extractedText": "Full text in reading order",
  "sections": [
    { "title": "Main Dishes", "text": "...", "type": "section" }
  ],
  "items": [
    {
      "name": "Original dish or item name",
      "translatedName": "English translation if applicable",
      "description": "Short description",
      "price": "1200",
      "currency": "JPY",
      "category": "Main",
      "dietaryInfo": ["Vegetarian"],
      "visibleAllergens": ["Soy"],
      "notes": "Ask staff for allergy details"
    }
  ],
  "uncertainRegions": ["Uncertain or blurry regions if any"],
  "confidence": 0.95,
  "generalAdvice": ["Practical advice for traveler"],
  "allergenWarning": "Important: Do not rely solely on printed menus for severe allergies. Ask restaurant staff directly."
}
DO NOT output markdown backticks or commentary outside the JSON.`;

    try {
      const rawResponse = await this.generateWithVision(
        prompt,
        imageBase64,
        mimeType,
        'You are an expert OCR vision specialist. Output strictly valid JSON.',
        model,
        { jsonMode: true, temperature: 0.1 },
      );

      const cleanJson = rawResponse
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();

      const parsed = JSON.parse(cleanJson);
      const processingTimeMs = Date.now() - startTime;

      return {
        success: true,
        provider: 'groq',
        model,
        detectedLanguage: parsed.detectedLanguage || 'JA',
        extractedText: parsed.extractedText || '',
        sections: Array.isArray(parsed.sections) ? parsed.sections : [],
        items: Array.isArray(parsed.items) ? parsed.items : [],
        uncertainRegions: Array.isArray(parsed.uncertainRegions) ? parsed.uncertainRegions : [],
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : null,
        sourceMetadata: {
          provider: 'Groq Vision',
          status: 'live',
          processingTimeMs,
          modelUsed: model,
        },
        generalAdvice: Array.isArray(parsed.generalAdvice) ? parsed.generalAdvice : undefined,
        allergenWarning: parsed.allergenWarning,
      };
    } catch (err) {
      logger.error(`Groq Vision OCR failed: ${(err as Error).message}`);
      throw new GroqVisionError(
        `Failed to extract text from image via Groq Vision: ${(err as Error).message}`,
        { error: (err as Error).message },
      );
    }
  }

  /**
   * Transcribes audio speech using Groq Whisper.
   */
  public async transcribeAudio(
    audioBuffer: Buffer | Uint8Array,
    mimeType: string,
    options?: {
      language?: string;
      prompt?: string;
      model?: string;
    },
  ): Promise<GroqTranscriptionResult> {
    const model = options?.model || this.config.transcriptionModel;

    return this.executeWithRetry('transcribeAudio', model, async (client, signal) => {
      // Determine appropriate filename extension for mime type
      const ext = mimeType.includes('wav')
        ? 'audio.wav'
        : mimeType.includes('webm')
          ? 'audio.webm'
          : mimeType.includes('ogg')
            ? 'audio.ogg'
            : mimeType.includes('m4a') || mimeType.includes('mp4') || mimeType.includes('aac')
              ? 'audio.m4a'
              : 'audio.mp3';

      try {
        const file = await toFile(audioBuffer, ext, { type: mimeType });

        const transcription = await client.audio.transcriptions.create(
          {
            file,
            model,
            language: options?.language,
            prompt: options?.prompt,
            response_format: 'verbose_json',
          },
          { signal },
        );

        return {
          success: true,
          text: transcription.text || '',
          language: (transcription as { language?: string }).language,
          durationSeconds: (transcription as { duration?: number }).duration,
          provider: 'groq',
          model,
        };
      } catch (err) {
        throw new GroqTranscriptionError(`Whisper transcription failed: ${(err as Error).message}`);
      }
    });
  }

  /**
   * Lists available models from Groq account.
   */
  public async listModels(): Promise<string[]> {
    if (!this.isConfigured() || !this.client) {
      return [];
    }

    try {
      const response = await this.client.models.list();
      return response.data.map(m => m.id);
    } catch (err) {
      logger.warn(`Failed to list Groq models: ${(err as Error).message}`);
      return [];
    }
  }

  /**
   * Performs health check reporting configuration, rate limits, and model readiness.
   */
  public async healthCheck(): Promise<GroqHealthStatus> {
    const configured = this.isConfigured();
    const rateLimited = this.isRateLimited();
    const resetTime = this.getRateLimitResetTime()?.toISOString() || null;

    let status: GroqHealthStatus['status'] = 'ready';
    if (!configured) {
      status = 'unconfigured';
    } else if (rateLimited) {
      status = 'rate_limited';
    }

    return {
      provider: 'groq',
      configured,
      rateLimited,
      rateLimitResetTime: resetTime,
      models: {
        text: this.config.textModel,
        reasoning: this.config.reasoningModel,
        vision: this.config.visionModel,
        transcription: this.config.transcriptionModel,
      },
      status,
    };
  }
}

export const groqClient = new GroqClient();
