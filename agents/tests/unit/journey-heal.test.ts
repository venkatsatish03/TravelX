/**
 * Replan mode, action 'heal' (disruption agent).
 * Runs /v1/run against saved tool responses only: any request that is not a saved tool call fails the test,
 * so nothing here can reach a live provider.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../../src/app.js';
import { AgentResponse } from '../../src/shared/contracts/agent.js';
import {
  Journey,
  MIN_EVENT_BUFFER_MIN,
  validateJourney,
} from '../../src/shared/contracts/journey.js';
import { enveloped } from '../helpers/backend-envelope.js';

type Saved = { match: Record<string, string>; response: unknown };
type Fixture = {
  journey: Record<string, any>;
  tools: Record<'search_transport' | 'search_stays' | 'estimate_commute', Saved[]>;
};

const fixture: Fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../fixtures/tools/heal-hyd-chennai.json', import.meta.url)),
    'utf8',
  ),
);
const TOOL_BASE = 'http://tools.heal.test';

function placeName(v: unknown): string {
  return typeof v === 'string' ? v : ((v as { name?: string })?.name ?? '');
}

describe('replan heal (disruption_agent)', () => {
  let app: any;
  let calls: Array<{ tool: string; body: any }>;
  let tools: Fixture['tools'];

  beforeAll(async () => {
    app = await buildApp();
  });

  beforeEach(() => {
    calls = [];
    tools = JSON.parse(JSON.stringify(fixture.tools));
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      enveloped(async (url: any, init?: any) => {
        const u = String(url);
        if (u === `${TOOL_BASE}/internal/agent-events`) return new Response('{}', { status: 200 });
        const m = u.match(/^http:\/\/tools\.heal\.test\/internal\/tools\/(\w+)$/);
        if (!m) throw new Error(`Blocked a request that is not a saved tool call: ${u}`);
        const tool = m[1] as keyof Fixture['tools'];
        const body = JSON.parse(init?.body ?? '{}');
        calls.push({ tool, body });
        const saved = (tools[tool] ?? []).find(s =>
          Object.entries(s.match).every(
            ([k, v]) =>
              (k === 'from' || k === 'to' || k === 'near' ? placeName(body[k]) : body[k]) === v,
          ),
        );
        if (!saved) throw new Error(`No saved ${tool} response for ${JSON.stringify(body)}`);
        return new Response(JSON.stringify(saved.response), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
  });

  afterEach(() => vi.restoreAllMocks());

  function journeyWith(statuses: Record<string, string>) {
    const j = JSON.parse(JSON.stringify(fixture.journey));
    for (const s of j.stages) if (statuses[s.id]) s.status = statuses[s.id];
    return j;
  }

  async function heal(
    currentJourney: any,
    change: any,
    preferences: any = {},
    agent = 'disruption_agent',
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/run',
      payload: {
        requestId: 'req_heal_test',
        userId: 'usr_heal',
        tripId: currentJourney.tripId,
        agent,
        mode: 'replan',
        message: 'Heal the journey',
        context: {
          toolBaseUrl: TOOL_BASE,
          authToken: 'test_token',
          currentJourney,
          change,
          preferences,
        },
        approval: null,
      },
    });
    expect(res.statusCode).toBe(200);
    return AgentResponse.parse(JSON.parse(res.payload));
  }

  function expectReachable(journey: Journey) {
    const events = journey.stages
      .filter(s => s.kind === 'event')
      .map(s => ({ id: s.id, label: s.event!.label, at: s.event!.at }));
    expect(validateJourney(journey, { events }).errors).toEqual([]);
    journey.stages.forEach((s, i) => {
      const prev = journey.stages[i - 1];
      if (s.kind === 'event' && prev && prev.kind !== 'event') {
        expect((Date.parse(s.startAt) - Date.parse(prev.endAt)) / 60000).toBeGreaterThanOrEqual(
          MIN_EVENT_BUFFER_MIN,
        );
      }
    });
  }

  it('replaces a delayed train that has not left with the cheapest flight that still makes the interview', async () => {
    const current = journeyWith({});
    const body = await heal(current, {
      stageId: 'e1-train',
      action: 'heal',
      signal: { kind: 'delay', minutes: 90, source: 'railradar' },
      reason: 'Train running late',
    });

    expect(body.status).toBe('success');
    expect(body.warnings[0]).toBe(
      'Train 12760 Charminar Express is 90 min late. Moved you to IndiGo 6E 6112 to reach your 10:00 visa interview.',
    );
    const journey = Journey.parse(body.data.journey);
    expect(journey.version).toBe(4);
    expectReachable(journey);

    // Stages before the affected one come back exactly as sent, status included.
    expect((body.data.journey as any).stages[0]).toEqual(current.stages[0]);
    // The later leg was still fine, so it is unchanged too.
    const ids = journey.stages.map(s => s.id);
    expect(ids).toEqual([
      'e1-to-station',
      'e1-event-h4-to-airport',
      'e1-event-h4-flight',
      'e1-event-h4-to-stay',
      'e1-event-h4-stay',
      'e1-event-h4-to-venue',
      'e1-event',
      'e2-to-venue-local',
      'e2-event',
    ]);
    // order is renumbered around the new stages; nothing else changes.
    const noOrder = ({ order: _o, ...rest }: any) => rest;
    expect(noOrder((body.data.journey as any).stages.at(-2))).toEqual(noOrder(current.stages[4]));
    expect(noOrder((body.data.journey as any).stages.at(-1))).toEqual(noOrder(current.stages[5]));

    // 6E 553 is cheaper but leaves too soon to board; the delayed train is never offered back.
    const flight = journey.stages.find(s => s.id === 'e1-event-h4-flight')!;
    expect(flight.title).toBe('IndiGo 6E 6112');
    expect(flight.amount).toBe(4212);
    expect(journey.stages.find(s => s.kind === 'stay')!.title).toBe('Hotel Le Grand Chennai');
    expect(journey.stages.some(s => s.title === '12760 Charminar Express')).toBe(false);

    // Every new stage came from a tool: trains first (no preference), then flights.
    expect(
      calls.filter(c => c.tool === 'search_transport').map(c => `${c.body.mode}:${c.body.date}`),
    ).toEqual(['train:2026-11-19', 'train:2026-11-20', 'flight:2026-11-19']);
    expect(calls.find(c => c.tool === 'search_transport')!.body).toMatchObject({
      departAfter: '2026-11-19T17:35:00+05:30',
      arriveBy: '2026-11-20T09:30:00+05:30',
    });
    expect(journey.totals.startAt).toBe(journey.stages[0].startAt);
  });

  it('searches the preferred mode first and stops there when it works', async () => {
    const body = await heal(
      journeyWith({}),
      { stageId: 'e1-train', action: 'heal', signal: { kind: 'cancel', source: 'railradar' } },
      { transport: { preferred: ['flight'], avoid: [] } },
    );
    expect(body.status).toBe('success');
    expect(body.warnings[0]).toBe(
      'Train 12760 Charminar Express is cancelled. Moved you to IndiGo 6E 6112 to reach your 10:00 visa interview.',
    );
    expect(calls.filter(c => c.tool === 'search_transport').map(c => c.body.mode)).toEqual([
      'flight',
    ]);
  });

  it('keeps an on-board delayed train and only re-times the cab when the buffer still holds', async () => {
    const current = journeyWith({ 'e1-train': 'on_board' });
    // The backend has already moved the on-board train's end time.
    current.stages[1].endAt = '2026-11-20T08:30:00+05:30';
    const body = await heal(current, {
      stageId: 'e1-train',
      action: 'heal',
      signal: { kind: 'delay', minutes: 30 },
    });

    expect(body.status).toBe('success');
    expect(body.warnings[0]).toBe(
      'Train 12760 Charminar Express is 30 min late. You still make your 10:00 visa interview; later stages were re-timed.',
    );
    const stages = (body.data.journey as any).stages;
    expect(stages[1]).toEqual(current.stages[1]);
    expect(stages[2]).toMatchObject({
      id: 'e1-to-venue',
      startAt: '2026-11-20T08:40:00+05:30',
      endAt: '2026-11-20T09:05:00+05:30',
    });
    expect(stages.slice(3)).toEqual(current.stages.slice(3));
    expect(calls).toEqual([]);
    expectReachable(Journey.parse(body.data.journey));
  });

  it('fails with the reason when an on-board train is too late for any cab to make the interview', async () => {
    const current = journeyWith({ 'e1-train': 'on_board' });
    current.stages[1].endAt = '2026-11-20T09:30:00+05:30';
    const body = await heal(current, {
      stageId: 'e1-train',
      action: 'heal',
      signal: { kind: 'delay', minutes: 90 },
    });

    expect(body.status).toBe('failed');
    expect(body.data.journey).toBeUndefined();
    // One line for the traveller first (also data.alert), then the planner's reason.
    expect(body.warnings[0]).toMatch(/^Train 12760 Charminar Express is 90 min late\. You'll reach your 10:00 visa interview at 09:\d\d, only \d+ min before it starts, and no faster way was found\.$/);
    expect((body.data as any).alert).toBe(body.warnings[0]);
    expect(body.warnings[1]).toContain('25 min cab from Chennai Central');
    expect(body.warnings[1]).toContain('under 30 min before 10:00');
  });

  it('fails instead of inventing an option when no tool result arrives in time', async () => {
    tools.search_transport.find(
      s => s.match.mode === 'flight' && s.match.date === '2026-11-19',
    )!.response = {
      title: 'Flights',
      subtitle: 'SerpApi Google Flights',
      filters: [],
      cards: (fixture.tools.search_transport[2].response as any).cards.filter(
        (c: any) => c.name === 'IndiGo 6E 553',
      ),
    };
    const body = await heal(journeyWith({}), {
      stageId: 'e1-train',
      action: 'heal',
      signal: { kind: 'cancel' },
    });

    expect(body.status).toBe('failed');
    expect(body.warnings[0]).toBe(
      "Train 12760 Charminar Express is cancelled, and we couldn't find another way to make your 10:00 visa interview in time.",
    );
    expect(body.warnings[1]).toMatch(/^No option from Hyderabad Deccan reaches Visa interview/);
    expect(body.warnings[1]).toContain(
      'IndiGo 6E 553 leaves 18:05, too soon to board from Hyderabad Deccan',
    );
    expect(body.warnings[1]).toContain('12604 Hyderabad Chennai Express arrives 09:40, too late');
  });

  it('absorbs a traveller running late for the station cab when the train can still be boarded', async () => {
    const current = journeyWith({ 'e1-to-station': 'planned' });
    const body = await heal(current, {
      stageId: 'e1-to-station',
      action: 'heal',
      signal: { kind: 'running_late', minutes: 10 },
    });

    expect(body.status).toBe('success');
    expect(body.warnings[0]).toBe(
      'You are running 10 min late for your cab to Hyderabad Deccan. You still make your 10:00 visa interview; later stages were re-timed.',
    );
    const stages = (body.data.journey as any).stages;
    expect(stages[0]).toMatchObject({
      startAt: '2026-11-19T17:20:00+05:30',
      endAt: '2026-11-19T17:45:00+05:30',
    });
    expect(stages.slice(1)).toEqual(current.stages.slice(1));
    expect(calls).toEqual([]);
  });

  it('is also accepted when the backend sends heal to trip_planner_agent', async () => {
    const body = await heal(
      journeyWith({}),
      { stageId: 'e1-train', action: 'heal', signal: { kind: 'cancel' } },
      {},
      'trip_planner_agent',
    );
    expect(body.status).toBe('success');
    expect(body.warnings[0]).toContain('Moved you to IndiGo 6E 6112');
  });

  it('rejects a delay signal without minutes', async () => {
    const body = await heal(journeyWith({}), {
      stageId: 'e1-train',
      action: 'heal',
      signal: { kind: 'delay' },
    });
    expect(body.status).toBe('failed');
    expect(body.warnings[0]).toContain(
      'signal.minutes: delay and running_late signals need minutes',
    );
    expect(calls).toEqual([]);
  });

  it('refuses to heal an event stage', async () => {
    const body = await heal(journeyWith({}), {
      stageId: 'e1-event',
      action: 'heal',
      signal: { kind: 'weather' },
    });
    expect(body.status).toBe('failed');
    expect(body.warnings[0]).toContain('is an event at a fixed time');
  });
});
