import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';
import { buildJourneyFromTools, CannotPlan, plannedEvents, replanJourneyFromTools, type PlannedEvent } from '../../testing/journey-builder.js';

const emits = vi.hoisted(() => ({ toTrip: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: emits.toTrip, emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

type Reply = Record<string, unknown>;
type Mutate = (reply: Reply & { data: Record<string, any> }) => void;

let mutate: Mutate = () => {};
let canned: Reply | null = null;
let lastReply: Reply | null = null;
let lastRequest: Record<string, any> = {};
let app: FastifyInstance;

const fakeAi = Fastify();
fakeAi.post('/run', async (req) => {
  const request = req.body as Record<string, any>;
  lastRequest = request;
  if (canned) return { ...canned, requestId: request['requestId'] };
  const token = String(req.headers.authorization ?? '');
  const call = async <T,>(name: string, input: Record<string, unknown>): Promise<T> => {
    const res = await app.inject({ method: 'POST', url: `/internal/tools/${name}`, headers: { authorization: token, 'x-correlation-id': `tool-${name}` }, payload: input });
    if (res.statusCode !== 200) throw new Error(`${name}: ${res.body}`);
    return res.json().data as T;
  };
  const ctx = request['context'];
  const events = plannedEvents(ctx.events.map(({ label, at, placeText }: PlannedEvent) => ({ label, at, placeText })), request['message'], ctx.trip);
  if (!events.length) return { requestId: request['requestId'], status: 'needs_input', data: { question: 'Which events should I plan around?' }, schemaVersion: '1.0' };
  try {
    let data: Record<string, unknown>;
    if (request['mode'] === 'replan') {
      data = { journey: await replanJourneyFromTools(call, { current: ctx.currentJourney, change: ctx.change, events }) };
    } else {
      const built = await buildJourneyFromTools(call, { tripId: request['tripId'], title: 'Hyderabad → Bengaluru → Mumbai', travellers: 2, origin: ctx.originPoint, events });
      data = { trip: { title: 'Hyderabad → Bengaluru → Mumbai', travellers: 2, events }, journey: built.journey };
    }
    const reply = { requestId: request['requestId'], status: 'success', data, schemaVersion: '1.0' };
    mutate(reply);
    lastReply = structuredClone(reply);
    return reply;
  } catch (err) {
    if (err instanceof CannotPlan) {
      if (request['mode'] === 'replan') return { requestId: request['requestId'], status: 'failed', data: {}, warnings: [err.message], schemaVersion: '1.0' };
      return { requestId: request['requestId'], status: 'needs_input', data: { question: err.message }, schemaVersion: '1.0' };
    }
    throw err;
  }
});
const aiUrl = await fakeAi.listen({ port: 0, host: '127.0.0.1' });
process.env['AI_SERVICE_URL'] = aiUrl;
process.env['AI_TOOL_SECRET'] = 'journey-tool-secret-0123456789';
process.env['PUBLIC_BASE_URL'] = 'http://backend.test';

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, JourneyVersion, ToolInvocation, Trip, User, UserPreferences } = await import('../../shared/models.js');
const { runAgentJob } = await import('../planning/agent-run.js');
const { computeTotals } = await import('../../shared/contracts/journey.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const D1 = inDays(3);
const D2 = inDays(4);
const label = (day: string) => `${Number(day.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(day.slice(5, 7)) - 1]}`;
const MESSAGE = `I have an interview in Bengaluru at 12:00 on ${label(D1)}, then a conference in Mumbai at 09:00 on ${label(D2)}`;
const HOME = { name: 'Hyderabad', lat: 17.39, lng: 78.49 };

let owner: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await fakeAi.close();
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  mutate = () => {};
  canned = null;
  emits.toTrip.mockClear();
  const apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => (String(input).startsWith(aiUrl) ? realFetch(input, init) : apis.fetch(input, init)));
  owner = String((await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' }))._id);
  await UserPreferences.create({ userId: owner, homeCity: HOME });
});

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });

async function speak(message = MESSAGE, correlation = `voice-${Math.random()}`) {
  const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': correlation }, payload: { message } });
  expect(res.statusCode, res.body).toBe(202);
  const { executionId, tripId } = res.json().data;
  const outcome = await runAgentJob({ executionId }).then(
    () => null,
    (err: unknown) => err,
  );
  return { executionId, tripId, outcome, execution: (await AgentExecution.findById(executionId).lean())!, trip: (await Trip.findById(tripId).lean())! };
}

function emitted(event: string) {
  return emits.toTrip.mock.calls.filter(([, name]) => name === event).map(([, , payload]) => payload);
}

describe('voice to trip', () => {
  it('a message without a tripId makes a draft trip from the home city, then the plan fills it', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'voice-draft-1' }, payload: { message: MESSAGE } });
    expect(res.statusCode).toBe(202);
    const { tripId, executionId } = res.json().data;
    const draft = (await Trip.findById(tripId).lean())!;
    expect(draft).toMatchObject({ status: 'draft', travellers: 1, title: 'New trip', events: [], origin: { label: 'Hyderabad', lat: 17.39, lng: 78.49 } });
    expect(String(draft.ownerId)).toBe(owner);

    const repeat = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'voice-draft-1' }, payload: { message: MESSAGE } });
    expect(repeat.json().data).toEqual({ executionId, tripId, status: 'queued' });
    expect(await Trip.countDocuments()).toBe(1);

    await runAgentJob({ executionId });
    expect(lastRequest).toMatchObject({ mode: 'plan', tripId, context: { events: [], originPoint: { name: 'Hyderabad', lat: 17.39, lng: 78.49 }, trip: { id: tripId, status: 'draft', travellers: 1 }, preferences: { homeCity: HOME }, travellerAge: null } });

    const trip = (await Trip.findById(tripId).lean())!;
    expect(trip).toMatchObject({ status: 'planning', kind: 'time_critical', title: 'Hyderabad → Bengaluru → Mumbai', travellers: 2, currentJourneyVersion: 1 });
    expect(trip.events.map((e) => [e.label, e.placeText, e.place.name, e.at.toISOString()])).toEqual([
      ['Interview', 'Bengaluru', 'Bengaluru', new Date(`${D1}T12:00:00+05:30`).toISOString()],
      ['Conference', 'Mumbai', 'Mumbai', new Date(`${D2}T09:00:00+05:30`).toISOString()],
    ]);
    expect(trip.destinations.map((d) => d.city)).toEqual(['Bengaluru', 'Mumbai']);
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 1, reason: 'plan' }]);
  });

  it('builds commute, train, commute, event, then commute, flight, hotel, commute, event, with a snack break on the long train', async () => {
    const { tripId } = await speak();
    const journey = (await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/journey`, headers: auth(owner) })).json().data;
    expect(journey.stages.map((s: { kind: string; mode?: string }) => (s.mode ? `${s.kind}:${s.mode}` : s.kind))).toEqual([
      'commute:cab', 'transport:train', 'commute:cab', 'event',
      'commute:cab', 'transport:flight', 'commute:cab', 'stay', 'commute:cab', 'event',
    ]);
    const train = journey.stages[1];
    expect(train.extras).toEqual([expect.objectContaining({ kind: 'break', title: 'Snack break', amount: 150, valueState: 'estimate' })]);
    expect(journey.stages.filter((s: { kind: string }) => s.kind === 'commute').every((s: { valueState: string }) => s.valueState === 'estimate')).toBe(true);
    expect(journey.stages.filter((s: { kind: string }) => s.kind === 'event').every((s: { locked: boolean }) => s.locked)).toBe(true);
    expect(journey.totals).toEqual(computeTotals(journey.stages, 2));
    expect(journey.warnings).toEqual([]);
  });

  it('without a home city the message is 400 on origin and no trip is made', async () => {
    await UserPreferences.deleteMany({});
    const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: auth(owner), payload: { message: MESSAGE } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'origin', reason: 'no_home_city' } });
    expect(await Trip.countDocuments()).toBe(0);
  });

  it('a leisure trip with no events gets an "Arrive at <destination>" anchor and plans without asking', async () => {
    const { createTrip } = await import('../trips/trips.service.js');
    const { id } = await createTrip({ origin: 'Hyderabad', destination: 'Chennai', startDate: D1, endDate: D2, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, owner);
    const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'leisure-1' }, payload: { tripId: id, message: 'Plan my holiday' } });
    expect(res.statusCode).toBe(202);
    await runAgentJob({ executionId: res.json().data.executionId });

    const trip = (await Trip.findById(id).lean())!;
    expect(trip.kind).toBe('leisure');
    expect(trip.events.map((e) => [e.label, e.at.toISOString(), e.placeText])).toEqual([['Arrive at Chennai', new Date(`${D1}T14:00:00+05:30`).toISOString(), 'Chennai']]);
    const journey = (await app.inject({ method: 'GET', url: `/v1/trips/${id}/journey`, headers: auth(owner) })).json().data;
    const last = journey.stages.at(-1);
    expect(last).toMatchObject({ kind: 'event', title: 'Arrive at Chennai', durationMin: 0, locked: true, startAt: `${D1}T14:00:00+05:30`, endAt: `${D1}T14:00:00+05:30` });
    expect(journey.stages.some((s: { kind: string }) => s.kind === 'transport')).toBe(true);
  });

  it('needs_input parks the run as awaiting_input and sends the question', async () => {
    const { executionId, tripId, execution } = await speak('Plan something fun');
    expect(execution).toMatchObject({ status: 'awaiting_input', question: 'Which events should I plan around?' });
    expect(emitted('agent.execution.updated').at(-1)).toMatchObject({ executionId, tripId, status: 'awaiting_input', question: 'Which events should I plan around?' });
    const view = (await app.inject({ method: 'GET', url: `/v1/agent/executions/${executionId}`, headers: auth(owner) })).json().data;
    expect(view).toMatchObject({ status: 'awaiting_input', mode: 'plan', question: 'Which events should I plan around?' });
    expect(await JourneyVersion.countDocuments()).toBe(0);
  });

  it('a question with one-tap answers: the suggestions are saved and sent, and the answer goes with the request it answers', async () => {
    canned = { status: 'needs_input', data: { question: 'When do you want to go to Goa?', suggestions: ['Tomorrow', 'This weekend'] }, schemaVersion: '2.0' };
    const { executionId, tripId, execution } = await speak('Plan a trip to Goa');
    // The draft trip's dates are placeholders, so the agent is told they were not set.
    expect(lastRequest['context'].trip).toMatchObject({ status: 'draft', datesSet: false });
    expect(execution).toMatchObject({ status: 'awaiting_input', question: 'When do you want to go to Goa?', suggestions: ['Tomorrow', 'This weekend'] });
    expect(emitted('agent.execution.updated').at(-1)).toMatchObject({ executionId, status: 'awaiting_input', suggestions: ['Tomorrow', 'This weekend'] });
    const view = (await app.inject({ method: 'GET', url: `/v1/agent/executions/${executionId}`, headers: auth(owner) })).json().data;
    expect(view).toMatchObject({ question: 'When do you want to go to Goa?', suggestions: ['Tomorrow', 'This weekend'] });

    const answer = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'answer-1' }, payload: { tripId, message: 'Tomorrow' } });
    expect(answer.statusCode).toBe(202);
    await runAgentJob({ executionId: answer.json().data.executionId });
    expect(lastRequest['message']).toBe('Plan a trip to Goa\n\nTavira asked: When do you want to go to Goa?\nMy answer: Tomorrow');
  });

  it('the app\'s own reply (request + "Tavira asked" + answer) is sent once, not wrapped again', async () => {
    canned = { status: 'needs_input', data: { question: 'When do you want to go to Goa?', suggestions: ['Tomorrow', 'This weekend'] }, schemaVersion: '2.0' };
    const { tripId } = await speak('Plan a trip to Goa');
    const reply = 'Plan a trip to Goa\n\nTavira asked: When do you want to go to Goa?\nMy answer: This weekend';
    const answer = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'answer-app' }, payload: { tripId, message: reply } });
    await runAgentJob({ executionId: answer.json().data.executionId });
    expect(lastRequest['message']).toBe(reply);
  });

  it('a message on a trip with no open question is sent as it is, and a trip the traveller made has its dates set', async () => {
    const { createTrip } = await import('../trips/trips.service.js');
    const { id } = await createTrip({ origin: 'Hyderabad', destination: 'Chennai', startDate: D1, endDate: D2, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, owner);
    canned = { status: 'needs_input', data: { question: 'Anything else?' }, schemaVersion: '2.0' };
    const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'plain-1' }, payload: { tripId: id, message: 'Plan my holiday' } });
    await runAgentJob({ executionId: res.json().data.executionId });
    expect(lastRequest['message']).toBe('Plan my holiday');
    expect(lastRequest['context'].trip).toMatchObject({ startDate: D1, datesSet: true });
  });
});

describe('saving the agent journey', () => {
  async function rejected(m: Mutate) {
    mutate = m;
    const result = await speak();
    expect(result.execution.status).toBe('failed');
    expect(await JourneyVersion.countDocuments()).toBe(0);
    expect(result.trip).toMatchObject({ status: 'draft', events: [], title: 'New trip', currentJourneyVersion: 0 });
    expect(emitted('journey.updated')).toEqual([]);
    return result;
  }

  it('the agent totals are ignored and recomputed', async () => {
    mutate = (r) => {
      r.data['journey'].totals = { perPerson: 1, group: 2, headline: 'person', approxPortionPerPerson: 0, travelMin: 1, startAt: r.data['journey'].totals.startAt, endAt: r.data['journey'].totals.endAt };
      r.data['journey'].travellers = 9;
      r.data['journey'].version = 42;
    };
    const { tripId } = await speak();
    const saved = (await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/journey`, headers: auth(owner) })).json().data;
    expect(saved).toMatchObject({ version: 1, travellers: 2, totals: computeTotals(saved.stages, 2) });
    expect(saved.totals.perPerson).toBeGreaterThan(1000);
    expect(saved.totals.headline).toBe('group');
  });

  it('an unlocked event stage is saved locked', async () => {
    mutate = (r) => {
      for (const s of r.data['journey'].stages) if (s.kind === 'event') s.locked = false;
    };
    const { execution } = await speak();
    expect(execution.status).toBe('completed');
    const saved = (await JourneyVersion.findOne({}).lean())!;
    expect((saved.journey as { stages: { kind: string; locked: boolean }[] }).stages.filter((s) => s.kind === 'event').map((s) => s.locked)).toEqual([true, true]);
  });

  it('a bad shape is AI_OUTPUT_INVALID with the zod issues', async () => {
    const { outcome } = await rejected((r) => {
      r.data['journey'].stages[0].amount = 'four hundred';
    });
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: expect.arrayContaining([expect.objectContaining({ path: ['stages', 0, 'amount'] })]) });
  });

  it('a missing event is AI_OUTPUT_INVALID with the list of errors', async () => {
    const { outcome, execution } = await rejected((r) => {
      r.data['journey'].stages = r.data['journey'].stages.filter((s: { id: string }) => s.id !== 'e2-event');
    });
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: [expect.stringMatching(/Conference .* is missing from the journey/)] } });
    expect(execution.errorMessage).toMatch(/^AI_OUTPUT_INVALID/);
  });

  it('an overlap is AI_OUTPUT_INVALID', async () => {
    const { outcome } = await rejected((r) => {
      const stages = r.data['journey'].stages;
      stages[2].startAt = stages[1].startAt;
    });
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: expect.arrayContaining([expect.stringMatching(/overlaps/)]) } });
  });

  it('a train that matches no tool result from this run is rejected', async () => {
    const { outcome } = await rejected((r) => {
      r.data['journey'].stages[1].amount += 1;
    });
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: [expect.stringMatching(/^Stage 'e1-train' .* matches no search_transport result from this run$/)] } });
  });

  it('an invented hotel is rejected too', async () => {
    const { outcome } = await rejected((r) => {
      const stay = r.data['journey'].stages.find((s: { kind: string }) => s.kind === 'stay');
      stay.title = 'Hotel Imaginary';
    });
    expect(outcome).toMatchObject({ details: { errors: [expect.stringMatching(/^Stage 'e2-stay' \(stay Hotel Imaginary/)] } });
  });

  it('tool results from an earlier run do not count: replaying its journey without searching is rejected', async () => {
    expect((await speak()).execution.status).toBe('completed');
    canned = lastReply;
    const replay = await speak();
    expect(replay.execution.status).toBe('failed');
    expect(replay.outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: expect.arrayContaining([expect.stringMatching(/^Stage 'e1-train'/), expect.stringMatching(/^Stage 'e2-flight'/), expect.stringMatching(/^Stage 'e2-stay'/)]) } });
    expect(replay.trip.currentJourneyVersion).toBe(0);
  });

  it('an unknown event place is AI_OUTPUT_INVALID with the field, and the trip keeps its old events', async () => {
    const { outcome } = await rejected((r) => {
      r.data['trip'].events[1].placeText = 'Atlantis';
    });
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { field: 'trip.events.1.placeText', value: 'Atlantis' } });
  });
});

describe('replan', () => {
  it('sends currentJourney and the change, and saves the new version with reason and changedFromStageId', async () => {
    const { tripId } = await speak();
    const first = (await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/journey`, headers: auth(owner) })).json().data;
    const oldTrain = first.stages.find((s: { id: string }) => s.id === 'e1-train');
    emits.toTrip.mockClear();

    const execution = await AgentExecution.create({ requestId: 'replan-1', userId: owner, tripId, agent: 'trip_planner_agent', goal: 'Find another train', mode: 'replan', change: { stageId: 'e1-train', action: 'alternative', hint: 'later' } });
    await runAgentJob({ executionId: String(execution._id) });

    expect(lastRequest).toMatchObject({ mode: 'replan', context: { change: { stageId: 'e1-train', action: 'alternative', hint: 'later' }, currentJourney: { version: 1 } } });
    const second = (await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/journey`, headers: auth(owner) })).json().data;
    expect(second.version).toBe(2);
    expect(second.stages.some((s: { title: string }) => s.title === oldTrain.title)).toBe(false);
    expect(second.stages.find((s: { id: string }) => s.id === 'e2-event')).toEqual(first.stages.find((s: { id: string }) => s.id === 'e2-event'));
    const row = (await JourneyVersion.findOne({ version: 2 }).lean())!;
    expect([row.reason, row.changedFromStageId]).toEqual(['alternative', 'e1-train']);
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'alternative', changedFromStageId: 'e1-train' }]);
  });

  it('a replan before any journey fails with JOURNEY_NOT_READY', async () => {
    const trip = await Trip.create({ ownerId: owner, title: 'Empty', origin: { label: 'Hyderabad', name: 'Hyderabad', formatted: 'Hyderabad', lat: 17.39, lng: 78.49, city: 'Hyderabad', state: '', placeId: 'x' }, startDate: new Date(), endDate: new Date() });
    const execution = await AgentExecution.create({ requestId: 'replan-2', userId: owner, tripId: trip._id, agent: 'trip_planner_agent', goal: 'x', mode: 'replan', change: { stageId: 's', action: 'remove' } });
    await expect(runAgentJob({ executionId: String(execution._id) })).rejects.toMatchObject({ code: 'JOURNEY_NOT_READY' });
  });
});

describe('a community clone run', () => {
  const sourceItinerary = {
    communityTripId: 'ct_1', version: 1, title: 'Bengaluru and Mumbai', origin: 'Pune', destination: 'Mumbai', durationDays: 3, season: 'winter',
    legs: [], costs: { planned: 10000, actual: null, label: 'planned' }, experience: null, tips: [],
  };

  /** A trip with a journey, then made a clone of 3 travellers and planned again with the clone's message. */
  async function cloneRun(goal: string) {
    const first = await speak();
    expect(first.execution.status).toBe('completed');
    await Trip.updateOne({ _id: first.tripId }, { $set: { travellers: 3, sourceItinerary } }).exec();
    const { createExecution } = await import('../planning/planning.service.js');
    const trip = await Trip.findById(first.tripId).orFail().exec();
    const { execution } = await createExecution(`clone-${Math.random()}`, owner, trip, goal);
    await runAgentJob({ executionId: String(execution._id) });
    return { tripId: first.tripId, execution: (await AgentExecution.findById(execution._id).lean())! };
  }

  it('tells the agent it is the clone run and keeps the 3 travellers the clone asked for, though the plan says 2', async () => {
    const { CLONE_MESSAGE } = await import('../community/community.clone.js');
    const { tripId, execution } = await cloneRun(CLONE_MESSAGE);
    expect(execution.status).toBe('completed');
    expect(lastRequest['context']).toMatchObject({ cloneRun: true, travellers: 3, trip: { travellers: 3 }, sourceItinerary: { communityTripId: 'ct_1' } });
    expect((await Trip.findById(tripId).lean())!.travellers).toBe(3);
    const saved = (await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/journey`, headers: auth(owner) })).json().data;
    expect(saved).toMatchObject({ version: 2, travellers: 3, totals: computeTotals(saved.stages, 3) });
  });

  it('any other message on that trip is an ordinary plan: no cloneRun, and the plan decides the travellers', async () => {
    const { tripId, execution } = await cloneRun(MESSAGE);
    expect(execution.status).toBe('completed');
    expect(lastRequest['context']['cloneRun']).toBeUndefined();
    expect((await Trip.findById(tripId).lean())!.travellers).toBe(2);
  });
});
