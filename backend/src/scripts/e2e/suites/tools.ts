import { expectStatus, post, type Res } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { settle } from '../sockets.js';
import { toolToken, type World } from '../world.js';
import { communityLeaks } from './community.js';

const S = 'Agent tools' as const;

type Check = (res: Res) => void;

export async function toolsSuite(w: World): Promise<void> {
  const { aarav, priya, kiran } = w.actors;
  const valid = toolToken({ sub: aarav.id, tripId: w.trip.key, requestId: w.plan.correlationId });
  const wrongTrip = toolToken({ sub: aarav.id, tripId: 'araku', requestId: w.plan.correlationId });
  const forged = toolToken({ sub: aarav.id, tripId: w.trip.key, requestId: w.plan.correlationId }, 'not-the-real-tool-secret-000');
  const call = (name: string, body: unknown, token?: string) => post(`/internal/tools/${name}`, { body, ...(token ? { token } : {}) });
  const tripId = w.trip.key;

  const tools: [string, Record<string, unknown>, Check][] = [
    ['search_transport', { tripId, from: 'Nizampet, Hyderabad', to: 'Chennai', date: w.dates.startDate, mode: 'train', travelClass: '3A' }, (res) => {
      ok(res.data.cards.length > 0, 'train cards');
      if (res.data.filters.includes('3A')) eq(res.data.filters[0], '3A', 'requested class first');
      for (const c of res.data.cards) ok(c.departAt.endsWith('+05:30') && Date.parse(c.arriveAt) > Date.parse(c.departAt), `card ${c.id} has ISO times`);
    }],
    ['search_stays', { tripId, near: 'Chennai', checkIn: w.dates.startDate, checkOut: w.dates.endDate }, (res) => {
      ok(Array.isArray(res.data.stays), 'stays array');
      for (const s of res.data.stays) ok(Number.isInteger(s.amount) && s.totalAmount === s.amount * s.nights && ['quote', 'estimate'].includes(s.valueState), `stay ${s.name} is sourced`);
    }],
    ['estimate_commute', { tripId, from: 'Nizampet, Hyderabad', to: { name: 'Secunderabad Jn', lat: 17.4337, lng: 78.5016 }, mode: 'cab' }, (res) => {
      eq(res.data.valueState, 'estimate', 'always an estimate');
      ok(res.data.km > 3 && res.data.km < 40 && res.data.minutes > 5, `a city cab ride: ${res.data.km} km, ${res.data.minutes} min`);
      ok(Number.isInteger(res.data.amount) && res.data.amount % 10 === 0, `cab fare ₹${res.data.amount}`);
      eq(res.data.toPoint, { name: 'Secunderabad Jn', lat: 17.4337, lng: 78.5016 }, 'toPoint echoes the map point');
    }],
    ['get_booking_status', { tripId }, (res) => {
      eq(res.data.bookings.find((b: any) => b.id === w.book.bookingId)?.reference, w.book.pnr, 'booking_agent sees the reference');
    }],
    ['get_trip', { tripId }, (res) => {
      eq([res.data.trip.id, res.data.trip.selectedPlanId], [w.trip.id, w.plan.planId], 'trip and selected plan');
      eq(res.data.circle, [{ name: 'Priya', role: 'family' }, { name: 'Kiran', role: 'friend' }], 'circle summary');
      for (const phone of [aarav.phone, priya.phone, kiran.phone]) ok(!res.raw.includes(phone), 'no phones');
    }],
    ['get_bookings', { tripId }, (res) => {
      ok(res.data.bookings.length >= 1, 'bookings');
      ok(res.data.bookings.every((b: any) => !('reference' in b) && !('handoffUrl' in b)), 'no references or links');
      ok(!res.raw.includes(w.book.pnr), 'no PNR');
    }],
    ['get_last_locations', { tripId }, (res) => {
      const entry = res.data.locations[0];
      eq([entry.userId, entry.shared], [aarav.id, true], 'family view with family_sharing granted');
      ok(typeof entry.point.lat === 'number' && !('battery' in entry.point), 'point without extra telemetry');
    }],
    ['get_community_trip', { tripId, communityTripId: '' }, (res) => {
      eq([res.data.communityTrip.id, res.data.communityTrip.isAuthor, 'heldForReview' in res.data.communityTrip], [w.community.cid2, false, false], 'public view');
      eq(communityLeaks(res), [], 'leaks');
    }],
  ];

  for (const [name, input, check] of tools) {
    const body = name === 'get_community_trip' ? { ...input, communityTripId: w.community.cid2 } : input;
    await rec.case(S, `${name}: valid token`, 'POST /internal/tools/:name', async () => {
      const res = await call(name, body, valid);
      expectStatus(res, 200);
      check(res);
    });
    await rec.case(S, `${name}: wrong-trip token is 403, bad tokens are 401`, 'POST /internal/tools/:name', async () => {
      expectStatus(await call(name, body, wrongTrip), 403, 'TOOL_SCOPE_DENIED');
      expectStatus(await call(name, body, 'garbage'), 401, 'UNAUTHENTICATED');
      expectStatus(await call(name, body, forged), 401, 'UNAUTHENTICATED');
      expectStatus(await call(name, body, aarav.token), 401, 'UNAUTHENTICATED');
      expectStatus(await call(name, body), 401, 'UNAUTHENTICATED');
    });
  }

  await rec.case(S, 'unknown tool 404, bad input 400, slug and id of the same trip both match', 'POST /internal/tools/:name', async () => {
    expectStatus(await call('book_everything', { tripId }, valid), 404, 'TOOL_NOT_FOUND');
    expectStatus(await call('search_transport', { tripId, from: 'Hyderabad', to: 'Chennai', date: w.dates.startDate, mode: 'boat' }, valid), 400, 'VALIDATION_FAILED');
    expectStatus(await call('search_transport', { tripId, mode: 'train' }, valid), 400, 'VALIDATION_FAILED');
    expectStatus(await call('search_stays', { tripId, near: 'Chennai', checkIn: w.dates.endDate, checkOut: w.dates.startDate }, valid), 400, 'VALIDATION_FAILED');
    expectStatus(await call('estimate_commute', { tripId, from: 'Hyderabad', to: 'Chennai', mode: 'rickshaw' }, valid), 400, 'VALIDATION_FAILED');
    const slugToken = toolToken({ sub: aarav.id, tripId: 'chennai', requestId: 'e2e-x' });
    expectStatus(await call('get_trip', { tripId: w.chennai.id }, slugToken), 200);
  });

  await rec.case(S, 'get_community_trip: a held trip is 404', 'POST /internal/tools/:name', async () => {
    expectStatus(await call('get_community_trip', { tripId, communityTripId: w.community.cid }, valid), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'tool calls are audited without phones or tokens', null, async () => {
    const rows = await w.db.collection('toolInvocations').find({ agentRequestId: w.plan.correlationId }).toArray();
    ok(rows.length >= 10, `audited calls: ${rows.length}`);
    ok(rows.some((r) => r['result'] === 'blocked'), 'blocked calls are recorded');
    const text = JSON.stringify(rows);
    ok(!text.includes(valid) && !text.includes(aarav.phone), 'no tokens or phones in the audit');
  });

  await rec.case(S, 'agent-events: progress step recorded and broadcast to the trip room', 'POST /internal/agent-events', async () => {
    const marks = { aarav: w.peers.aarav!.mark(), priya: w.peers.priya!.mark(), ravi: w.peers.ravi!.mark() };
    const res = await post('/internal/agent-events', { token: valid, body: { requestId: w.plan.correlationId, step: 'e2e_probe', status: 'finished', message: 'probe', agent: 'booking_agent', durationMs: 5 } });
    expectStatus(res, 200);
    eq(res.data, { ok: true }, 'ack');
    for (const who of ['aarav', 'priya'] as const) {
      const event = await w.peers[who]!.waitFor('agent.execution.updated', (p) => p.step === 'e2e_probe', marks[who]);
      eq([event.executionId, event.status, event.agent, event.message], [w.plan.executionId, 'completed', 'booking_agent', 'probe'], `${who} payload`);
    }
    await settle();
    eq(w.peers.ravi!.since(marks.ravi, 'agent.execution.updated').length, 0, 'stranger got nothing');
  });

  await rec.case(S, 'agent-events: 403 other request, 404 unknown request, 401 bad token, 400 bad body', 'POST /internal/agent-events', async () => {
    const event = { requestId: w.plan.correlationId, step: 'x', status: 'started' };
    expectStatus(await post('/internal/agent-events', { token: valid, body: { ...event, requestId: 'someone-else' } }), 403, 'TOOL_SCOPE_DENIED');
    const orphan = toolToken({ sub: aarav.id, tripId, requestId: `orphan-${w.runId}` });
    expectStatus(await post('/internal/agent-events', { token: orphan, body: { ...event, requestId: `orphan-${w.runId}` } }), 404, 'NOT_FOUND');
    expectStatus(await post('/internal/agent-events', { token: 'garbage', body: event }), 401, 'UNAUTHENTICATED');
    expectStatus(await post('/internal/agent-events', { token: valid, body: { ...event, status: 'exploded' } }), 400, 'VALIDATION_FAILED');
  });
}
