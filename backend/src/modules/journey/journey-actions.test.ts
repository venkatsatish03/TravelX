import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify';
import { Types } from 'mongoose';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';
import { buildJourneyFromTools, CannotPlan, plannedEvents, replanJourneyFromTools, type PlannedEvent } from '../../testing/journey-builder.js';

const emits = vi.hoisted(() => ({ toTrip: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: emits.toTrip, emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

type Reply = { requestId: string; status: string; data: Record<string, any>; warnings?: string[]; schemaVersion: string };

let mutate: (reply: Reply) => void | Promise<void> = () => {};
let canned: Omit<Reply, 'requestId'> | null = null;
let lastRequest: Record<string, any> = {};
let beforeReply: (requestId: string, token: string) => Promise<void> = async () => {};
let app: FastifyInstance;

const fakeAi = Fastify();
fakeAi.post('/run', async (req) => {
  const request = req.body as Record<string, any>;
  lastRequest = request;
  const requestId = String(request['requestId']);
  const token = String(req.headers.authorization ?? '');
  await beforeReply(requestId, token);
  if (canned) return { ...canned, requestId };
  const call = async <T,>(name: string, input: Record<string, unknown>): Promise<T> => {
    const res = await app.inject({ method: 'POST', url: `/internal/tools/${name}`, headers: { authorization: token, 'x-correlation-id': `tool-${name}` }, payload: input });
    if (res.statusCode !== 200) throw new Error(`${name}: ${res.body}`);
    return res.json().data as T;
  };
  const ctx = request['context'];
  const events = plannedEvents(ctx.events.map(({ label, at, placeText }: PlannedEvent) => ({ label, at, placeText })), request['message'], ctx.trip);
  try {
    let data: Record<string, unknown>;
    if (request['mode'] === 'replan') data = { journey: await replanJourneyFromTools(call, { current: ctx.currentJourney, change: ctx.change, events }) };
    else {
      const built = await buildJourneyFromTools(call, { tripId: request['tripId'], title: 'Hyderabad → Bengaluru → Mumbai', travellers: 1, origin: ctx.originPoint, events });
      data = { trip: { title: 'Hyderabad → Bengaluru → Mumbai', travellers: 1, events }, journey: built.journey };
    }
    const reply: Reply = { requestId, status: 'success', data, schemaVersion: '1.0' };
    await mutate(reply);
    return reply;
  } catch (err) {
    if (err instanceof CannotPlan) return { requestId, status: 'failed', data: {}, warnings: [err.message], schemaVersion: '1.0' };
    throw err;
  }
});
const aiUrl = await fakeAi.listen({ port: 0, host: '127.0.0.1' });
process.env['AI_SERVICE_URL'] = aiUrl;
process.env['AI_TOOL_SECRET'] = 'journey-tool-secret-0123456789';
process.env['PUBLIC_BASE_URL'] = 'http://backend.test';

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, Booking, CircleMember, JourneyVersion, Trip, User, UserPreferences } = await import('../../shared/models.js');
const { runAgentJob } = await import('../planning/agent-run.js');
const { computeTotals } = await import('../../shared/contracts/journey.js');
const { findTrip } = await import('../trips/trips.service.js');
const { saveJourneyVersion } = await import('./journey.service.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const D1 = inDays(3);
const D2 = inDays(4);
const label = (day: string) => `${Number(day.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(day.slice(5, 7)) - 1]}`;
const MESSAGE = `I have an interview in Bengaluru at 12:00 on ${label(D1)}, then a conference in Mumbai at 09:00 on ${label(D2)}`;
const HOME = { name: 'Hyderabad', lat: 17.39, lng: 78.49 };

let owner: string;
let mum: string;
let stranger: string;
let tripId: string;
let v1: any;
const realFetch = globalThis.fetch;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'DELETE', path: string, userId = owner, payload?: Record<string, unknown>) => {
  const options: InjectOptions = { method, url: `/v1/trips/${tripId}/journey${path}`, headers: { ...auth(userId), 'x-correlation-id': `c-${Math.random()}` } };
  if (payload !== undefined) options.payload = payload;
  return app.inject(options);
};
const journeyNow = async () => (await call('GET', '')).json().data;
const emitted = (event: string) => emits.toTrip.mock.calls.filter(([, name]) => name === event).map(([, , payload]) => payload);

async function run(executionId: string) {
  const outcome = await runAgentJob({ executionId }).then(
    () => null,
    (err: unknown) => err,
  );
  return { outcome, execution: (await AgentExecution.findById(executionId).lean())! };
}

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
  beforeReply = async () => {};
  const apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => (String(input).startsWith(aiUrl) ? realFetch(input, init) : apis.fetch(input, init)));
  const [a, m, s] = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Mum', phone: '+919811111111', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  [owner, mum, stranger] = [String(a!._id), String(m!._id), String(s!._id)];
  await UserPreferences.create({ userId: owner, homeCity: HOME });
  const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': `plan-${Math.random()}` }, payload: { message: MESSAGE } });
  ({ tripId } = res.json().data);
  const { execution } = await run(res.json().data.executionId);
  expect(execution.status).toBe('completed');
  await CircleMember.create({ tripId, userId: mum, name: 'Mum', phone: '+919811111111', role: 'family', canSeeLocation: true, inviteStatus: 'accepted', inviteCode: 'MUMCODE2', invitedBy: owner, acceptedAt: new Date() });
  v1 = await journeyNow();
  emits.toTrip.mockClear();
});

const stageIds = (journey: any) => journey.stages.map((s: { id: string }) => s.id);
const busyRun = () => AgentExecution.create({ requestId: `busy-${Math.random()}`, userId: owner, tripId, goal: 'x', mode: 'plan', status: 'running' });

describe('the planned journey these tests start from', () => {
  it('has two events, a snack break on the train and a hotel before the conference', () => {
    expect(stageIds(v1)).toEqual(['e1-to-station', 'e1-train', 'e1-to-venue', 'e1-event', 'e2-to-airport', 'e2-flight', 'e2-to-hotel', 'e2-stay', 'e2-to-venue', 'e2-event']);
    expect(v1.stages[1].extras.map((e: { id: string }) => e.id)).toEqual(['e1-train-snack']);
  });
});

describe('POST /v1/trips/:id/journey/stages/:stageId/alternative', () => {
  it('202 with an executionId; the replan keeps every earlier stage and saves v2 with reason alternative', async () => {
    const res = await call('POST', '/stages/e1-train/alternative', owner, { hint: 'later please' });
    expect(res.statusCode, res.body).toBe(202);
    const { executionId } = res.json().data;
    expect(res.json().data).toEqual({ executionId });
    expect(await AgentExecution.findById(executionId).lean()).toMatchObject({ mode: 'replan', status: 'queued', change: { stageId: 'e1-train', action: 'alternative', hint: 'later please' } });

    const { execution } = await run(executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    expect(lastRequest).toMatchObject({ mode: 'replan', context: { currentJourney: { version: 1 }, change: { stageId: 'e1-train', action: 'alternative', hint: 'later please' } } });

    const v2 = await journeyNow();
    expect(v2.version).toBe(2);
    expect(v2.stages.some((s: { title: string }) => s.title === v1.stages[1].title)).toBe(false);
    const withoutOrder = (stages: any[]) => stages.map(({ order: _o, ...s }) => s);
    expect(withoutOrder(v2.stages.slice(-7))).toEqual(withoutOrder(v1.stages.slice(-7)));
    expect(v2.totals).toEqual(computeTotals(v2.stages, 1));
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'alternative', changedFromStageId: 'e1-train' }]);
    expect(emitted('agent.execution.updated').map((e: any) => e.status)).toEqual(['running', 'completed']);
    const row = (await JourneyVersion.findOne({ version: 2 }).lean())!;
    expect([row.reason, row.changedFromStageId]).toEqual(['alternative', 'e1-train']);
  });

  it('"faster" swaps the Hyderabad → Bengaluru train for a flight, and the first cab changes to go to the airport: accepted', async () => {
    const res = await call('POST', '/stages/e1-train/alternative', owner, { hint: 'faster' });
    const { execution } = await run(res.json().data.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    const v2 = await journeyNow();
    expect(v2.stages.slice(0, 3).map((s: any) => [s.id, s.kind, s.mode])).toEqual([
      ['e1-to-airport', 'commute', 'cab'],
      ['e1-flight', 'transport', 'flight'],
      ['e1-to-venue', 'commute', 'cab'],
    ]);
    expect(v2.stages[0].title).toMatch(/Airport/);
    const door = (j: any) => Date.parse(j.stages[2].endAt) - Date.parse(j.stages[0].startAt);
    expect(Date.parse(v2.stages[2].endAt) < Date.parse(v1.stages[2].endAt) || door(v2) < door(v1)).toBe(true);
    expect(v2.stages[0]).not.toEqual(v1.stages[0]);
    const withoutOrder = (stages: any[]) => stages.map(({ order: _o, ...st }) => st);
    expect(withoutOrder(v2.stages.slice(3))).toEqual(withoutOrder(v1.stages.slice(3)));
  });

  it('a repeat with the same x-correlation-id returns the same execution', async () => {
    const headers = { ...auth(owner), 'x-correlation-id': 'alt-repeat' };
    const a = await app.inject({ method: 'POST', url: `/v1/trips/${tripId}/journey/stages/e2-flight/alternative`, headers, payload: {} });
    const b = await app.inject({ method: 'POST', url: `/v1/trips/${tripId}/journey/stages/e2-flight/alternative`, headers, payload: {} });
    expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
    expect(b.json().data).toEqual(a.json().data);
    expect(await AgentExecution.countDocuments({ mode: 'replan' })).toBe(1);
  });

  it('400 for a hint over 200 characters or unknown fields', async () => {
    expect((await call('POST', '/stages/e2-flight/alternative', owner, { hint: 'x'.repeat(201) })).json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await call('POST', '/stages/e2-flight/alternative', owner, { stageId: 'e1-train' })).statusCode).toBe(400);
  });

  it('409 STAGE_LOCKED for an event and for a booked stage', async () => {
    const event = await call('POST', '/stages/e1-event/alternative', owner, {});
    expect(event.statusCode).toBe(409);
    expect(event.json()).toMatchObject({ code: 'STAGE_LOCKED', details: { stageId: 'e1-event', reason: 'event' } });
    await Booking.create({ tripId, userId: owner, approvalId: new Types.ObjectId(), legId: 'e2-flight', kind: 'flight', provider: 'test', status: 'confirmed', amount: 1, idempotencyKey: 'k1' });
    expect((await call('POST', '/stages/e2-flight/alternative', owner, {})).json()).toMatchObject({ code: 'STAGE_LOCKED', details: { reason: 'booked' } });
    expect(await AgentExecution.countDocuments({ mode: 'replan' })).toBe(0);
  });

  it('404 STAGE_NOT_FOUND for an unknown stage', async () => {
    const res = await call('POST', '/stages/nope/alternative', owner, {});
    expect([res.statusCode, res.json().code]).toEqual([404, 'STAGE_NOT_FOUND']);
  });

  it('403 NOT_TRIP_OWNER for a circle member, 403 NOT_TRIP_MEMBER for a stranger', async () => {
    expect((await call('POST', '/stages/e2-flight/alternative', mum, {})).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    expect((await call('POST', '/stages/e2-flight/alternative', stranger, {})).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });

  it('409 JOURNEY_BUSY while a run is queued or running for the trip; a run stuck for over 15 minutes does not block', async () => {
    const busy = await busyRun();
    const res = await call('POST', '/stages/e2-flight/alternative', owner, {});
    expect([res.statusCode, res.json().code]).toEqual([409, 'JOURNEY_BUSY']);
    await AgentExecution.collection.updateOne({ _id: busy._id }, { $set: { updatedAt: new Date(Date.now() - 16 * 60000) } });
    expect((await call('POST', '/stages/e2-flight/alternative', owner, {})).statusCode).toBe(202);
  });

  it('409 JOURNEY_NOT_READY before there is a journey', async () => {
    await JourneyVersion.deleteMany({});
    await Trip.updateOne({ _id: tripId }, { $set: { currentJourneyVersion: 0 } });
    expect((await call('POST', '/stages/e2-flight/alternative', owner, {})).json()).toMatchObject({ code: 'JOURNEY_NOT_READY' });
  });
});

describe('DELETE /v1/trips/:id/journey/stages/:stageId', () => {
  it('a hotel whose neighbours already connect is dropped; v2 has reason remove', async () => {
    const res = await call('DELETE', '/stages/e2-stay');
    expect(res.statusCode, res.body).toBe(202);
    const { execution } = await run(res.json().data.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    expect(execution.change).toMatchObject({ stageId: 'e2-stay', action: 'remove' });
    const v2 = await journeyNow();
    expect(stageIds(v2)).toEqual(stageIds(v1).filter((id: string) => id !== 'e2-stay'));
    expect(v2.totals.perPerson).toBe(v1.totals.perPerson - v1.stages[7].amount);
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'remove', changedFromStageId: 'e2-stay' }]);
  });

  it('a train is replaced by the next option that still makes the interview', async () => {
    const res = await call('DELETE', '/stages/e1-train');
    const { execution } = await run(res.json().data.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    const v2 = await journeyNow();
    expect(v2.stages.some((s: { title: string }) => s.title === v1.stages[1].title)).toBe(false);
    expect(v2.stages.find((s: { id: string }) => s.id === 'e1-event')).toEqual({ ...v1.stages[3], order: expect.any(Number) });
  });

  it('409 STAGE_LOCKED for an event and for an "Arrive at" anchor', async () => {
    expect((await call('DELETE', '/stages/e2-event')).json()).toMatchObject({ code: 'STAGE_LOCKED', details: { reason: 'event' } });
    const { createTrip } = await import('../trips/trips.service.js');
    const { id } = await createTrip({ origin: 'Hyderabad', destination: 'Chennai', startDate: D1, endDate: D2, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, owner);
    const msg = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': 'leisure' }, payload: { tripId: id, message: 'Plan my holiday' } });
    expect((await run(msg.json().data.executionId)).execution.status).toBe('completed');
    const journey = (await app.inject({ method: 'GET', url: `/v1/trips/${id}/journey`, headers: auth(owner) })).json().data;
    const anchor = journey.stages.at(-1);
    expect(anchor.title).toBe('Arrive at Chennai');
    const res = await app.inject({ method: 'DELETE', url: `/v1/trips/${id}/journey/stages/${anchor.id}`, headers: auth(owner) });
    expect([res.statusCode, res.json().code, res.json().message]).toEqual([409, 'STAGE_LOCKED', expect.stringContaining('arrival anchor')]);
  });

  it('404 for an unknown stage, 403 for a circle member, 409 JOURNEY_BUSY while a run is going', async () => {
    expect((await call('DELETE', '/stages/nope')).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect((await call('DELETE', '/stages/e2-stay', mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    await busyRun();
    expect((await call('DELETE', '/stages/e2-stay')).json()).toMatchObject({ code: 'JOURNEY_BUSY' });
  });
});

describe('commute stages: remove and find alternative', () => {
  it('DELETE on a cab: the agent answers the same leg as ownWay: true, amount 0; accepted and saved as v2', async () => {
    const res = await call('DELETE', '/stages/e1-to-venue');
    expect(res.statusCode, res.body).toBe(202);
    const stages = v1.stages.map((s: any) => (s.id === 'e1-to-venue' ? { ...s, id: 'e1-to-venue-own', title: `Your own way to ${s.to.name}`, amount: 0, ownWay: true } : s));
    canned = { status: 'success', data: { journey: { ...v1, stages } }, schemaVersion: '1.0' };
    const { execution } = await run(res.json().data.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    const v2 = await journeyNow();
    expect(v2.stages.find((s: any) => s.id === 'e1-to-venue-own')).toMatchObject({ ownWay: true, amount: 0, mode: 'cab' });
    expect(v2.totals.perPerson).toBe(v1.totals.perPerson - v1.stages[2].amount);
    // Dropping the cab altogether is accepted too; the gap is a check note for the logs, never a traveller warning.
    expect(v2.warnings.some((w: string) => w.includes("'e1-train' ends at"))).toBe(false);
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'remove', changedFromStageId: 'e1-to-venue' }]);
  });

  it('DELETE on a cab whose answer adds a 5905 km cab instead is AI_OUTPUT_INVALID (road legs are capped at 300 km)', async () => {
    const res = await call('DELETE', '/stages/e1-to-venue');
    const far = { name: 'Vietnam', lat: 14.06, lng: 108.28 };
    const stages = v1.stages.map((s: any) => (s.id === 'e1-to-venue' ? { ...s, id: 'gap-cab', to: far, title: 'Cab to Vietnam' } : s));
    canned = { status: 'success', data: { journey: { ...v1, stages } }, schemaVersion: '1.0' };
    const { outcome, execution } = await run(res.json().data.executionId);
    expect(execution.status).toBe('failed');
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: [expect.stringMatching(/^Stage 'gap-cab': 'Cab to Vietnam' is over 300 km/)] } });
    expect(await JourneyVersion.countDocuments({ tripId })).toBe(1);
  });

  it('POST …/alternative on a stage the planner flagged alternativesAvailable: false is 409 NO_ALTERNATIVE, with no agent run', async () => {
    const trip = await findTrip(tripId);
    const flagged = v1.stages.map(({ status: _s, ...s }: any) => (s.id === 'e1-to-station' ? { ...s, alternativesAvailable: false } : s));
    await saveJourneyVersion(trip, { title: v1.title, stages: flagged, warnings: [] }, owner, { reason: 'plan' });
    const before = await AgentExecution.countDocuments({ tripId });
    const res = await call('POST', '/stages/e1-to-station/alternative', owner, {});
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'NO_ALTERNATIVE', details: { stageId: 'e1-to-station', reason: 'none_available' } });
    expect(await AgentExecution.countDocuments({ tripId })).toBe(before);
    // Without the flag (or true) the button works as before.
    expect((await call('POST', '/stages/e1-to-venue/alternative', owner, {})).statusCode).toBe(202);
  });

  it('free days from the planner are kept on the version and returned on GET /journey', async () => {
    const trip = await findTrip(tripId);
    const stages = v1.stages.map(({ status: _s, ...s }: any) => s);
    const freeDays = [{ date: D2, place: 'Mumbai', note: 'Free day — explore on your own' }];
    await saveJourneyVersion(trip, { title: v1.title, stages, warnings: [], freeDays }, owner, { reason: 'plan' });
    expect((await journeyNow()).freeDays).toEqual(freeDays);
  });
});

describe('DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId', () => {
  it('removes the snack break without the agent, recomputes totals and saves v2', async () => {
    const runs = await AgentExecution.countDocuments();
    const res = await call('DELETE', '/stages/e1-train/extras/e1-train-snack');
    expect(res.statusCode, res.body).toBe(200);
    const v2 = res.json().data;
    expect(v2.version).toBe(2);
    expect(v2.stages[1].extras).toEqual([]);
    expect(v2.totals).toEqual(computeTotals(v2.stages, 1));
    expect(v2.totals.perPerson).toBe(v1.totals.perPerson - 150);
    expect(v2.totals.approxPortionPerPerson).toBe(v1.totals.approxPortionPerPerson - 150);
    expect(v2.stages.map(({ extras: _e, ...s }: any) => s)).toEqual(v1.stages.map(({ extras: _e, ...s }: any) => s));
    expect(await journeyNow()).toEqual(v2);
    expect(await AgentExecution.countDocuments()).toBe(runs);
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'remove', changedFromStageId: 'e1-train' }]);
  });

  it('404 STAGE_NOT_FOUND for an unknown extra or stage; 403 for a circle member; 409 while busy', async () => {
    expect((await call('DELETE', '/stages/e1-train/extras/nope')).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect((await call('DELETE', '/stages/nope/extras/e1-train-snack')).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect((await call('DELETE', '/stages/e1-train/extras/e1-train-snack', mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    await busyRun();
    expect((await call('DELETE', '/stages/e1-train/extras/e1-train-snack')).json()).toMatchObject({ code: 'JOURNEY_BUSY' });
    expect(await JourneyVersion.countDocuments()).toBe(1);
  });
});

describe('POST /v1/trips/:id/journey/undo', () => {
  const content = ({ version: _v, ...journey }: any) => journey;

  it('v1 → v2 → v3, then undo gives v4 = v2, undo gives v5 = v1, then NOTHING_TO_UNDO', async () => {
    const v2 = (await call('DELETE', '/stages/e1-train/extras/e1-train-snack')).json().data;
    const alt = await call('DELETE', '/stages/e2-stay');
    expect((await run(alt.json().data.executionId)).execution.status).toBe('completed');
    const v3 = await journeyNow();
    expect(v3.version).toBe(3);
    emits.toTrip.mockClear();

    const v4 = await call('POST', '/undo');
    expect(v4.statusCode, v4.body).toBe(200);
    expect(v4.json().data.version).toBe(4);
    expect(content(v4.json().data)).toEqual(content(v2));
    const v5 = (await call('POST', '/undo')).json().data;
    expect(v5.version).toBe(5);
    expect(content(v5)).toEqual(content(v1));
    const none = await call('POST', '/undo');
    expect([none.statusCode, none.json().code]).toEqual([409, 'NOTHING_TO_UNDO']);
    expect(emitted('journey.updated')).toEqual([
      { tripId, version: 4, reason: 'undo' },
      { tripId, version: 5, reason: 'undo' },
    ]);

    const versions = await call('GET', '/versions', mum);
    expect(versions.statusCode).toBe(200);
    expect(versions.json().data.map((v: any) => [v.version, v.reason, v.changedFromStageId])).toEqual([
      [5, 'undo', null],
      [4, 'undo', null],
      [3, 'remove', 'e2-stay'],
      [2, 'remove', 'e1-train'],
      [1, 'plan', null],
    ]);
    expect(versions.json().data.every((v: any) => !Number.isNaN(Date.parse(v.createdAt)))).toBe(true);
  });

  it('undo after a new change steps back over it, then on past what the earlier undo restored', async () => {
    await call('DELETE', '/stages/e1-train/extras/e1-train-snack');
    expect((await call('POST', '/undo')).json().data.version).toBe(3);
    const v4 = (await call('DELETE', '/stages/e1-train/extras/e1-train-snack')).json().data;
    expect(v4.version).toBe(4);
    const v5 = (await call('POST', '/undo')).json().data;
    expect(content(v5)).toEqual(content(v1));
    expect((await call('POST', '/undo')).json()).toMatchObject({ code: 'NOTHING_TO_UNDO' });
  });

  it('409 NOTHING_TO_UNDO on version 1; 403 for a circle member; 409 JOURNEY_BUSY while a run is going', async () => {
    expect((await call('POST', '/undo')).json()).toMatchObject({ code: 'NOTHING_TO_UNDO' });
    await call('DELETE', '/stages/e1-train/extras/e1-train-snack');
    expect((await call('POST', '/undo', mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    await busyRun();
    expect((await call('POST', '/undo')).json()).toMatchObject({ code: 'JOURNEY_BUSY' });
    expect((await Trip.findById(tripId).lean())!.currentJourneyVersion).toBe(2);
  });
});

describe('GET /v1/trips/:id/journey/versions', () => {
  it('travellers and circle members read it; a stranger is 403', async () => {
    expect((await call('GET', '/versions')).json().data).toEqual([{ version: 1, reason: 'plan', changedFromStageId: null, healSummary: null, createdAt: expect.any(String) }]);
    expect((await call('GET', '/versions', mum)).statusCode).toBe(200);
    expect((await call('GET', '/versions', stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });
});

describe('replan rules on the agent answer', () => {
  async function rejected(path: string, body: Record<string, unknown> = {}) {
    const res = await call(path.endsWith('alternative') ? 'POST' : 'DELETE', path, owner, path.endsWith('alternative') ? body : undefined);
    expect(res.statusCode, res.body).toBe(202);
    const result = await run(res.json().data.executionId);
    expect(result.execution.status).toBe('failed');
    expect(await JourneyVersion.countDocuments({ tripId })).toBe(1);
    expect((await Trip.findById(tripId).lean())!.currentJourneyVersion).toBe(1);
    // A booked stage shows as locked on GET.
    const booked = new Set((await Booking.find({ tripId, status: 'confirmed' }).lean()).map((b) => b.legId));
    expect(await journeyNow()).toEqual({ ...v1, stages: v1.stages.map((s: { id: string }) => (booked.has(s.id) ? { ...s, locked: true } : s)) });
    expect(emitted('journey.updated')).toEqual([]);
    const failed = emitted('agent.execution.updated').at(-1);
    expect(failed).toMatchObject({ status: 'failed', message: result.execution.errorMessage });
    return result;
  }

  it('changing the first cab is fine for the first hop, but a replan of the second hop that changes it is AI_OUTPUT_INVALID', async () => {
    mutate = (r) => {
      r.data['journey'].stages[0].amount += 10;
    };
    const { outcome, execution } = await rejected('/stages/e2-stay');
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: [expect.stringMatching(/^Stage 1 must stay 'e1-to-station'.*because it is at or before 'e1-event', the last fixed event before 'e2-stay'/)] } });
    expect(execution.errorMessage).toMatch(/^AI_OUTPUT_INVALID/);
  });

  it('a booked stage must come back unchanged even after the changed stage', async () => {
    await Booking.create({ tripId, userId: owner, approvalId: new Types.ObjectId(), legId: 'e2-flight', kind: 'flight', provider: 'test', status: 'confirmed', amount: 1, idempotencyKey: 'k2' });
    mutate = (r) => {
      const flight = r.data['journey'].stages.find((st: any) => st.id === 'e2-flight');
      flight.to = { ...flight.to, name: 'Somewhere else' };
    };
    const { outcome } = await rejected('/stages/e1-train/alternative');
    expect(outcome).toMatchObject({ details: { errors: [expect.stringMatching(/^Stage 'e2-flight' .* is booked and must come back unchanged$/)] } });
  });

  it('an event that moves place is rejected even after the changed stage', async () => {
    mutate = (r) => {
      const event = r.data['journey'].stages.find((s: any) => s.id === 'e2-event');
      event.event.place = { ...event.event.place, lat: event.event.place.lat + 0.5 };
    };
    const { outcome } = await rejected('/stages/e1-train/alternative');
    expect(outcome).toMatchObject({ details: { errors: [expect.stringMatching(/^Event stage 'e2-event' \(Conference\) must keep its times/)] } });
  });

  it('a new train or flight that matches no tool result from this run is rejected', async () => {
    mutate = (r) => {
      const flight = r.data['journey'].stages.find((s: any) => s.kind === 'transport' && s.id.startsWith('e1-'));
      flight.amount += 1;
    };
    const { outcome } = await rejected('/stages/e1-train/alternative');
    expect(outcome).toMatchObject({ code: 'AI_OUTPUT_INVALID', details: { errors: [expect.stringMatching(/matches no search_transport result from this run$/)] } });
  });

  it('a removal that keeps the stage unchanged is rejected', async () => {
    canned = { status: 'success', data: { journey: v1 }, schemaVersion: '1.0' };
    const { outcome } = await rejected('/stages/e2-stay');
    expect(outcome).toMatchObject({ details: { errors: ["Stage 'e2-stay' was to be removed but is still there unchanged"] } });
  });

  it('an alternative that is the same train under a new id is NO_ALTERNATIVE and keeps v1', async () => {
    const train = v1.stages.find((s: any) => s.id === 'e1-train');
    // The agent's "alternative": the current train under a new id, and its number written another way.
    const number = /^(\d{4,5})\s+(.*)$/.exec(train.title);
    const renamed = number ? `${number[2]} (${number[1]})` : train.title;
    canned = { status: 'success', data: { journey: { ...v1, stages: v1.stages.map((s: any) => (s.id === 'e1-train' ? { ...s, id: 'e1-train-alt', title: renamed } : s)) } }, schemaVersion: '1.0' };
    const { outcome, execution } = await rejected('/stages/e1-train/alternative');
    expect(outcome).toMatchObject({ code: 'NO_ALTERNATIVE', details: { stageId: 'e1-train', offered: 'e1-train-alt' } });
    expect(execution.errorMessage).toBe(`NO_ALTERNATIVE: No other option for ${renamed}: the agent offered the same train again`);
  });

  it('"cheaper" when nothing costs less than the current train fails with "No cheaper option found" and keeps v1', async () => {
    expect(v1.stages[1].amount).toBe(360);
    const { execution } = await rejected('/stages/e1-train/alternative', { hint: 'cheaper' });
    expect(execution.errorMessage).toBe('AI_SERVICE_FAILED: AI service reported the run as failed: No cheaper option found');
  });

  it('"cheaper" with a cheaper option is accepted and the new stage costs less', async () => {
    const faster = await call('POST', '/stages/e1-train/alternative', owner, { hint: 'faster' });
    expect((await run(faster.json().data.executionId)).execution.status).toBe('completed');
    const v2 = await journeyNow();
    const flight = v2.stages.find((st: any) => st.id === 'e1-flight');
    const res = await call('POST', '/stages/e1-flight/alternative', owner, { hint: 'cheaper' });
    const { execution } = await run(res.json().data.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    const v3 = await journeyNow();
    const replaced = v3.stages.find((st: any) => st.kind === 'transport' && st.id.startsWith('e1-'));
    expect(replaced.amount).toBeLessThan(flight.amount);
    expect(v3.version).toBe(3);
  });

  it('a failed replan leaves the version untouched and sends the reason over the socket', async () => {
    canned = { status: 'failed', data: {}, warnings: ['No other flight reaches Mumbai in time'], schemaVersion: '1.0' };
    const { execution } = await rejected('/stages/e1-train/alternative');
    expect(execution.errorMessage).toBe('AI_SERVICE_FAILED: AI service reported the run as failed: No other flight reaches Mumbai in time');
  });

  it('a replan that fails after the AI posted a progress step still ends failed, so the trip is not left busy', async () => {
    beforeReply = async (requestId, token) => {
      const res = await app.inject({ method: 'POST', url: '/internal/agent-events', headers: { authorization: token }, payload: { requestId, step: 'replan_journey', status: 'started' } });
      expect(res.statusCode, res.body).toBe(200);
    };
    canned = { status: 'failed', data: {}, warnings: ['Nothing else fits'], schemaVersion: '1.0' };
    const { execution } = await rejected('/stages/e1-train/alternative');
    expect(execution.steps.map((s: { label: string }) => s.label)).toEqual(['replan_journey']);
    expect(execution.warnings).toEqual(['Nothing else fits']);
    expect((await call('DELETE', '/stages/e1-train/extras/e1-train-snack')).statusCode).toBe(200);
  });

  it('a replan whose journey moved on while it ran is JOURNEY_BUSY and saves nothing', async () => {
    mutate = async () => {
      await saveJourneyVersion(await findTrip(tripId), { title: v1.title, stages: v1.stages }, owner, { reason: 'remove' });
    };
    const res = await call('POST', '/stages/e1-train/alternative', owner, {});
    const { outcome, execution } = await run(res.json().data.executionId);
    expect(outcome).toMatchObject({ code: 'JOURNEY_BUSY' });
    expect(execution.status).toBe('failed');
    expect(await JourneyVersion.countDocuments({ tripId })).toBe(2);
  });
});
