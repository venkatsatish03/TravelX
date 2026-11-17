import { computeTotals, Journey, validateJourney, type Stage } from '../../../shared/contracts/journey.js';
import { TripPlans } from '../../../shared/contracts/plan.js';
import { demoDates } from '../../../seed/demo-dates.js';
import { expectStatus, get, post } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { connectError, Peer } from '../sockets.js';
import { objectId, selectStoredPlan, storedPlans, toolToken, waitForExecution, type World } from '../world.js';

const S = 'Flow 1 · Plan' as const;

function draft(w: World) {
  return { origin: 'Nizampet, Hyderabad', destination: 'Chennai', ...w.dates, deadlineLabel: 'Visa interview', travellers: 1, purpose: 'business' };
}

interface Card {
  mode: string;
  name: string;
  amount: number;
}

async function toolResults(w: World, requestId: string): Promise<{ cards: Card[]; stays: { name: string; amount: number }[]; calls: string[] }> {
  const rows = await w.db.collection('toolInvocations').find({ agentRequestId: requestId, result: 'success' }).toArray();
  const out = (r: any) => (r['sanitisedOutput'] ?? {}) as { cards?: Card[]; stays?: { name: string; amount: number }[] };
  return {
    cards: rows.flatMap((r) => out(r).cards ?? []),
    stays: rows.flatMap((r) => out(r).stays ?? []),
    calls: rows.map((r) => String(r['tool'])),
  };
}

export async function traceStages(w: World, requestId: string, stages: Stage[]): Promise<string[]> {
  const { cards, stays } = await toolResults(w, requestId);
  const unmatched: string[] = [];
  for (const stage of stages) {
    if (stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight')) {
      w.traceability.checked += 1;
      if (!cards.some((c) => c.mode === stage.mode && c.name === stage.title && c.amount === stage.amount)) unmatched.push(`${stage.id} ${stage.title} ₹${stage.amount}`);
    } else if (stage.kind === 'stay' && stage.amount !== null) {
      w.traceability.checked += 1;
      if (!stays.some((s) => s.name === stage.title)) unmatched.push(`${stage.id} ${stage.title}`);
    }
  }
  w.traceability.unmatched.push(...unmatched);
  return unmatched;
}

export async function traceLegs(w: World, requestId: string, plans: any): Promise<string[]> {
  const { cards, stays } = await toolResults(w, requestId);
  const unmatched: string[] = [];
  for (const plan of plans.plans) {
    for (const leg of plan.legs) {
      w.traceability.checked += 1;
      if (leg.kind === 'train' || leg.kind === 'flight') {
        if (!cards.some((c) => c.mode === leg.kind && c.name === leg.title && c.amount === leg.amount)) unmatched.push(`${plan.id}/${leg.id} ${leg.title} ₹${leg.amount}`);
      } else if (leg.kind === 'stay') {
        if (!stays.some((s) => s.name === leg.title)) unmatched.push(`${plan.id}/${leg.id} ${leg.title}`);
      }
    }
  }
  w.traceability.unmatched.push(...unmatched);
  return unmatched;
}

export async function planFlow(w: World): Promise<void> {
  const { aarav, priya, ravi } = w.actors;
  const d = demoDates();
  w.dates = { startDate: d.chennai.startDate, endDate: d.chennai.endDate, deadline: d.chennai.deadline };

  await rec.case(S, 'seeded trip "chennai" is readable by slug', 'GET /v1/trips/:id', async () => {
    const res = await get('/v1/trips/chennai', { as: aarav });
    expectStatus(res, 200);
    eq(res.data.slug, 'chennai', 'slug');
    w.chennai.id = res.data.id;
    const araku = await get('/v1/trips/araku', { as: aarav });
    expectStatus(araku, 200);
    w.araku.id = araku.data.id;
  });

  await rec.case(S, 'sockets: Aarav and Priya connect; no token and a bad token are refused', null, async () => {
    w.peers.aarav = await Peer.connect('Aarav', aarav.token);
    w.peers.priya = await Peer.connect('Priya', priya.token);
    w.peers.kiran = await Peer.connect('Kiran', w.actors.kiran.token);
    w.peers.ravi = await Peer.connect('Ravi', ravi.token);
    eq(await connectError(undefined), 'UNAUTHENTICATED', 'no token');
    eq(await connectError('garbage'), 'UNAUTHENTICATED', 'bad token');
  });

  await rec.case(S, 'create trip: 400 for a bad body', 'POST /v1/trips', async () => {
    const res = await post('/v1/trips', { as: aarav, body: { origin: 'Nizampet, Hyderabad', startDate: 'tomorrow' } });
    expectStatus(res, 400, 'VALIDATION_FAILED');
    ok(Array.isArray(res.body.details), 'zod issues in details');
  });

  await rec.case(S, 'create trip: 401 without a token', 'POST /v1/trips', async () => {
    expectStatus(await post('/v1/trips', { body: draft(w) }), 401, 'UNAUTHENTICATED');
  });

  await rec.case(S, 'create trip: unknown place is 400 with details.field', 'POST /v1/trips', async () => {
    const res = await post('/v1/trips', { as: aarav, body: { ...draft(w), origin: 'Qwzxv Plkjhgf Nowhere' } });
    expectStatus(res, 400, 'VALIDATION_FAILED');
    eq(res.body.details?.field, 'origin', 'details.field');
  });

  await rec.case(S, 'create trip Nizampet → Chennai as Aarav', 'POST /v1/trips', async () => {
    const res = await post('/v1/trips', { as: aarav, body: draft(w) });
    expectStatus(res, 201);
    ok(res.data.id && res.data.tripId, 'id and tripId');
    w.trip = { id: res.data.id, key: res.data.tripId };
  });

  await rec.case(S, 'GET /v1/trips lists it with role traveller', 'GET /v1/trips', async () => {
    const res = await get('/v1/trips', { as: aarav });
    expectStatus(res, 200);
    const row = res.data.find((t: any) => t.id === w.trip.id);
    eq(row?.role, 'traveller', 'role');
    eq(row?.startDate, w.dates.startDate, 'startDate');
  });

  await rec.case(S, 'GET /v1/trips/:id has points, deadline and kind', 'GET /v1/trips/:id', async () => {
    const res = await get(`/v1/trips/${w.trip.id}`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.kind, 'time_critical', 'kind');
    eq(res.data.criticalEvents[0]?.label, 'Visa interview', 'deadline label');
    eq([res.data.events.length, res.data.events[0]?.label, res.data.events[0]?.at.endsWith('+05:30'), res.data.events[0]?.placeText], [1, 'Visa interview', true, 'Chennai'], 'the deadline is the trip event');
    eq(res.data.currentJourneyVersion, 0, 'no journey yet');
    eq(res.data.clonedFrom, null, 'clonedFrom');
    ok(res.data.originPoint && res.data.destinationPoint, 'origin and destination points');
  });

  await rec.case(S, 'GET /v1/trips/:id: 404 for unknown id and slug', 'GET /v1/trips/:id', async () => {
    expectStatus(await get(`/v1/trips/${objectId()}`, { as: aarav }), 404, 'TRIP_NOT_FOUND');
    expectStatus(await get('/v1/trips/no-such-trip', { as: aarav }), 404, 'TRIP_NOT_FOUND');
  });

  await rec.case(S, 'journey before any is saved is 409 JOURNEY_NOT_READY', 'GET /v1/trips/:id/journey', async () => {
    expectStatus(await get(`/v1/trips/${w.trip.id}/journey`, { as: aarav }), 409, 'JOURNEY_NOT_READY');
  });

  await rec.case(S, 'the removed plans and select routes are 404', null, async () => {
    expectStatus(await get(`/v1/trips/${w.trip.id}/plans`, { as: aarav }), 404);
    expectStatus(await post(`/v1/trips/${w.trip.id}/plans/x/select`, { as: aarav, body: {} }), 404);
  });

  await rec.case(S, 'trip:join: owner ok; stranger, unknown trip and bad payload refused', null, async () => {
    eq(await w.peers.aarav!.join({ tripId: w.trip.id }), { ok: true }, 'Aarav');
    eq(await w.peers.priya!.join({ tripId: w.trip.id }), { ok: false, code: 'NOT_TRIP_MEMBER' }, 'Priya before invite');
    eq(await w.peers.ravi!.join({ tripId: w.trip.id }), { ok: false, code: 'NOT_TRIP_MEMBER' }, 'Ravi');
    eq(await w.peers.aarav!.join({ tripId: 'no-such-trip' }), { ok: false, code: 'TRIP_NOT_FOUND' }, 'unknown');
    eq(await w.peers.aarav!.join({}), { ok: false, code: 'VALIDATION_FAILED' }, 'bad payload');
  });

  await rec.case(S, 'agent message: 400 bad body, 403 stranger, 404 unknown trip', 'POST /v1/agent/messages', async () => {
    expectStatus(await post('/v1/agent/messages', { as: aarav, body: { tripId: w.trip.id, message: '' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/agent/messages', { as: aarav, body: { tripId: w.trip.id, message: 'x'.repeat(2001) } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/agent/messages', { as: priya, body: { tripId: w.trip.id, message: 'plan it' } }), 403, 'NOT_TRIP_MEMBER');
    expectStatus(await post('/v1/agent/messages', { as: aarav, body: { tripId: 'no-such-trip', message: 'plan it' } }), 404, 'TRIP_NOT_FOUND');
  });

  const mark = w.peers.aarav?.mark() ?? 0;
  w.plan.correlationId = `e2e-plan-${w.runId}`;
  await rec.case(S, 'agent message is queued (202) and a repeat returns the same execution', 'POST /v1/agent/messages', async () => {
    const body = { tripId: w.trip.id, message: 'Plan my trip for the visa interview' };
    const headers = { 'x-correlation-id': w.plan.correlationId };
    const first = await post('/v1/agent/messages', { as: aarav, body, headers });
    expectStatus(first, 202);
    eq(first.data.status, 'queued', 'status');
    eq(first.data.tripId, w.trip.key, 'tripId');
    w.plan.executionId = first.data.executionId;
    const again = await post('/v1/agent/messages', { as: aarav, body, headers });
    expectStatus(again, 202);
    eq(again.data.executionId, w.plan.executionId, 'same executionId');
  });

  await rec.case(S, "another user reusing the correlation id is 400", 'POST /v1/agent/messages', async () => {
    const res = await post('/v1/agent/messages', { as: ravi, body: { tripId: 'araku', message: 'plan it' }, headers: { 'x-correlation-id': w.plan.correlationId } });
    expectStatus(res, 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'progress events: running, the build_journey step, completed, then journey.updated and trip.plan.ready', null, async () => {
    const peer = w.peers.aarav!;
    const mine = (p: any) => p.executionId === w.plan.executionId;
    await peer.waitFor('agent.execution.updated', (p) => mine(p) && p.status === 'running' && !p.step, mark, 30000);
    const step = await peer.waitFor('agent.execution.updated', (p) => mine(p) && p.step === 'build_journey', mark, 60000);
    const done = await peer.waitFor('agent.execution.updated', (p) => mine(p) && p.status === 'completed', mark, 120000);
    const journey = await peer.waitFor('journey.updated', (p) => p.tripId === w.trip.key, mark, 10000);
    const ready = await peer.waitFor('trip.plan.ready', (p) => p.tripId === w.trip.key, mark, 10000);
    for (const p of [step, done]) eq([p.tripId, p.agent], [w.trip.key, 'trip_planner_agent'], 'event trip and agent');
    eq(journey, { tripId: w.trip.key, version: 1, reason: 'plan' }, 'journey.updated payload');
    eq(ready.version, 1, 'deprecated plan version');
    ok(Array.isArray(ready.warnings), 'warnings array');
  });

  await rec.case(S, 'GET execution: completed with both steps; 404 for others and unknown ids', 'GET /v1/agent/executions/:id', async () => {
    const res = await get(`/v1/agent/executions/${w.plan.executionId}`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.status, 'completed', 'status');
    eq(res.data.steps.map((s: any) => s.label), ['build_journey', 'build_journey'], 'steps');
    eq([res.data.mode, res.data.question], ['plan', null], 'mode and question');
    ok(res.data.finishedAt, 'finishedAt');
    eq(res.data.errorMessage, null, 'errorMessage');
    expectStatus(await get(`/v1/agent/executions/${w.plan.executionId}`, { as: ravi }), 404, 'NOT_FOUND');
    expectStatus(await get(`/v1/agent/executions/${objectId()}`, { as: aarav }), 404, 'NOT_FOUND');
    expectStatus(await get('/v1/agent/executions/nope', { as: aarav }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'the run stored three valid TripPlans (deprecated; read from the database)', null, async () => {
    const plans = TripPlans.parse(await storedPlans(w, w.trip.id));
    eq(plans.tripId, w.trip.key, 'tripId');
    eq(plans.plans.map((p) => p.tab).sort(), ['budget', 'comfort', 'recommended'], 'tabs');
    w.plan.plans = plans;
  });

  await rec.case(S, 'every train, flight and stay in the plans traces back to a tool result', null, async () => {
    ok(w.plan.plans, 'plans loaded');
    const { calls } = await toolResults(w, w.plan.correlationId);
    ok(calls.includes('search_transport') && calls.filter((c) => c === 'estimate_commute').length >= 2, `tool calls were ${calls.join(', ')}`);
    const unmatched = await traceLegs(w, w.plan.correlationId, w.plan.plans);
    eq(unmatched, [], 'legs without a matching tool result');
  });

  for (const mode of ['train', 'flight', 'bus'] as const) {
    await rec.case(S, `picker: options/${mode}`, 'GET /v1/trips/:id/options/:mode', async () => {
      const res = await get(`/v1/trips/${w.trip.id}/options/${mode}`, { as: aarav });
      expectStatus(res, 200);
      ok(Array.isArray(res.data.cards) && Array.isArray(res.data.filters), 'cards and filters');
      for (const card of res.data.cards) ok(card.mode === mode && card.retrievedAt && ['quote', 'estimate'].includes(card.valueState), `card ${card.id} is sourced`);
      if (mode === 'bus') eq(res.data.cards.length, 0, 'no invented bus cards');
      else ok(res.data.cards.length > 0, `${mode} cards came back`);
      if (mode === 'bus') return;
      const token = toolToken({ sub: aarav.id, tripId: w.trip.key, requestId: `e2e-picker-${mode}-${w.runId}` });
      const tool = await post('/internal/tools/search_transport', { token, body: { tripId: w.trip.key, from: 'Nizampet, Hyderabad', to: 'Chennai', date: w.dates.startDate, mode } });
      expectStatus(tool, 200);
      for (const card of res.data.cards) ok(tool.data.cards.some((c: Card) => c.name === card.name && c.amount === card.amount), `picker card ${card.name} matches the same hop from search_transport`);
    });
  }

  await rec.case(S, 'picker: unknown mode is 400', 'GET /v1/trips/:id/options/:mode', async () => {
    expectStatus(await get(`/v1/trips/${w.trip.id}/options/boat`, { as: aarav }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'the recommended plan is marked selected for the deprecated approval flow (in the database)', null, async () => {
    const recommended = w.plan.plans.plans.find((p: any) => p.tab === 'recommended');
    await selectStoredPlan(w, w.trip.id, recommended.id);
    w.plan.planId = recommended.id;
    w.plan.perPersonTotal = recommended.total;
  });

  await rec.case(S, 'the planner saved journey v1: the interview is a locked event at its time, totals are recomputed, and every train, flight and hotel traces to a tool result', 'GET /v1/trips/:id/journey', async () => {
    const trip = await get(`/v1/trips/${w.trip.id}`, { as: aarav });
    eq(trip.data.currentJourneyVersion, 1, 'currentJourneyVersion');
    const res = await get(`/v1/trips/${w.trip.id}/journey`, { as: aarav });
    expectStatus(res, 200);
    const journey = Journey.parse(res.data);
    eq(validateJourney(journey, { events: trip.data.events }).errors, [], 'journey check');
    const event = journey.stages.find((s) => s.kind === 'event');
    eq([event?.locked, event?.event?.at], [true, trip.data.events[0].at], 'locked event at the interview time');
    eq(journey.totals, computeTotals(journey.stages, journey.travellers), 'totals');
    eq(await traceStages(w, w.plan.correlationId, journey.stages), [], 'stages without a matching tool result');
    ok(journey.stages.some((s) => s.kind === 'transport'), 'has a transport stage');
  });

  await rec.case(S, 'seeded "chennai" trip is planned too (for later cases)', 'POST /v1/agent/messages', async () => {
    const res = await post('/v1/agent/messages', { as: aarav, body: { tripId: 'chennai', message: 'Plan it' }, headers: { 'x-correlation-id': `e2e-chennai-${w.runId}` } });
    expectStatus(res, 202);
    const done = await waitForExecution(aarav, res.data.executionId);
    eq(done.status, 'completed', `status (${done.errorMessage ?? ''})`);
    eq(await traceLegs(w, `e2e-chennai-${w.runId}`, await storedPlans(w, 'chennai')), [], 'untraceable legs');
  });
}
