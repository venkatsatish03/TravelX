/**
 * Comprehensive Unit Test Suite for Centralized Groq Provider.
 */

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  GroqAuthenticationError,
  GroqClient,
  GroqError,
  GroqModelUnavailableError,
  GroqRateLimitError,
  GroqTimeoutError,
} from '../../src/integrations/groq/index.js';

describe('Groq Provider Layer — Unit Tests', () => {
  it('1. should report unconfigured when API key is missing or empty', () => {
    const client = new GroqClient({ apiKey: undefined });
    expect(client.isConfigured()).toBe(false);
    expect(client.isRateLimited()).toBe(false);
  });

  it('2. should initialize successfully when valid API key is provided', () => {
    const client = new GroqClient({ apiKey: 'gsk_dummy_test_key_12345' });
    expect(client.isConfigured()).toBe(true);
  });

  it('3. should generate text completion successfully', async () => {
    const client = new GroqClient({ apiKey: 'gsk_mock_key' });
    const clientAny = client as unknown as {
      client: {
        chat: {
          completions: {
            create: (...args: unknown[]) => Promise<unknown>;
          };
        };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockResolvedValue({
            choices: [{ message: { content: 'Tokyo is safe and clean.' } }],
            usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
          }),
        },
      },
    };

    const text = await client.generateText('Tell me about Tokyo');
    expect(text).toBe('Tokyo is safe and clean.');
    expect(client.getLastTokenUsage()?.totalTokens).toBe(16);
  });

  it('4. should generate and parse structured JSON output matching Zod schema', async () => {
    const client = new GroqClient({ apiKey: 'gsk_mock_key' });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    destination: 'Osaka',
                    country: 'Japan',
                    score: 9.5,
                  }),
                },
              },
            ],
            usage: { total_tokens: 25 },
          }),
        },
      },
    };

    const schema = z.object({
      destination: z.string(),
      country: z.string(),
      score: z.number(),
    });

    const result = await client.generateStructuredOutput('Plan Osaka trip', schema);
    expect(result.destination).toBe('Osaka');
    expect(result.country).toBe('Japan');
    expect(result.score).toBe(9.5);
  });

  it('5. should throw GroqError on invalid or malformed JSON output', async () => {
    const client = new GroqClient({ apiKey: 'gsk_mock_key' });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockResolvedValue({
            choices: [{ message: { content: 'This is not JSON at all' } }],
          }),
        },
      },
    };

    const schema = z.object({ destination: z.string() });
    await expect(client.generateStructuredOutput('Prompt', schema)).rejects.toThrow(GroqError);
  });

  it('6. should throw GroqAuthenticationError when API returns HTTP 401', async () => {
    const client = new GroqClient({ apiKey: 'gsk_invalid_key' });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue({
            status: 401,
            message: 'Invalid API Key provided',
          }),
        },
      },
    };

    await expect(client.generateText('Hello')).rejects.toThrow(GroqAuthenticationError);
  });

  it('7. should handle HTTP 429 rate limit and activate cooldown for sustained limits', async () => {
    const client = new GroqClient({ apiKey: 'gsk_key', maxRetries: 0 });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue({
            status: 429,
            message: 'Rate limit exceeded. Please retry in 120s',
          }),
        },
      },
    };

    await expect(client.generateText('Rate limit test')).rejects.toThrow(GroqRateLimitError);
    expect(client.isRateLimited()).toBe(true);
    expect(client.getRateLimitResetTime()).not.toBeNull();

    // Subsequent call is immediately blocked by rate limit cooldown
    await expect(client.generateText('Blocked call')).rejects.toThrow(GroqRateLimitError);

    client.resetRateLimitState();
    expect(client.isRateLimited()).toBe(false);
  });

  it('8. should retry transient errors up to maxRetries before throwing', async () => {
    const client = new GroqClient({ apiKey: 'gsk_key', maxRetries: 2 });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    const mockCreate = vi
      .fn()
      .mockRejectedValueOnce({ status: 503, message: 'Service Unavailable' })
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'Success on retry!' } }],
      });

    clientAny.client = {
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    };

    const result = await client.generateText('Retry prompt');
    expect(result).toBe('Success on retry!');
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('9. should normalize HTTP 404 model errors into GroqModelUnavailableError', async () => {
    const client = new GroqClient({ apiKey: 'gsk_key', maxRetries: 0 });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue({
            status: 404,
            message: 'The model llama-old does not exist or is deprecated',
          }),
        },
      },
    };

    await expect(client.generateText('Prompt', undefined, 'llama-old')).rejects.toThrow(
      GroqModelUnavailableError,
    );
  });

  it('10. should classify text accurately using structured classify method', async () => {
    const client = new GroqClient({ apiKey: 'gsk_key' });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    category: 'flight',
                    confidence: 0.98,
                    explanation: 'Mentions flight cancellation',
                  }),
                },
              },
            ],
          }),
        },
      },
    };

    const res = await client.classify('My flight NH880 was cancelled', [
      'flight',
      'baggage',
      'safety',
    ]);
    expect(res.category).toBe('flight');
    expect(res.confidence).toBe(0.98);
  });

  it('11. should normalize timeout errors into GroqTimeoutError', async () => {
    const client = new GroqClient({ apiKey: 'gsk_key', maxRetries: 0 });
    const clientAny = client as unknown as {
      client: {
        chat: { completions: { create: (...args: unknown[]) => Promise<unknown> } };
      };
    };

    clientAny.client = {
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue({
            message: 'Request aborted or timeout after 15000ms',
          }),
        },
      },
    };

    await expect(client.generateText('Prompt')).rejects.toThrow(GroqTimeoutError);
  });

  it('12. should report accurate health status and model mapping', async () => {
    const client = new GroqClient({ apiKey: 'gsk_mock_key' });
    const health = await client.healthCheck();

    expect(health.provider).toBe('groq');
    expect(health.configured).toBe(true);
    expect(health.rateLimited).toBe(false);
    expect(health.status).toBe('ready');
    expect(health.models.text).toBe('openai/gpt-oss-120b');
    expect(health.models.vision).toBe('qwen/qwen3.8-27b');
    expect(health.models.transcription).toBe('whisper-large-v3');
  });
});
