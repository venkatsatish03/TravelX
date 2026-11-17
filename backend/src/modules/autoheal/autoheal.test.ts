import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';
import { buildJourneyFromTools, CannotPlan, plannedEvents, replanJourneyFromTools, type PlannedEvent } from '../../testing/journey-builder.js';
import type { Journey, Stage } from '../../shared/contracts/journey.js';

const emits = vi.hoisted(() => ({ toTrip: vi.fn(), toUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: emits.toTrip, emitToUser: emits.toUser }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

type Reply = { requestId: string; status: string; data: Record<string, any>; warnings?: string[]; schemaVersion: string };

let canned: Omit<Reply, 'requestId'> | null = null;
let replyWarnings: string[] = [];
let lastRequest: Record<string, any> = {};
let app: FastifyInstance;

const fakeAi = Fastify();
fakeAi.post('/run', async (req) => {
  const request = req.body as Record<string, any>;
  lastRequest = request;
  const requestId = String(request['requestId']);
  const token = String(req.headers.authorization ?? '');
  if (canned) return { ...canned, requestId };
  const call = async <T,>(name: string, input: Record<string, unknown>): Promise<T> => {
    const res = await app.inject({ method: 'POST', url: `/internal/tools/${name}`, headers: { authorization: token, 'x-correlation-id': `tool-${name}` }, payload: input });
    if (res.statusCode !== 200) throw new Error(`${name}: ${res.body}`);
    return res.json().data as T;
  };
  const ctx = request['context'];
  const events = plannedEvents(ctx.events.map(({ label, at, placeText }: PlannedEvent) => ({ label, at, placeText })), request['message'], ctx.trip);
  try {
    if (request['mode'] === 'replan') {
      const journey = await replanJourneyFromTools(call, { current: ctx.currentJourney, change: ctx.change, events, ...(ctx.stageStatus ? { stageStatus: ctx.stageStatus } : {}) });
      return { requestId, status: 'success', data: { journey }, warnings: replyWarnings, schemaVersion: '1.0' };
    }
    const built = await buildJourneyFromTools(call, { tripId: request['tripId'], title: 'Hyderabad → Bengaluru → Mumbai', travellers: 1, origin: ctx.originPoint, events });
    return { requestId, status: 'success', data: { trip: { title: 'Hyderabad → Bengaluru → Mumbai', travellers: 1, events }, journey: built.journey }, schemaVersion: '1.0' };
  } catch (err) {
    if (err instanceof CannotPlan) return { requestId, status: 'failed', data: {}, warnings: [err.message], schemaVersion: '1.0' };
    throw err;
  }
});
const aiUrl = await fakeAi.listen({ port: 0, host: '127.0.0.1' });
process.env['AI_SERVICE_URL'] = aiUrl;
process.env['AI_TOOL_SECRET'] = 'heal-tool-secret-0123456789';
process.env['PUBLIC_BASE_URL'] = 'http://backend.test';
process.env['DEMO_TOOLS'] = '1';

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, CircleMember, JourneyVersion, LocationPoint, TripSignal, User, UserPreferences } = await import('../../shared/models.js');
const { runAgentJob } = await import('../planning/agent-run.js');
const { findTrip } = await import('../trips/trips.service.js');
const { currentJourneyWithStatus } = await import('../journey/journey.service.js');
const { assessImpact, cascade, healSummaryOf, withShift } = await import('./autoheal.impact.js');
const { processPendingSignals } = await import('./autoheal.service.js');
const { detectFromLocation, isActive, nextTransport, watchTick } = await import('./autoheal.watcher.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const D1 = inDays(3);
const D2 = inDays(4);
const label = (day: string) => `${Number(day.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(day.slice(5, 7)) - 1]}`;
const MESSAGE = `I have an interview in Bengaluru at 12:00 on ${label(D1)}, then a conference in Mumbai at 09:00 on ${label(D2)}`;
const HOME = { name: 'Hyderabad', lat: 17.39, lng: 78.49 };
const MIN = 60000;

let owner: string;
let mum: string;
let tripId: string;
let v1: Omit<Journey, 'stages'> & { stages: (Stage & { status: string })[] };
const realFetch = globalThis.fetch;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'DELETE', path: string, userId = owner, payload?: Record<string, unknown>) => {
  const options: InjectOptions = { method, url: `/v1/trips/${tripId}${path}`, headers: { ...auth(userId), 'x-correlation-id': `c-${Math.random()}` } };
  if (payload !== undefined) options.payload = payload;
  return app.inject(options);
};
const journeyNow = async () => (await call('GET', '/journey')).json().data;
const simulate = (stageId: string, kind: string, minutes?: number) => call('POST', '/journey/simulate-disruption', owner, { stageId, kind, ...(minutes === undefined ? {} : { minutes }) });
const emitted = (event: string) => emits.toTrip.mock.calls.filter(([, name]) => name === event).map(([, , payload]) => payload);
const alerts = () => emits.toUser.mock.calls.filter(([, name]) => name === 'journey.alert').map(([userId, , payload]) => ({ userId, ...payload }));
const content = ({ version: _v, ...journey }: any) => ({ ...journey, stages: journey.stages.map(({ status: _s, ...s }: any) => s) });

async function run(executionId: string) {
  await runAgentJob({ executionId }).catch(() => null);
  return (await AgentExecution.findById(executionId).lean())!;
}

/** Minutes of delay on `stageId` that the timeline can't absorb, so the test always lands on a heal. */
function breakingDelay(journey: Journey, stageId: string, atLeast = 90): number {
  for (let m = atLeast; m < 24 * 60; m += 15) {
    if (assessImpact(journey, new Map(), { stageId, kind: 'delay', minutes: m }).verdict === 'heal') return m;
  }
  throw new Error('no delay breaks the journey');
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
  canned = null;
  replyWarnings = [];
  const apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => (String(input).startsWith(aiUrl) ? realFetch(input, init) : apis.fetch(input, init)));
  const [a, m] = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Mum', phone: '+919811111111', locale: 'en-IN' },
  ]);
  [owner, mum] = [String(a!._id), String(m!._id)];
  await UserPreferences.create({ userId: owner, homeCity: HOME });
  const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { ...auth(owner), 'x-correlation-id': `plan-${Math.random()}` }, payload: { message: MESSAGE } });
  ({ tripId } = res.json().data);
  expect((await run(res.json().data.executionId)).status).toBe('completed');
  await CircleMember.create({ tripId, userId: mum, name: 'Mum', phone: '+919811111111', role: 'family', canSeeLocation: true, inviteStatus: 'accepted', inviteCode: 'MUMCODE2', invitedBy: owner, acceptedAt: new Date() });
  v1 = await journeyNow();
  emits.toTrip.mockClear();
  emits.toUser.mockClear();
});

describe('the impact check', () => {
  const stage = (id: string, kind: Stage['kind'], start: string, end: string, extra: Partial<Stage> = {}): Stage => ({
    id, order: 0, kind, title: id, subtitle: '', startAt: start, endAt: end, durationMin: (Date.parse(end) - Date.parse(start)) / MIN, amount: null, valueState: 'unknown', locked: kind === 'event', extras: [], ...extra,
  });
  const day = '2030-01-10T';
  const journey = {
    stages: [
      stage('cab', 'commute', `${day}05:00:00+05:30`, `${day}05:30:00+05:30`, { mode: 'cab' }),
      stage('train', 'transport', `${day}06:00:00+05:30`, `${day}09:00:00+05:30`, { mode: 'train', title: '12760 Charminar Express' }),
      stage('cab2', 'commute', `${day}09:10:00+05:30`, `${day}09:40:00+05:30`, { mode: 'cab' }),
      stage('ev', 'event', `${day}11:00:00+05:30`, `${day}12:00:00+05:30`, { event: { label: 'Interview', at: `${day}11:00:00+05:30`, place: { name: 'Office', lat: 1, lng: 1 }, kind: 'fixed' } }),
    ].map((s, i) => ({ ...s, order: i + 1 })),
  };

  it('a 20 min train delay that still leaves 30 min before the event is minor, with the note in the traveller\'s words', () => {
    expect(assessImpact(journey, new Map(), { stageId: 'train', kind: 'delay', minutes: 20 })).toEqual({ verdict: 'minor', warning: "Train delayed 20 min: you'll still make your 11:00 interview" });
  });

  it('a 90 min train delay is a heal from the train itself, with the reason and cause', () => {
    expect(assessImpact(journey, new Map(), { stageId: 'train', kind: 'delay', minutes: 90 })).toEqual({
      verdict: 'heal', fromStageId: 'train', shift: null, cause: 'Train 12760 is 90 min late', reason: "Train 12760 is 90 min late, so you'd reach Interview just as it starts (30 min needed)",
    });
  });

  it('on board, the heal starts from the next stage and the backend shifts the train\'s arrival', () => {
    const impact = assessImpact(journey, new Map([['train', 'on_board']]), { stageId: 'train', kind: 'delay', minutes: 90 });
    expect(impact).toMatchObject({ verdict: 'heal', fromStageId: 'cab2', shift: { stageId: 'train', minutes: 90 } });
    const shifted = withShift(journey as Journey, { stageId: 'train', minutes: 90 });
    expect([shifted.stages[1]!.startAt, shifted.stages[1]!.endAt, shifted.stages[1]!.durationMin]).toEqual([`${day}06:00:00+05:30`, `${day}10:30:00+05:30`, 270]);
  });

  it('running late for a train that has not left is a heal (it leaves without you); for the cab before it, minor while the train is still caught', () => {
    expect(assessImpact(journey, new Map(), { stageId: 'train', kind: 'running_late', minutes: 5 }).verdict).toBe('heal');
    expect(assessImpact(journey, new Map(), { stageId: 'cab', kind: 'running_late', minutes: 20 })).toEqual({ verdict: 'minor', warning: "Running 20 min late: you'll still make your 11:00 interview" });
    expect(assessImpact(journey, new Map(), { stageId: 'cab', kind: 'running_late', minutes: 45 })).toMatchObject({ verdict: 'heal', reason: expect.stringContaining('miss Train 12760 by 15 min') });
  });

  it('a cancellation always heals; a done or taken-another-way stage is ignored', () => {
    expect(assessImpact(journey, new Map(), { stageId: 'train', kind: 'cancel' })).toMatchObject({ verdict: 'heal', cause: 'Train 12760 was cancelled' });
    expect(assessImpact(journey, new Map([['train', 'done']]), { stageId: 'train', kind: 'delay', minutes: 300 })).toEqual({ verdict: 'ignore', why: 'stage_done' });
    expect(assessImpact(journey, new Map(), { stageId: 'nope', kind: 'delay', minutes: 5 })).toEqual({ verdict: 'ignore', why: 'stage_not_in_journey' });
  });

  it('commutes move later and the next event is checked against the 30 min buffer', () => {
    const { broken, shifted } = cascade(journey.stages, 1, 0, 40);
    expect(broken).toBeNull();
    expect([shifted[2]!.startAt, shifted[2]!.endAt]).toEqual([`${day}09:40:00+05:30`, `${day}10:10:00+05:30`]);
  });

  it('the heal summary names the cause, the new train or flight and the event it reaches', () => {
    const next = { ...journey, stages: [journey.stages[0]!, { ...journey.stages[1]!, id: 'flight', mode: 'flight' as const, kind: 'transport' as const, title: 'IndiGo 6E 6112' }, ...journey.stages.slice(2)] };
    expect(healSummaryOf(journey as Journey, next as Journey, 'train', 'Train 12760 is 90 min late')).toBe('Train 12760 is 90 min late. Moved you to IndiGo 6E 6112 to reach your 11:00 interview');
  });
});

describe('POST /v1/trips/:id/journey/stages/:stageId/status', () => {
  it('stores the status on the current version, keeps a history, emits stage.status.updated and shows it on GET /journey', async () => {
    const res = await call('POST', '/journey/stages/e1-train/status', owner, { status: 'on_board' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ tripId, stageId: 'e1-train', status: 'on_board', version: 1 });
    expect(emitted('stage.status.updated')).toEqual([{ tripId, stageId: 'e1-train', status: 'on_board' }]);
    const journey = await journeyNow();
    expect(journey.version).toBe(1);
    expect(journey.stages.map((s: any) => [s.id, s.status]).slice(0, 3)).toEqual([['e1-to-station', 'planned'], ['e1-train', 'on_board'], ['e1-to-venue', 'planned']]);
    await call('POST', '/journey/stages/e1-train/status', owner, { status: 'done' });
    const row = (await JourneyVersion.findOne({ version: 1 }).lean())!;
    expect(row.statusHistory.map((h) => h.status)).toEqual(['on_board', 'done']);
    expect(row.stageStatus.map((s) => [s.stageId, s.status])).toEqual([['e1-train', 'done']]);
    expect((await call('GET', '/journey', mum)).json().data.stages[1].status).toBe('done');
  });

  it('on_board and done lock the stage for alternatives and removals (STAGE_LOCKED, reason on_board/done); took_other does not', async () => {
    await call('POST', '/journey/stages/e1-train/status', owner, { status: 'on_board' });
    expect((await call('POST', '/journey/stages/e1-train/alternative', owner, {})).json()).toMatchObject({ code: 'STAGE_LOCKED', details: { stageId: 'e1-train', reason: 'on_board' } });
    await call('POST', '/journey/stages/e2-stay/status', owner, { status: 'done' });
    expect((await call('DELETE', '/journey/stages/e2-stay')).json()).toMatchObject({ code: 'STAGE_LOCKED', details: { reason: 'done' } });
    await call('POST', '/journey/stages/e2-flight/status', owner, { status: 'took_other' });
    expect((await call('POST', '/journey/stages/e2-flight/alternative', owner, {})).statusCode).toBe(202);
  });

  it('statuses carry to the next version for stages that keep their id', async () => {
    await call('POST', '/journey/stages/e1-train/status', owner, { status: 'done' });
    const v2 = (await call('DELETE', '/journey/stages/e1-train/extras/e1-train-snack')).json().data;
    expect(v2.version).toBe(2);
    expect(v2.stages[1].status).toBe('done');
  });

  it('a replan answer that changes an on-board stage is rejected', async () => {
    const res = await call('POST', '/journey/stages/e2-flight/alternative', owner, {});
    await call('POST', '/journey/stages/e1-train/status', owner, { status: 'on_board' });
    const changed = { ...v1, stages: v1.stages.map(({ status: _s, ...s }) => (s.id === 'e1-train' ? { ...s, amount: (s.amount ?? 0) + 1 } : s)) };
    canned = { status: 'success', data: { journey: changed }, schemaVersion: '1.0' };
    const execution = await run(res.json().data.executionId);
    expect(execution.status).toBe('failed');
    expect(execution.errorMessage).toMatch(/AI_OUTPUT_INVALID/);
  });

  it('travellers only; 400 for planned or unknown fields; 404 for an unknown stage', async () => {
    expect((await call('POST', '/journey/stages/e1-train/status', mum, { status: 'done' })).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    expect((await call('POST', '/journey/stages/e1-train/status', owner, { status: 'planned' })).statusCode).toBe(400);
    expect((await call('POST', '/journey/stages/e1-train/status', owner, { status: 'done', at: 'x' })).statusCode).toBe(400);
    expect((await call('POST', '/journey/stages/nope/status', owner, { status: 'done' })).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
  });
});

describe('disruption signals', () => {
  it('a delayed check-in with minutes is a running_late signal for the next stage; a small one is a minor note, no replan', async () => {
    const res = await call('POST', '/checkins', owner, { clientId: 'late-1', kind: 'delayed', minutes: 10, capturedAt: new Date().toISOString() });
    expect(res.statusCode, res.body).toBe(201);
    const signal = (await TripSignal.findOne().lean())!;
    expect(signal).toMatchObject({ stageId: 'e1-to-station', kind: 'running_late', minutes: 10, source: 'checkin', outcome: 'minor', version: 1 });
    const note = "Running 10 min late: you'll still make your 12:00 interview";
    expect(signal.message).toBe(note);
    const journey = await journeyNow();
    expect([journey.version, journey.warnings]).toEqual([1, expect.arrayContaining([note])]);
    expect(await AgentExecution.countDocuments({ mode: 'replan' })).toBe(0);
    expect(alerts().map((a) => a.userId).sort()).toEqual([owner, mum].sort());
    expect(alerts()[0]).toMatchObject({ tripId, kind: 'delay_minor', message: note, stageId: 'e1-to-station', version: 1 });
  });

  it('the same stage and kind within 30 minutes counts once; another kind is a new signal', async () => {
    const first = (await simulate('e1-to-station', 'running_late', 5)).json().data;
    expect(first).toMatchObject({ duplicate: false, signal: { outcome: 'minor', source: 'simulated' } });
    expect((await simulate('e1-to-station', 'running_late', 8)).json().data).toEqual({ duplicate: true, signal: null });
    expect((await simulate('e1-to-station', 'delay', 5)).json().data.duplicate).toBe(false);
    expect(await TripSignal.countDocuments()).toBe(2);
    const journey = await journeyNow();
    expect(journey.warnings.filter((w: string) => w.startsWith('Running 5 min late'))).toHaveLength(1);
  });

  it('a 90 min delay on the train heals: version + 1 with reason auto_heal and a summary, journey.healed is sent, and undo restores it', async () => {
    const minutes = breakingDelay(v1, 'e1-train');
    const train = v1.stages.find((s) => s.id === 'e1-train')!;
    const res = await simulate('e1-train', 'delay', minutes);
    expect(res.statusCode, res.body).toBe(200);
    const { signal } = res.json().data;
    expect(signal).toMatchObject({ stageId: 'e1-train', kind: 'delay', minutes, outcome: 'healing', executionId: expect.any(String) });
    const execution = await run(signal.executionId);
    expect(execution.status, execution.errorMessage).toBe('completed');
    expect(execution.change).toMatchObject({ action: 'heal', stageId: 'e1-train', signal: { stageId: 'e1-train', kind: 'delay', minutes, source: 'simulated' } });
    expect(lastRequest).toMatchObject({ mode: 'replan', context: { change: { stageId: 'e1-train', action: 'heal', signal: { kind: 'delay', minutes }, reason: expect.stringContaining(`${minutes} min late`) } } });

    const v2 = await journeyNow();
    expect(v2.version).toBe(2);
    expect(v2.stages.some((s: Stage) => s.title === train.title)).toBe(false);
    expect(v2.stages.filter((s: Stage) => s.kind === 'event').map((s: Stage) => s.startAt)).toEqual(v1.stages.filter((s) => s.kind === 'event').map((s) => s.startAt));
    const row = (await JourneyVersion.findOne({ version: 2 }).lean())!;
    expect([row.reason, row.changedFromStageId]).toEqual(['auto_heal', 'e1-train']);
    expect(row.healSummary).toMatch(new RegExp(`^.+ is ${minutes} min late\\. Moved you to .+ to reach your 12:00 interview$`));
    expect(emitted('journey.updated')).toEqual([{ tripId, version: 2, reason: 'auto_heal', changedFromStageId: 'e1-train' }]);
    expect(emitted('journey.healed')).toEqual([{ tripId, version: 2, healSummary: row.healSummary }]);
    expect(alerts().filter((a) => a.kind === 'healed').map((a) => a.userId).sort()).toEqual([owner, mum].sort());
    expect((await TripSignal.findById(signal.id).lean())!.outcome).toBe('healed');
    expect((await call('GET', '/journey/versions')).json().data[0]).toMatchObject({ version: 2, reason: 'auto_heal', healSummary: row.healSummary });

    const undone = await call('POST', '/journey/undo');
    expect(undone.statusCode, undone.body).toBe(200);
    expect(content(undone.json().data)).toEqual(content(v1));
  });

  it("the heal summary is the agent's warnings[0] when it sends one", async () => {
    const { signal } = (await simulate('e1-train', 'delay', breakingDelay(v1, 'e1-train'))).json().data;
    replyWarnings = ['Your train is late, so you are on a faster one now'];
    expect((await run(signal.executionId)).status).toBe('completed');
    expect((await JourneyVersion.findOne({ version: 2 }).lean())!.healSummary).toBe('Your train is late, so you are on a faster one now');
    expect(emitted('journey.healed')).toEqual([{ tripId, version: 2, healSummary: 'Your train is late, so you are on a faster one now' }]);
  });

  it('the heal request follows the contract: stages carry status, delay and running_late carry minutes, and status is not stored in the version', async () => {
    const { ReplanChange } = await import('../../shared/contracts/agent.js');
    await call('POST', '/journey/stages/e1-to-station/status', owner, { status: 'done' });
    await call('POST', '/checkins', owner, { clientId: 'late-train', kind: 'delayed', capturedAt: new Date().toISOString() });
    const signal = (await TripSignal.findOne().lean())!;
    expect([signal.stageId, signal.minutes]).toEqual(['e1-train', null]);
    expect(signal.outcome).toBe('healing');
    const execution = await run(String(signal.executionId));
    const change = lastRequest['context'].change;
    expect(ReplanChange.safeParse(change).success).toBe(true);
    expect(change).toMatchObject({ action: 'heal', signal: { kind: 'running_late', minutes: 15, source: 'checkin' }, reason: expect.any(String) });
    expect(lastRequest['context'].currentJourney.stages.map((s: Stage) => s.status).slice(0, 2)).toEqual(['done', 'planned']);
    if (execution.status === 'completed') {
      const stored = (await JourneyVersion.findOne({ version: 2 }).lean())!.journey as { stages: Record<string, unknown>[] };
      expect(stored.stages.some((s) => 'status' in s)).toBe(false);
      expect((await journeyNow()).stages[0].status).toBe('done');
    }
  });

  it('a heal that finds nothing keeps the version, adds a warning and tells everyone', async () => {
    const minutes = breakingDelay(v1, 'e1-train');
    const { signal } = (await simulate('e1-train', 'delay', minutes)).json().data;
    canned = { status: 'failed', data: {}, warnings: ['No train or flight still gets you there'], schemaVersion: '1.0' };
    const execution = await run(signal.executionId);
    expect(execution.status).toBe('failed');
    const journey = await journeyNow();
    const text = "We couldn't find a way to make your 12:00 interview. Call the venue or change your plans";
    expect(journey.version).toBe(1);
    expect(journey.warnings).toContain(text);
    expect(await JourneyVersion.countDocuments()).toBe(1);
    expect((await TripSignal.findById(signal.id).lean())).toMatchObject({ outcome: 'heal_failed', message: text });
    expect(alerts().filter((a) => a.kind === 'heal_failed')).toHaveLength(2);
    expect(emitted('journey.healed')).toEqual([]);
  });

  it("a failed heal with the agent's alert tells the traveller how late they will be, not the general note", async () => {
    const minutes = breakingDelay(v1, 'e1-train');
    const { signal } = (await simulate('e1-train', 'delay', minutes)).json().data;
    const alert = "Train 12785 is 200 min late. You'll be about 25 min late for your 12:00 interview: the earliest you can get there is 12:25. Let them know you're running late.";
    canned = { status: 'failed', data: { alert }, warnings: [alert, 'No option from Hyderabad reaches Interview by 11:30'], schemaVersion: '1.0' };
    const execution = await run(signal.executionId);
    expect(execution.status).toBe('failed');
    const journey = await journeyNow();
    expect(journey.version).toBe(1);
    expect(journey.warnings).toContain(alert);
    expect(journey.warnings.some((w: string) => w.startsWith("We couldn't find a way"))).toBe(false);
    expect((await TripSignal.findById(signal.id).lean())).toMatchObject({ outcome: 'heal_failed', message: alert });
    expect(alerts().filter((a) => a.kind === 'heal_failed').map((a) => a.message)).toEqual([alert, alert]);
  });

  it('on board, the agent gets the train ending later and re-plans from the next stage; the train comes back as it was sent', async () => {
    await call('POST', '/journey/stages/e1-train/status', owner, { status: 'on_board' });
    const minutes = breakingDelay(v1, 'e1-train');
    const { signal } = (await simulate('e1-train', 'delay', minutes)).json().data;
    expect(signal.outcome).toBe('healing');
    const execution = await run(signal.executionId);
    expect(execution.change).toMatchObject({ stageId: 'e1-to-venue', shift: { stageId: 'e1-train', minutes } });
    const train = v1.stages.find((s) => s.id === 'e1-train')!;
    const sent = lastRequest['context'].currentJourney.stages.find((s: Stage) => s.id === 'e1-train');
    expect(Date.parse(sent.endAt) - Date.parse(train.endAt)).toBe(minutes * MIN);
    expect(lastRequest['context'].stageStatus).toEqual({ 'e1-train': 'on_board' });
    const journey = await journeyNow();
    if (execution.status === 'completed') {
      expect(journey.stages.find((s: Stage) => s.id === 'e1-train').endAt).toBe(sent.endAt);
      expect(journey.stages.find((s: Stage) => s.id === 'e1-train').status).toBe('on_board');
    } else {
      expect(journey.version).toBe(1);
      expect(journey.warnings.some((w: string) => w.startsWith("We couldn't find a way"))).toBe(true);
    }
  });

  it('waits while another run holds the journey (JOURNEY_BUSY), then the watcher handles it', async () => {
    const busy = await AgentExecution.create({ requestId: `busy-${Math.random()}`, userId: owner, tripId, goal: 'x', mode: 'plan', status: 'running' });
    const res = (await simulate('e1-to-station', 'running_late', 5)).json().data;
    expect(res).toMatchObject({ duplicate: false, waiting: true, signal: { outcome: null, handledAt: null } });
    await AgentExecution.updateOne({ _id: busy._id }, { $set: { status: 'completed' } });
    expect(await processPendingSignals()).toBe(1);
    expect((await TripSignal.findById(res.signal.id).lean())!.outcome).toBe('minor');
  });

  it('a heal run blocks user changes with JOURNEY_BUSY until it ends', async () => {
    await simulate('e1-train', 'cancel');
    expect((await call('POST', '/journey/undo')).json()).toMatchObject({ code: 'JOURNEY_BUSY' });
  });

  it('400 for a bad body, 404 STAGE_NOT_FOUND for an unknown stage, 403 for a circle member', async () => {
    expect((await call('POST', '/journey/simulate-disruption', owner, { stageId: 'e1-train', kind: 'meteor' })).statusCode).toBe(400);
    expect((await simulate('nope', 'delay', 5)).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect((await call('POST', '/journey/simulate-disruption', mum, { stageId: 'e1-train', kind: 'delay' })).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });
});

describe('the watcher', () => {
  it('a trip is active from 24 h before its journey starts until its last event', () => {
    const start = Date.parse(v1.totals.startAt);
    const lastEvent = Date.parse(v1.stages.at(-1)!.startAt);
    expect(isActive(v1, new Date(start - 25 * 3600000))).toBe(false);
    expect(isActive(v1, new Date(start - 23 * 3600000))).toBe(true);
    expect(isActive(v1, new Date(lastEvent + MIN))).toBe(false);
  });

  it('location: too far from the station to make the train (drive time + 15 min) raises running_late with the minutes late, and the tick heals', async () => {
    const trip = await findTrip(tripId);
    const { journey, statuses } = await currentJourneyWithStatus(trip);
    const train = nextTransport(journey, statuses, new Date(Date.parse(journey.totals.startAt)))!;
    expect(train.id).toBe('e1-train');
    const now = new Date(Date.parse(train.startAt) - 20 * MIN);
    await LocationPoint.create({ tripId, userId: owner, clientPointId: 'p1', lat: HOME.lat, lng: HOME.lng, position: { type: 'Point', coordinates: [HOME.lng, HOME.lat] }, accuracyM: 10, capturedAt: new Date(now.getTime() - MIN), receivedAt: now, via: 'direct' });
    expect(await detectFromLocation({ trip, journey, statuses }, now)).toBe(1);
    const signal = (await TripSignal.findOne().lean())!;
    expect(signal).toMatchObject({ stageId: 'e1-train', kind: 'running_late', source: 'location' });
    expect(signal.minutes).toBeGreaterThan(0);
    expect(await detectFromLocation({ trip, journey, statuses }, now)).toBe(0);

    // The signal was detected "now" in the trip's future, so the tick (which runs at real time) handles it at once.
    await TripSignal.updateOne({ _id: signal._id }, { $set: { detectedAt: new Date() } });
    const tick = await watchTick(new Date());
    expect(tick.handled).toBe(1);
    expect((await TripSignal.findById(signal._id).lean())!.outcome).toBe('healing');
  });

  it('a traveller close enough to the station raises nothing', async () => {
    const trip = await findTrip(tripId);
    const { journey, statuses } = await currentJourneyWithStatus(trip);
    const train = journey.stages.find((s) => s.id === 'e1-train')!;
    const now = new Date(Date.parse(train.startAt) - 3 * 3600000);
    await LocationPoint.create({ tripId, userId: owner, clientPointId: 'p2', lat: train.from!.lat, lng: train.from!.lng, position: { type: 'Point', coordinates: [train.from!.lng, train.from!.lat] }, accuracyM: 10, capturedAt: now, receivedAt: now, via: 'direct' });
    expect(await detectFromLocation({ trip, journey, statuses }, now)).toBe(0);
  });
});
