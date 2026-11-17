/**
 * The test guard (tests/setup/block-paid-apis.ts): no test reaches the developer's running servers or the tool
 * gateway configured in .env. Fails loudly if the guard is not installed.
 */
import { describe, expect, it } from 'vitest';
import { ClaudeToolsClient } from '../../src/integrations/claude/claude-tools.client.js';

interface Guard {
  blockedCalls: string[];
  blockedReason: (url: string) => string | null;
  active: boolean;
}
const guard = (globalThis as Record<string, unknown>).__liveCallGuard as Guard | undefined;
const live = process.env.LIVE_API_TESTS === '1';

describe.skipIf(live)('live-call guard', () => {
  it('is installed by the vitest setup', () => {
    expect(guard, 'tests/setup/block-paid-apis.ts is not in vitest setupFiles').toBeDefined();
    expect(guard!.active).toBe(true);
  });

  it('points the tool gateway at a fake host, never the .env backend', () => {
    expect(process.env.CLAUDE_TOOL_BASE_URL).toBe('http://tool-gateway.invalid');
    expect(process.env.TOOL_BASE_URL).toBe('http://tool-gateway.invalid');
    expect(process.env.CLAUDE_TOOL_BASE_URL).not.toMatch(/localhost|127\.0\.0\.1/);
  });

  it('blocks the dev servers and the env gateway, not fake gateways on random ports', () => {
    expect(guard!.blockedReason('http://localhost:3000/internal/tools/search_transport')).toMatch(/dev server localhost:3000/);
    expect(guard!.blockedReason('http://127.0.0.1:4000/v1/run')).toMatch(/dev server/);
    expect(guard!.blockedReason('http://localhost:8082/')).toMatch(/dev server/);
    expect(guard!.blockedReason('http://tool-gateway.invalid/internal/tools/search_stays')).toMatch(/tool gateway/);
    expect(guard!.blockedReason('https://serpapi.com/search')).toMatch(/paid API/);
    expect(guard!.blockedReason('http://127.0.0.1:53124/internal/tools/search_transport')).toBeNull();
    expect(guard!.blockedReason('https://api.frankfurter.app/latest')).toBeNull();
  });

  it('a fetch to localhost:3000 throws and is recorded for afterEach to fail the test', async () => {
    await expect(fetch('http://localhost:3000/internal/tools/search_transport', { method: 'POST' })).rejects.toThrow(/Blocked live call to the local dev server localhost:3000/);
    expect(guard!.blockedCalls).toEqual([expect.stringContaining('POST http://localhost:3000/internal/tools/search_transport')]);
    guard!.blockedCalls.length = 0; // this test made the call on purpose
  });

  it('a tool client with no base URL of its own (the old trip-planner graph) cannot reach a live gateway', async () => {
    const client = new ClaudeToolsClient();
    await expect(client.estimateCommute({ tripId: 't', from: 'Hyderabad', to: 'Goa', mode: 'cab' })).rejects.toThrow();
    expect(guard!.blockedCalls.some((c) => c.includes('tool-gateway.invalid'))).toBe(true);
    guard!.blockedCalls.length = 0;
  });
});
