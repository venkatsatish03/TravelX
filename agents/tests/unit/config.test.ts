import { describe, expect, it } from 'vitest';
import {
  AgentExecutionStatus,
  AgentName,
  DEFAULT_AGENT_TIMEOUT_MS,
  ExecutionMode,
  TravelIntent,
} from '../../src/config/constants.js';
import { envSchema, getEnv } from '../../src/config/env.js';
import { maskSensitiveString, sanitizeUri } from '../../src/core/security.js';

describe('Configuration & Constants', () => {
  it('should load default environment configuration', () => {
    const env = getEnv();
    expect(env.APP_NAME).toBe('journey-ai-engine');
    expect(typeof env.APP_PORT).toBe('number');
    expect(Array.isArray(env.CORS_ORIGINS)).toBe(true);
    expect(env.MONGODB_DATABASE).toBe('journey');
    expect(env.REQUEST_TIMEOUT_MS).toBe(15000);
    expect(env.EXTERNAL_API_MAX_RETRIES).toBe(3);
  });

  it('should define all 6 specialized agent names', () => {
    expect(AgentName.SAFETY).toBe('safety_agent');
    expect(AgentName.TRANSLATOR).toBe('translator_agent');
    expect(AgentName.DISRUPTION).toBe('disruption_agent');
    expect(AgentName.PROBLEM_SOLVER).toBe('problem_solver_agent');
    expect(AgentName.PERSONALIZATION).toBe('personalization_agent');
    expect(AgentName.VOICE).toBe('voice_agent');
  });

  it('should define standard agent execution statuses', () => {
    expect(AgentExecutionStatus.SUCCESS).toBe('success');
    expect(AgentExecutionStatus.FAILURE).toBe('failure');
    expect(AgentExecutionStatus.NOT_IMPLEMENTED).toBe('not_implemented');
  });

  it('should define travel intents and execution modes', () => {
    expect(TravelIntent.SAFETY_INQUIRY).toBe('safety_inquiry');
    expect(TravelIntent.FLIGHT_DISRUPTION).toBe('flight_disruption');
    expect(TravelIntent.COMPLEX_TRAVEL_DISRUPTION).toBe('complex_travel_disruption');
    expect(ExecutionMode.SINGLE).toBe('single');
    expect(ExecutionMode.MULTI).toBe('multi');
    expect(DEFAULT_AGENT_TIMEOUT_MS).toBe(15000);
  });

  // Requirement 3: GOVERNMENT_ADVISORY_API_URL must be completely removed
  it('should not contain GOVERNMENT_ADVISORY_API_URL in schema or config', () => {
    const parsed = envSchema.parse({
      JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
    });
    expect((parsed as Record<string, unknown>).GOVERNMENT_ADVISORY_API_URL).toBeUndefined();
  });

  // Requirement 4: CORS_ORIGINS parsing and validation
  describe('CORS_ORIGINS parsing and validation', () => {
    it('should parse valid JSON array of origins', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        CORS_ORIGINS: '["http://localhost:3000","http://localhost:5173","http://127.0.0.1:3000"]',
      });
      expect(parsed.CORS_ORIGINS).toEqual([
        'http://localhost:3000',
        'http://localhost:5173',
        'http://127.0.0.1:3000',
      ]);
    });

    it('should parse valid comma-separated list of origins', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        CORS_ORIGINS: 'https://journey.app, https://admin.journey.app',
      });
      expect(parsed.CORS_ORIGINS).toEqual(['https://journey.app', 'https://admin.journey.app']);
    });

    it('should accept wildcard * origin as string or JSON array', () => {
      const parsed1 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        CORS_ORIGINS: '*',
      });
      expect(parsed1.CORS_ORIGINS).toEqual(['*']);

      const parsed2 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        CORS_ORIGINS: '["*"]',
      });
      expect(parsed2.CORS_ORIGINS).toEqual(['*']);
    });

    it('should reject malformed JSON in CORS_ORIGINS', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
          CORS_ORIGINS: '["http://localhost:3000"', // Missing closing bracket
        }),
      ).toThrow(/Invalid JSON format in CORS_ORIGINS/);
    });

    it('should reject non-array JSON in CORS_ORIGINS', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
          CORS_ORIGINS: '{"origin": "http://localhost:3000"}',
        }),
      ).toThrow(/CORS_ORIGINS JSON must be an array/);
    });

    it('should reject invalid URL origin format', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
          CORS_ORIGINS: 'not-a-valid-origin-url',
        }),
      ).toThrow(/Invalid origin URL in CORS_ORIGINS/);
    });
  });

  // Requirement 5: JWT_SECRET validation and production enforcement
  describe('JWT_SECRET validation', () => {
    it('should accept a secure key of at least 32 characters in development', () => {
      const parsed = envSchema.parse({
        APP_ENV: 'development',
        JWT_SECRET: 'development_super_secure_secret_with_32_chars',
      });
      expect(parsed.JWT_SECRET).toBe('development_super_secure_secret_with_32_chars');
    });

    it('should reject JWT_SECRET shorter than 32 characters', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'short_secret_under_32_chars',
        }),
      ).toThrow(/JWT_SECRET must be at least 32 characters long/);
    });

    it('should reject default placeholder secret in production environment', () => {
      expect(() =>
        envSchema.parse({
          APP_ENV: 'production',
          JWT_SECRET: 'dev_secret_key_change_in_production_min_32_bytes',
        }),
      ).toThrow(/Insecure placeholder JWT_SECRET cannot be used in production/);

      expect(() =>
        envSchema.parse({
          APP_ENV: 'production',
          JWT_SECRET: 'replace_with_a_secure_random_secret_of_at_least_32_characters',
        }),
      ).toThrow(/Insecure placeholder JWT_SECRET cannot be used in production/);
    });

    it('should accept secure custom secret in production environment', () => {
      const secureProductionKey =
        'c0a80101_production_secret_key_with_sufficient_entropy_64_bytes_long';
      const parsed = envSchema.parse({
        APP_ENV: 'production',
        JWT_SECRET: secureProductionKey,
      });
      expect(parsed.JWT_SECRET).toBe(secureProductionKey);
    });
  });

  // Groq AI Platform Configuration
  describe('Groq AI Platform Configuration', () => {
    it('should accept undefined or empty GROQ_API_KEY without failing schema validation', () => {
      const parsed1 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
      });
      expect(parsed1.GROQ_API_KEY).toBeUndefined();

      const parsed2 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GROQ_API_KEY: '',
      });
      expect(parsed2.GROQ_API_KEY).toBeUndefined();

      const parsed3 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GROQ_API_KEY: 'your_groq_api_key_here',
      });
      expect(parsed3.GROQ_API_KEY).toBeUndefined();
    });

    it('should default to production-supported Groq models', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
      });
      expect(parsed.GROQ_BASE_URL).toBe('https://api.groq.com');
      expect(parsed.GROQ_TEXT_MODEL).toBe('openai/gpt-oss-120b');
      expect(parsed.GROQ_REASONING_MODEL).toBe('openai/gpt-oss-120b');
      expect(parsed.GROQ_VISION_MODEL).toBe('qwen/qwen3.8-27b');
      expect(parsed.GROQ_TRANSCRIPTION_MODEL).toBe('whisper-large-v3');
    });

    it('should validate and preserve custom Groq API configurations', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GROQ_API_KEY: 'gsk_test_api_key_123',
        GROQ_BASE_URL: 'https://custom.groq.proxy/v1',
        GROQ_TEXT_MODEL: 'llama-3.1-8b-instant',
        GROQ_VISION_MODEL: 'llama-3.2-11b-vision-preview',
        GROQ_TRANSCRIPTION_MODEL: 'whisper-large-v3-turbo',
      });
      expect(parsed.GROQ_API_KEY).toBe('gsk_test_api_key_123');
      expect(parsed.GROQ_BASE_URL).toBe('https://custom.groq.proxy/v1');
      expect(parsed.GROQ_TEXT_MODEL).toBe('llama-3.1-8b-instant');
      expect(parsed.GROQ_VISION_MODEL).toBe('llama-3.2-11b-vision-preview');
      expect(parsed.GROQ_TRANSCRIPTION_MODEL).toBe('whisper-large-v3-turbo');
    });
  });

  // Requirement 6 & 8: Gemini API and optional provider configuration
  describe('Gemini and Optional Provider Configuration', () => {
    it('should accept undefined or empty GEMINI_API_KEY without failing schema validation', () => {
      const parsed1 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
      });
      expect(parsed1.GEMINI_API_KEY).toBeUndefined();

      const parsed2 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GEMINI_API_KEY: '',
      });
      expect(parsed2.GEMINI_API_KEY).toBeUndefined();

      const parsed3 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GEMINI_API_KEY: 'your_gemini_api_key_here',
        GOOGLE_MAPS_API_KEY: 'your_google_maps_api_key_here',
      });
      expect(parsed3.GEMINI_API_KEY).toBeUndefined();
      expect(parsed3.GOOGLE_MAPS_API_KEY).toBeUndefined();
    });

    it('should default to supported gemini-3.8-flash model', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
      });
      expect(parsed.GEMINI_MODEL).toBe('gemini-3.8-flash');
      expect(parsed.GEMINI_LIVE_MODEL).toBe('gemini-3.8-flash');
    });

    it('should validate and preserve valid GEMINI_API_KEY and model configurations', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GEMINI_API_KEY: 'test-gemini-api-key',
        GEMINI_MODEL: 'gemini-1.5-pro',
        GEMINI_LIVE_MODEL: 'gemini-2.0-flash-exp',
      });
      expect(parsed.GEMINI_API_KEY).toBe('test-gemini-api-key');
      expect(parsed.GEMINI_MODEL).toBe('gemini-1.5-pro');
      expect(parsed.GEMINI_LIVE_MODEL).toBe('gemini-2.0-flash-exp');
    });

    it('should accept optional Google Maps, Weather, and Translation keys', () => {
      const parsed = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        GOOGLE_MAPS_API_KEY: 'maps-test-key',
        WEATHER_API_KEY: 'weather-test-key',
        TRANSLATION_API_KEY: 'trans-test-key',
      });
      expect(parsed.GOOGLE_MAPS_API_KEY).toBe('maps-test-key');
      expect(parsed.WEATHER_API_KEY).toBe('weather-test-key');
      expect(parsed.TRANSLATION_API_KEY).toBe('trans-test-key');
    });
  });

  // Requirement 7: Database and Redis configuration
  describe('Database and Redis configuration', () => {
    it('should accept standard mongodb:// and mongodb+srv:// URI schemes', () => {
      const parsed1 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        MONGODB_URI: 'mongodb://localhost:27017',
      });
      expect(parsed1.MONGODB_URI).toBe('mongodb://localhost:27017');

      const parsed2 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/journey',
      });
      expect(parsed2.MONGODB_URI).toBe('mongodb+srv://user:pass@cluster.mongodb.net/journey');
    });

    it('should reject invalid MongoDB URI protocol', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
          MONGODB_URI: 'http://localhost:27017',
        }),
      ).toThrow(/MONGODB_URI must start with mongodb:\/\/ or mongodb\+srv:\/\//);
    });

    it('should accept standard redis:// and rediss:// URI schemes', () => {
      const parsed1 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        REDIS_URL: 'redis://localhost:6379',
      });
      expect(parsed1.REDIS_URL).toBe('redis://localhost:6379');

      const parsed2 = envSchema.parse({
        JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
        REDIS_URL: 'rediss://user:secret@redis-cluster.cloud:6380',
      });
      expect(parsed2.REDIS_URL).toBe('rediss://user:secret@redis-cluster.cloud:6380');
    });

    it('should reject invalid Redis URL protocol', () => {
      expect(() =>
        envSchema.parse({
          JWT_SECRET: 'a_very_secure_long_secret_key_at_least_32_chars',
          REDIS_URL: 'http://localhost:6379',
        }),
      ).toThrow(/REDIS_URL must start with redis:\/\/ or rediss:\/\//);
    });
  });

  // Requirement 9: Credential sanitization
  describe('Credential Sanitization', () => {
    it('should sanitize credentials from MongoDB URIs', () => {
      const sanitized = sanitizeUri(
        'mongodb+srv://admin_user:super_secret_password@cluster0.mongodb.net/journey',
      );
      expect(sanitized).not.toContain('super_secret_password');
      expect(sanitized).toContain('***');
    });

    it('should sanitize credentials from Redis URIs', () => {
      const sanitized = sanitizeUri('redis://:super_redis_password@cache.internal:6379');
      expect(sanitized).not.toContain('super_redis_password');
      expect(sanitized).toContain('***');
    });

    it('should mask sensitive strings', () => {
      expect(maskSensitiveString('short')).toBe('********');
      expect(maskSensitiveString('AIzaFakeKeyForMaskingTestOnly0000000U6o')).toBe('AIz...U6o');
      expect(maskSensitiveString(null)).toBe('');
    });
  });
});
