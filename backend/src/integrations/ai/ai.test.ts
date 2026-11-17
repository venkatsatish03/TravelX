import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const ids = vi.hoisted(() => ({
  aarav: '64b000000000000000000001',
  chennai: '64c000000000000000000001',
  araku: '64c000000000000000000002',
}));

const mocks = vi.hoisted(() => ({
  toolInvocationCreate: vi.fn(async () => ({})),
  searchTransport: vi.fn(),
  executionFindOne: vi.fn(),
  executionFindById: vi.fn(),
  savePlanVersion: vi.fn(),
  emitToTrip: vi.fn(),
  userFindById: vi.fn(),
  preferencesFindOne: vi.fn(),
}));

vi.mock('../../shared/models.js', () => ({
  ToolInvocation: { create: mocks.toolInvocationCreate },
  AgentExecution: { findOne: mocks.executionFindOne, findById: mocks.executionFindById },
  User: { findById: mocks.userFindById },
  UserPreferences: { findOne: mocks.preferencesFindOne },
}));

vi.mock('../../shared/sockets.js', () => ({
  attachSockets: vi.fn(),
  emitToTrip: mocks.emitToTrip,
  emitToUser: vi.fn(),
}));

vi.mock('../../modules/trips/trips.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../modules/trips/trips.service.js')>();
  const { AppError } = await import('../../shared/contracts/errors.js');
  const place = (label: string, lat?: number, lng?: number) => ({ label, ...(lat === undefined ? {} : { lat, lng }) });
  const dates = { startDate: new Date('2026-11-10T18:30:00.000Z'), endDate: new Date('2026-11-12T18:29:59.999Z') };
  const trips: Record<string, Record<string, unknown> & { _id: string; slug: string }> = {
    chennai: {
      _id: ids.chennai,
      slug: 'chennai',
      ownerId: ids.aarav,
      participants: [{ userId: ids.aarav }],
      travellers: 2,
      origin: place('Nizampet, Hyderabad', 17.4986, 78.3797),
      destinations: [place('Chennai', 13.0801, 80.2808)],
      ...dates,
      criticalEvents: [{ label: 'Visa interview', date: new Date('2026-11-12T04:30:00.000Z'), mustArriveBefore: new Date('2026-11-12T04:30:00.000Z') }],
    },
    araku: { _id: ids.araku, slug: 'araku', participants: [], criticalEvents: [], travellers: 1, origin: place('Hyderabad'), destinations: [place('Araku Valley')], ...dates },
  };
  return {
    ...real,
    findTrip: vi.fn(async (idOrSlug: string) => {
      const trip = Object.values(trips).find((t) => t.slug === idOrSlug || t._id === idOrSlug);
      if (!trip) throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
      return trip;
    }),
    assertTripMember: vi.fn(),
    savePlanVersion: mocks.savePlanVersion,
  };
});

vi.mock('../../modules/journey/journey.agent.js', () => ({ applyPlannedTrip: vi.fn(), saveAgentJourney: vi.fn() }));

vi.mock('../../providers/tools.js', () => ({ toolHandlers: { search_transport: mocks.searchTransport } }));

const { buildApp } = await import('../../apps/build-app.js');
const { signToolToken } = await import('./tokens.js');
const { sanitise } = await import('./tools.routes.js');

const trainResult = {
  title: 'Trains to Chennai',
  subtitle: '2 options',
  filters: ['All'],
  cards: [
    {
      id: 'train-12604',
      mode: 'train',
      name: 'Hyderabad–Chennai Express',
      travelClass: '3A',
      amount: 1850,
      depart: '17:30',
      arrive: '05:45',
      departAt: '2026-11-11T17:30:00+05:30',
      arriveAt: '2026-11-12T05:45:00+05:30',
      duration: '12h 15m',
      durationMin: 735,
      from: 'Secunderabad',
      tag: 'Best value',
      tone: 'ok',
      note: 'Arrives before 10 AM',
      valueState: 'estimate',
      retrievedAt: '2026-11-10T10:00:00.000Z',
    },
  ],
};

const HOP = { from: 'Hyderabad', to: 'Chennai', date: '2026-11-11' };

function toolToken(tripId: string): string {
  return signToolToken({ sub: ids.aarav, tripId, requestId: 'req-1' });
}

describe('POST /internal/tools/:name', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mocks.toolInvocationCreate.mockClear();
    mocks.searchTransport.mockReset();
    mocks.searchTransport.mockResolvedValue(trainResult);
  });

  function callTool(name: string, token: string | undefined, payload: unknown) {
    return app.inject({
      method: 'POST',
      url: `/internal/tools/${name}`,
      headers: token ? { authorization: `Bearer ${token}`, 'x-correlation-id': 'corr-1' } : { 'x-correlation-id': 'corr-1' },
      payload: payload as object,
    });
  }

  it('returns train cards and writes one ToolInvocation', async () => {
    const res = await callTool('search_transport', toolToken('chennai'), { tripId: 'chennai', ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'success', data: trainResult });
    expect(mocks.searchTransport).toHaveBeenCalledWith(
      { tripId: 'chennai', ...HOP, mode: 'train' },
      { userId: ids.aarav, tripId: 'chennai', correlationId: 'corr-1' },
    );
    expect(mocks.toolInvocationCreate).toHaveBeenCalledTimes(1);
    expect(mocks.toolInvocationCreate).toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: 'corr-1', tool: 'search_transport', agentRequestId: 'req-1', result: 'success' }),
    );
  });

  it('accepts a trip id when the token holds the slug', async () => {
    const res = await callTool('search_transport', toolToken('chennai'), { tripId: ids.chennai, ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a token for another trip with 403 TOOL_SCOPE_DENIED', async () => {
    const res = await callTool('search_transport', toolToken('araku'), { tripId: 'chennai', ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'TOOL_SCOPE_DENIED' });
    expect(mocks.searchTransport).not.toHaveBeenCalled();
    expect(mocks.toolInvocationCreate).toHaveBeenCalledWith(expect.objectContaining({ result: 'blocked' }));
  });

  it('rejects a bad token with 401 and still audits it', async () => {
    const res = await callTool('search_transport', 'garbage', { tripId: 'chennai', ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(mocks.toolInvocationCreate).toHaveBeenCalledWith(expect.objectContaining({ result: 'blocked' }));
  });

  it('rejects a user token used as a tool token', async () => {
    const { signUserToken } = await import('../../shared/http.js');
    const res = await callTool('search_transport', signUserToken(ids.aarav), { tripId: 'chennai', ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an unknown tool with 404 TOOL_NOT_FOUND', async () => {
    const res = await callTool('book_everything', toolToken('chennai'), { tripId: 'chennai' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'TOOL_NOT_FOUND' });
  });

  it.each(['rank_plans', 'save_plan_draft', 'get_weather', 'get_route', 'search_places'])('removed tool %s is 404 TOOL_NOT_FOUND and never runs', async (name) => {
    const res = await callTool(name, toolToken('chennai'), { tripId: 'chennai', near: 'Chennai', place: 'Chennai', date: '2026-11-12', from: 'A', to: 'B' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'TOOL_NOT_FOUND' });
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
  });

  it('exposes only the data tools', async () => {
    const { toolNames } = await import('../../shared/contracts/tools.js');
    expect(toolNames).toEqual(['search_transport', 'search_stays', 'estimate_commute', 'get_booking_status', 'get_trip', 'get_bookings', 'get_last_locations', 'get_community_trip', 'get_traveller_preferences']);
  });

  it('rejects invalid input with 400 VALIDATION_FAILED', async () => {
    const res = await callTool('search_transport', toolToken('chennai'), { tripId: 'chennai', ...HOP, mode: 'rocket' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('returns 500 INTERNAL when a handler breaks its output contract', async () => {
    mocks.searchTransport.mockResolvedValue({ cards: 'nope' });
    const res = await callTool('search_transport', toolToken('chennai'), { tripId: 'chennai', ...HOP, mode: 'train' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ code: 'INTERNAL' });
    expect(mocks.toolInvocationCreate).toHaveBeenCalledWith(expect.objectContaining({ result: 'error' }));
  });
});

describe('sanitise', () => {
  it('drops phone, token and passenger* keys at any depth', () => {
    expect(
      sanitise({ tripId: 'chennai', phone: '+91', nested: { token: 'x', passengerName: 'A', PassengerAge: 3, keep: 1 }, list: [{ phone: 1, ok: 2 }] }),
    ).toEqual({ tripId: 'chennai', nested: { keep: 1 }, list: [{ ok: 2 }] });
  });
});

describe('POST /internal/agent-events', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('appends a step, marks the execution running and returns ok', async () => {
    const execution = { _id: 'exec-1', status: 'queued', steps: [] as unknown[], save: vi.fn(async () => {}) };
    mocks.executionFindOne.mockReturnValue({ exec: async () => execution });

    const res = await app.inject({
      method: 'POST',
      url: '/internal/agent-events',
      headers: { authorization: `Bearer ${toolToken('chennai')}` },
      payload: { requestId: 'req-1', step: 'search_transport', status: 'started' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ ok: true });
    expect(execution.status).toBe('running');
    expect(execution.steps).toEqual([expect.objectContaining({ stepIndex: 0, kind: 'decision', label: 'search_transport', durationMs: 0 })]);
    expect(execution.save).toHaveBeenCalled();
  });

  it('stores agent, durationMs and sources on the step and sends agent in the socket payload', async () => {
    const execution = { _id: 'exec-1', status: 'running', agent: 'trip_planner_agent', steps: [] as unknown[], save: vi.fn(async () => {}) };
    mocks.executionFindOne.mockReturnValue({ exec: async () => execution });
    mocks.emitToTrip.mockClear();
    const sources = [{ name: 'railradar', retrievedAt: '2026-11-12T10:00:00.000Z' }];

    const res = await app.inject({
      method: 'POST',
      url: '/internal/agent-events',
      headers: { authorization: `Bearer ${toolToken('chennai')}` },
      payload: { requestId: 'req-1', step: 'search_transport', status: 'finished', agent: 'budget_agent', durationMs: 840, sources },
    });

    expect(res.statusCode).toBe(200);
    expect(execution.steps).toEqual([expect.objectContaining({ label: 'search_transport', agent: 'budget_agent', durationMs: 840, sources })]);
    expect(mocks.emitToTrip).toHaveBeenCalledWith('chennai', 'agent.execution.updated', expect.objectContaining({ agent: 'budget_agent', step: 'search_transport', status: 'running' }));
  });

  it('falls back to the execution agent and empty sources when the event leaves them out', async () => {
    const execution = { _id: 'exec-1', status: 'running', agent: 'trip_planner_agent', steps: [] as unknown[], save: vi.fn(async () => {}) };
    mocks.executionFindOne.mockReturnValue({ exec: async () => execution });
    mocks.emitToTrip.mockClear();
    await app.inject({
      method: 'POST',
      url: '/internal/agent-events',
      headers: { authorization: `Bearer ${toolToken('chennai')}` },
      payload: { requestId: 'req-1', step: 'plan', status: 'started' },
    });
    expect(execution.steps).toEqual([expect.objectContaining({ agent: 'trip_planner_agent', durationMs: 0, sources: [] })]);
    expect(mocks.emitToTrip.mock.calls.at(-1)?.[2]).toMatchObject({ agent: 'trip_planner_agent' });
  });

  it('rejects a negative durationMs or a source without retrievedAt with 400', async () => {
    for (const bad of [{ durationMs: -1 }, { sources: [{ name: 'serpapi' }] }]) {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/agent-events',
        headers: { authorization: `Bearer ${toolToken('chennai')}` },
        payload: { requestId: 'req-1', step: 'x', status: 'started', ...bad },
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it('sets awaiting_input on needs_input', async () => {
    const execution = { _id: 'exec-1', status: 'running', steps: [] as unknown[], save: vi.fn(async () => {}) };
    mocks.executionFindOne.mockReturnValue({ exec: async () => execution });
    await app.inject({
      method: 'POST',
      url: '/internal/agent-events',
      headers: { authorization: `Bearer ${toolToken('chennai')}` },
      payload: { requestId: 'req-1', step: 'pick_train', status: 'needs_input' },
    });
    expect(execution.status).toBe('awaiting_input');
  });

  it('rejects an event for a different requestId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/agent-events',
      headers: { authorization: `Bearer ${toolToken('chennai')}` },
      payload: { requestId: 'someone-else', step: 'x', status: 'started' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('agent run against the AI service', () => {
  const liveEnv = { AI_SERVICE_URL: '', AI_TOOL_SECRET: 'live-tool-secret-0123456789', AI_TIMEOUT_MS: '100', PUBLIC_BASE_URL: 'http://backend.test' };
  const savedEnv: Record<string, string | undefined> = {};
  let fakeAi: FastifyInstance;
  let fakeAiReply: () => unknown;
  let fakeAiRequests: Array<{ body: Record<string, unknown>; authorization?: string }>;
  let runAgentJob: (job: { executionId: string }) => Promise<void>;
  let verifyLiveToken: (token: string) => { sub: string; tripId: string; requestId: string };
  let livePlans: unknown;

  function execution() {
    const doc = {
      _id: '64e000000000000000000001',
      requestId: 'req-live',
      userId: ids.aarav,
      tripId: ids.chennai,
      agent: 'trip_planner_agent',
      goal: 'Visa interview Thursday 10 AM',
      status: 'queued',
      steps: [],
      errorMessage: undefined as string | undefined,
      finishedAt: undefined as Date | undefined,
      save: vi.fn(async () => doc),
    };
    mocks.executionFindById.mockReturnValue({ exec: async () => doc });
    return doc;
  }

  function lastEmit(event: string) {
    return mocks.emitToTrip.mock.calls.filter(([, name]) => name === event).at(-1);
  }

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    fakeAi = Fastify();
    fakeAi.post('/run', async (req) => {
      fakeAiRequests.push({ body: req.body as Record<string, unknown>, authorization: req.headers.authorization });
      return fakeAiReply();
    });
    liveEnv.AI_SERVICE_URL = await fakeAi.listen({ port: 0, host: '127.0.0.1' });

    for (const [key, value] of Object.entries(liveEnv)) {
      savedEnv[key] = process.env[key];
      process.env[key] = value;
    }
    vi.resetModules();
    ({ runAgentJob } = await import('../../modules/planning/agent-run.js'));
    const tokens = await import('./tokens.js');
    verifyLiveToken = tokens.verifyToolToken;
    const plan = (tab: 'recommended' | 'budget' | 'comfort') => ({
      id: tab, tab, tabLabel: tab, badge: tab, badgeTone: 'ink', title: tab, subtitle: 's', total: 1000,
      stats: [{ value: '1', label: 'a' }, { value: '2', label: 'b' }, { value: '3', label: 'c' }],
      costs: [{ label: 'Train', amount: 1000 }], why: 'w',
      legs: [{ id: 'l1', kind: 'train', title: 't', subtitle: 's', state: 'Quote', amount: 1000 }],
    });
    livePlans = {
      tripId: 'chennai', title: 'Chennai', subtitle: 's', perLabel: 'per person', travellers: 2,
      backup: { title: 'b', subtitle: 's' }, ctaNote: 'c', plans: [plan('recommended'), plan('budget'), plan('comfort')],
    };
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.unstubAllGlobals();
    await fakeAi.close();
  });

  beforeEach(() => {
    vi.unstubAllGlobals();
    fakeAiRequests = [];
    mocks.emitToTrip.mockClear();
    mocks.savePlanVersion.mockReset();
    mocks.savePlanVersion.mockResolvedValue({ version: 3 });
    mocks.userFindById.mockImplementation(() => ({ exec: async () => ({ _id: ids.aarav, age: 26, onboardingCompletedAt: new Date() }) }));
    mocks.preferencesFindOne.mockImplementation(() => ({ exec: async () => ({ toObject: () => ({ userId: ids.aarav, source: 'user', pace: 'RELAXED', diet: 'veg', transport: { preferred: ['train'], avoid: ['bus'] } }) }) }));
  });

  it('sends mode plan with the trip, its events, the origin point, preferences and age', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'needs_input', data: { question: 'Which day?' }, schemaVersion: '1.0' });
    const doc = execution();

    await runAgentJob({ executionId: doc._id });

    expect(doc.status).toBe('awaiting_input');
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
    expect(lastEmit('agent.execution.updated')?.[2]).toMatchObject({ status: 'awaiting_input', question: 'Which day?' });
    const [sent] = fakeAiRequests;
    expect(sent?.body).toMatchObject({
      requestId: 'req-live',
      userId: ids.aarav,
      tripId: 'chennai',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Visa interview Thursday 10 AM',
      approval: null,
      context: {
        toolBaseUrl: 'http://backend.test',
        trip: { id: 'chennai', travellers: 2, origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: '2026-11-11', endDate: '2026-11-12', deadline: '2026-11-12T10:00:00+05:30' },
        events: [{ id: 'ev_legacy_0', label: 'Visa interview', at: '2026-11-12T10:00:00+05:30', place: { name: 'Chennai', lat: 13.0801, lng: 80.2808 }, placeText: 'Chennai' }],
        originPoint: { name: 'Nizampet, Hyderabad', lat: 17.4986, lng: 78.3797 },
        destinationPoint: { name: 'Chennai', lat: 13.0801, lng: 80.2808 },
        travellers: 2,
        criticalEvents: [{ label: 'Visa interview', date: '2026-11-12T04:30:00.000Z' }],
        preferences: { pace: 'RELAXED', diet: 'veg', transport: { preferred: ['train'], avoid: ['bus'] } },
        travellerAge: 26,
      },
    });
    expect(sent?.body['context']).not.toHaveProperty('currentJourney');
    expect(mocks.userFindById).toHaveBeenCalledWith(ids.aarav, expect.anything());
    expect(mocks.preferencesFindOne).toHaveBeenCalledWith({ userId: ids.aarav });
    const token = sent?.authorization?.replace('Bearer ', '') ?? '';
    expect(verifyLiveToken(token)).toMatchObject({ sub: ids.aarav, tripId: 'chennai', requestId: 'req-live', scope: 'tools' });
  });

  it('needs_input without a question is AI_OUTPUT_INVALID', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'needs_input', data: {}, schemaVersion: '1.0' });
    const doc = execution();
    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(doc.status).toBe('failed');
  });

  it('sends empty preferences and a null age when the owner has none', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'needs_input', data: { question: 'q' }, schemaVersion: '1.0' });
    mocks.userFindById.mockImplementation(() => ({ exec: async () => ({ _id: ids.aarav, onboardingCompletedAt: null }) }));
    mocks.preferencesFindOne.mockImplementation(() => ({ exec: async () => null }));
    const doc = execution();
    await runAgentJob({ executionId: doc._id });
    expect(fakeAiRequests[0]?.body['context']).toMatchObject({ preferences: {}, travellerAge: null });
  });

  it('a timeout marks the execution failed with AI_SERVICE_FAILED and saves nothing', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    );
    const doc = execution();

    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_SERVICE_FAILED' });

    expect(doc.status).toBe('failed');
    expect(doc.errorMessage).toMatch(/^AI_SERVICE_FAILED: AI service timed out/);
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
    expect(lastEmit('agent.execution.updated')?.[2]).toMatchObject({ status: 'failed', agent: 'trip_planner_agent', message: doc.errorMessage });
    expect(lastEmit('trip.plan.ready')).toBeUndefined();
  });

  it('invalid output marks the execution failed with AI_OUTPUT_INVALID and saves nothing', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ requestId: 'req-live', status: 'success', data: { plans: { tripId: 'chennai' } }, schemaVersion: '1.0' }), { status: 200 }));
    const doc = execution();

    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });

    expect(doc.status).toBe('failed');
    expect(doc.errorMessage).toMatch(/^AI_OUTPUT_INVALID/);
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
    expect(lastEmit('agent.execution.updated')?.[2]).toMatchObject({ status: 'failed' });
  });

  it('deprecated plans that break TripPlans (two plans, not three) are AI_OUTPUT_INVALID and nothing is saved', async () => {
    const two = { ...(livePlans as { plans: unknown[] }), plans: (livePlans as { plans: unknown[] }).plans.slice(0, 2) };
    fakeAiReply = () => ({ requestId: 'req-live', status: 'success', data: { plans: two }, schemaVersion: '1.0' });
    const doc = execution();

    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(doc.status).toBe('failed');
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
    expect(lastEmit('trip.plan.ready')).toBeUndefined();
  });

  it('a plan answer without trip and journey is AI_OUTPUT_INVALID and nothing is saved', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'success', data: {}, schemaVersion: '1.0' });
    const doc = execution();
    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
  });

  it('a non-2xx response is AI_SERVICE_FAILED with status and body in details', async () => {
    vi.stubGlobal('fetch', async () => new Response('x'.repeat(800), { status: 503 }));
    const doc = execution();

    const error = await runAgentJob({ executionId: doc._id }).catch((err: unknown) => err);
    expect(error).toMatchObject({ code: 'AI_SERVICE_FAILED', details: { status: 503 } });
    expect((error as { details: { body: string } }).details.body).toHaveLength(500);
    expect(doc.status).toBe('failed');
  });

  it('a failed status from the AI service is AI_SERVICE_FAILED', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'failed', data: {}, schemaVersion: '1.0' });
    const doc = execution();
    await expect(runAgentJob({ executionId: doc._id })).rejects.toMatchObject({ code: 'AI_SERVICE_FAILED' });
    expect(doc.status).toBe('failed');
  });

  it('requires_approval parks the execution without saving anything, and passes on a question', async () => {
    fakeAiReply = () => ({ requestId: 'req-live', status: 'requires_approval', data: { question: 'Book the 3A?' }, schemaVersion: '1.0' });
    const doc = execution();

    await runAgentJob({ executionId: doc._id });

    expect(doc.status).toBe('awaiting_approval');
    expect(mocks.savePlanVersion).not.toHaveBeenCalled();
    expect(lastEmit('agent.execution.updated')?.[2]).toMatchObject({ status: 'awaiting_approval', question: 'Book the 3A?' });
  });
});
