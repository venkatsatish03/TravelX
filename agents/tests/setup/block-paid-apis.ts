/**
 * Test guard: no test may call a paid or metered API, or the developer's running servers (their quotas are small).
 *
 * - Any fetch to a paid host fails at once, as if the provider were down, so code under test takes its
 *   "provider unavailable" path.
 * - The tool gateway is pointed at an unreachable fake host (CLAUDE_TOOL_BASE_URL / TOOL_BASE_URL), so code that
 *   falls back to the env (the old trip-planner graph) can never reach the backend on localhost:3000, which calls
 *   RailRadar and SerpApi for real. Tests that need a gateway start a fake one on a random 127.0.0.1 port.
 * - A fetch to the local dev servers (:3000 backend, :4000, :8082) or to the fake gateway host fails, and the test
 *   that made it fails loudly in afterEach even if the code under test caught the error.
 * Set LIVE_API_TESTS=1 to allow live calls on purpose.
 * Free public sources (government advisories, OpenSky, USGS, Frankfurter, OSM) are not blocked.
 */
import { afterEach } from 'vitest';

const PAID_HOSTS = [
  'serpapi.com',
  'api.groq.com',
  'api-free.deepl.com',
  'api.deepl.com',
  'api.openweathermap.org',
  'api.amadeus.com',
  'test.api.amadeus.com',
  'generativelanguage.googleapis.com',
  'maps.googleapis.com',
];

/** The developer's running servers: the backend tool gateway (3000), 4000 and the Expo dev server (8082). */
export const DEV_SERVER_PORTS = ['3000', '4000', '8082'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
/** Where tests send the tool gateway when they don't start a fake one: never resolves, never reaches anything. */
export const FAKE_TOOL_GATEWAY = 'http://tool-gateway.invalid';

export const LIVE_API_TESTS = process.env.LIVE_API_TESTS === '1';

function isPaid(host: string): boolean {
  return PAID_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Why a URL must not be called from a test, or null. */
export function blockedReason(url: string): string | null {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null; // relative or invalid URL: let fetch decide
  }
  if (isPaid(target.hostname)) return `paid API ${target.hostname}`;
  if (target.hostname === new URL(FAKE_TOOL_GATEWAY).hostname) return `the tool gateway from the env (${url})`;
  if (LOCAL_HOSTS.has(target.hostname) && DEV_SERVER_PORTS.includes(target.port)) return `the local dev server ${target.host}`;
  return null;
}

/** Live calls a test tried and the guard stopped; afterEach fails the test that made them. */
export const blockedCalls: string[] = [];
/** For tests of the guard itself (importing this file again would wrap fetch twice). */
(globalThis as Record<string, unknown>).__liveCallGuard = { blockedCalls, blockedReason, active: !LIVE_API_TESTS };

if (!LIVE_API_TESTS) {
  for (const key of ['CLAUDE_TOOL_BASE_URL', 'TOOL_BASE_URL']) process.env[key] = FAKE_TOOL_GATEWAY;
  for (const key of ['CLAUDE_AUTH_TOKEN', 'AUTH_TOKEN']) process.env[key] = 'test-token-not-valid-anywhere';

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    const why = blockedReason(url);
    if (why) {
      blockedCalls.push(`${init?.method ?? 'GET'} ${url} (${why})`);
      throw new TypeError(`Blocked live call to ${why} in tests (set LIVE_API_TESTS=1 to allow)`);
    }
    return realFetch(input, init);
  }) as typeof fetch;

  afterEach(() => {
    // Paid hosts stay a soft block (provider-down path); the gateway and dev servers are always a failure.
    const live = blockedCalls.splice(0).filter((c) => !/\(paid API /.test(c));
    if (live.length) {
      throw new Error(`This test tried to reach a live server. Mock it or start a fake gateway:\n  ${live.join('\n  ')}`);
    }
  });
}
