import { afterEach, describe, expect, it, vi } from 'vitest';
import { getJson } from './http.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getJson', () => {
  it('sends query params and headers and returns the parsed body', async () => {
    const fetchMock = vi.fn(async (_url: URL, _init: RequestInit) => json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const body = await getJson('demo', 'https://api.example.com/v1/x', { query: { q: 'a b', n: 2, skip: undefined }, headers: { 'X-Api-Key': 'k' } });
    expect(body).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.example.com/v1/x?q=a+b&n=2');
    expect(init?.headers).toMatchObject({ 'X-Api-Key': 'k' });
  });

  it('retries once on a 5xx and then succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({ ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getJson('demo', 'https://api.example.com/x')).toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after one retry on network errors', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getJson('demo', 'https://api.example.com/x')).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'demo failed',
      details: { provider: 'demo', status: null },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 4xx and reports the status', async () => {
    const fetchMock = vi.fn(async () => json({ error: 'bad' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getJson('demo', 'https://api.example.com/x?apiKey=secret')).rejects.toMatchObject({ details: { provider: 'demo', status: 404 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never puts the query string in the error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)));
    const err = await getJson('demo', 'https://api.example.com/x', { query: { api_key: 'top-secret' } }).catch((e: unknown) => e);
    expect(JSON.stringify(err)).not.toContain('top-secret');
    expect((err as Error).message).not.toContain('top-secret');
  });
});
