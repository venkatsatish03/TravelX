import { afterEach, describe, expect, it, vi } from 'vitest';

const never = <T>() => new Promise<T>(() => {});

vi.mock('../shared/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../shared/config.js')>();
  return { ...real, config: { ...real.config, AI_SERVICE_URL: 'http://ai.invalid', REDIS_URL: 'redis://redis.invalid:6379' } };
});
vi.mock('../shared/mongoose.js', () => ({ checkMongoHealth: () => never<boolean>() }));
vi.mock('../shared/redis.js', () => ({ getRedis: () => ({ ping: () => never<string>() }) }));
vi.mock('../providers/index.js', () => ({ providerStatus: () => never() }));

const { deepHealth } = await import('./health.js');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('deepHealth', () => {
  it('answers within 3 s and reports down when everything hangs', async () => {
    vi.stubGlobal('fetch', () => never<Response>());
    const started = Date.now();
    const health = await deepHealth();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(health).toMatchObject({ mongo: 'down', redis: 'down', ai: 'down', providers: { error: 'quota unavailable' } });
  });

  it('reports the AI service as down on a non-2xx health check', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 503 }));
    expect((await deepHealth()).ai).toBe('down');
  });
});
