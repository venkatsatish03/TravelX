import dotenv from 'dotenv';
import { z } from 'zod';

// Load .env if present
dotenv.config();

const INSECURE_JWT_SECRETS = [
  'dev_secret_key_change_in_production_min_32_bytes',
  'replace_with_a_secure_random_secret_of_at_least_32_characters',
  'change_this_secret_in_production_environment_min_32_chars',
];

export const envSchema = z
  .object({
    APP_NAME: z.string().min(1).default('journey-ai-engine'),
    APP_ENV: z.enum(['development', 'staging', 'production', 'test']).default('development'),
    APP_HOST: z.string().min(1).default('0.0.0.0'),
    APP_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    DEBUG: z
      .string()
      .optional()
      .transform(val => val === 'true' || val === '1')
      .default('false'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // Security & Auth
    JWT_SECRET: z
      .string()
      .min(32, 'JWT_SECRET must be at least 32 characters long.')
      .default('dev_secret_key_change_in_production_min_32_bytes'),

    // CORS Configuration (JSON array or comma-separated list of origins)
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000,http://localhost:5173')
      .transform((val, ctx) => {
        const trimmed = val.trim();
        if (!trimmed) {
          return ['http://localhost:3000', 'http://localhost:5173'];
        }

        let origins: string[] = [];
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (!Array.isArray(parsed)) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'CORS_ORIGINS JSON must be an array of origin strings.',
              });
              return z.NEVER;
            }
            origins = parsed.map(item => String(item).trim()).filter(Boolean);
          } catch (err) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid JSON format in CORS_ORIGINS: ${(err as Error).message}`,
            });
            return z.NEVER;
          }
        } else {
          origins = trimmed
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
        }

        if (origins.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'CORS_ORIGINS must contain at least one valid origin.',
          });
          return z.NEVER;
        }

        for (const origin of origins) {
          if (origin === '*') continue;
          try {
            const parsed = new URL(origin);
            if (!parsed.protocol || !parsed.host) {
              throw new Error('Missing protocol or host');
            }
          } catch {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid origin URL in CORS_ORIGINS: '${origin}'. Expected valid URL (e.g. http://localhost:3000) or '*'.`,
            });
            return z.NEVER;
          }
        }

        return origins;
      }),

    // Groq AI Platform Configuration
    GROQ_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_groq_api_key_here' ? undefined : val)),
    GROQ_BASE_URL: z
      .string()
      .trim()
      .min(1)
      .default('https://api.groq.com')
      .transform(val => val.replace(/\/openai\/v1\/?$/, '').replace(/\/+$/, '') || 'https://api.groq.com'),
    GROQ_TEXT_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
    GROQ_REASONING_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
    GROQ_VISION_MODEL: z.string().min(1).default('qwen/qwen3.8-27b'),
    GROQ_TRANSCRIPTION_MODEL: z.string().min(1).default('whisper-large-v3'),

    // Google Gemini Configuration (Retained for graceful transition)
    GEMINI_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_gemini_api_key_here' ? undefined : val)),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.8-flash'),
    GEMINI_LIVE_MODEL: z.string().min(1).default('gemini-3.8-flash'),

    // Databases
    MONGODB_URI: z
      .string()
      .refine(
        val => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      )
      .default('mongodb://localhost:27017'),
    MONGODB_DATABASE: z.string().min(1).default('journey'),
    REDIS_URL: z
      .string()
      .refine(
        val => val.startsWith('redis://') || val.startsWith('rediss://'),
        'REDIS_URL must start with redis:// or rediss://',
      )
      .default('redis://localhost:6379'),

    // Optional External APIs (Do not block startup if unconfigured)
    GOOGLE_MAPS_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_google_maps_api_key_here' ? undefined : val)),
    WEATHER_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_weather_api_key_here' ? undefined : val)),
    TRANSLATION_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_translation_api_key_here' ? undefined : val)),

    // DeepL Translation API
    DEEPL_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_actual_deepl_api_key' ? undefined : val)),
    DEEPL_API_BASE_URL: z.string().trim().min(1).default('https://api-free.deepl.com'),

    // Amadeus Travel GDS API
    AMADEUS_CLIENT_ID: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined)),
    AMADEUS_CLIENT_SECRET: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined)),
    AMADEUS_HOSTNAME: z.string().trim().default('test.api.amadeus.com'),

    // SerpApi Google Flights API
    FLIGHT_SEARCH_PROVIDER: z.enum(['serpapi', 'amadeus', 'mock']).default('serpapi'),
    SERPAPI_API_KEY: z
      .string()
      .trim()
      .min(1)
      .optional()
      .or(z.literal('').transform(() => undefined))
      .transform(val => (val === 'your_serpapi_key' || val === 'your_serpapi_api_key_here' ? undefined : val)),
    SERPAPI_BASE_URL: z.string().trim().default('https://serpapi.com/search.json'),

    // Network & Provider Timeouts
    REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
    EXTERNAL_API_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  })
  .superRefine((data, ctx) => {
    if (data.APP_ENV === 'production') {
      const lowerSecret = data.JWT_SECRET.toLowerCase();
      const isPlaceholder =
        INSECURE_JWT_SECRETS.includes(data.JWT_SECRET) ||
        lowerSecret.includes('change_in_production') ||
        lowerSecret.includes('replace_with');

      if (isPlaceholder) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message:
            'Insecure placeholder JWT_SECRET cannot be used in production. Provide a cryptographically secure secret (minimum 32 characters).',
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(override?: Record<string, string | undefined>): EnvConfig {
  if (override) {
    return envSchema.parse({ ...process.env, ...override });
  }
  if (!cachedEnv) {
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetCachedEnv(): void {
  cachedEnv = null;
}

export type Env = EnvConfig;
export const env: EnvConfig = getEnv();

