import type { ActorKey } from '../env.js';
import { expectStatus, get, post, put, secrets } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { settle } from '../sockets.js';
import { minutesAgo, storedPlans, type World } from '../world.js';
import { signRelay } from './checkins.js';

const S = 'Sockets' as const;
const ALL: ActorKey[] = ['aarav', 'priya', 'kiran', 'ravi'];

export async function socketsSuite(w: World): Promise<void> {
  const { aarav, priya } = w.actors;
  const T = `/v1/trips/${w.trip.id}`;
  const id = (s: string) => `${w.runId}-s-${s}`;
  const marks = () => Object.fromEntries(ALL.map((k) => [k, w.peers[k]!.mark()])) as Record<ActorKey, number>;

  async function expectOnly(event: string, pred: (p: any) => boolean, m: Record<ActorKey, number>, receivers: ActorKey[], timeoutMs = 10000): Promise<Record<string, any>> {
    const got: Record<string, any> = {};
    for (const k of receivers) got[k] = await w.peers[k]!.waitFor(event, pred, m[k], timeoutMs);
    await settle();
    for (const k of ALL.filter((x) => !receivers.includes(x))) eq(w.peers[k]!.since(m[k], event, pred).length, 0, `${k} must not receive ${event}`);
    return got;
  }

  await rec.case(S, 'trip:join: owner, family and friend joined; stranger refused', null, async () => {
    for (const k of ['aarav', 'priya', 'kiran'] as const) eq(await w.peers[k]!.join({ tripId: w.trip.key }), { ok: true }, k);
    eq(await w.peers.ravi!.join({ tripId: w.trip.key }), { ok: false, code: 'NOT_TRIP_MEMBER' }, 'ravi');
  });

  let version = 0;
  await rec.case(S, 'agent.execution.updated and trip.plan.ready reach the whole room only', null, async () => {
    const m = marks();
    const res = await post('/v1/agent/messages', { as: aarav, body: { tripId: w.trip.id, message: 'Replan please' }, headers: { 'x-correlation-id': `e2e-replan-${w.runId}` } });
    expectStatus(res, 202);
    const mine = (p: any) => p.executionId === res.data.executionId;
    const done = await expectOnly('agent.execution.updated', (p) => mine(p) && p.status === 'completed', m, ['aarav', 'priya', 'kiran'], 90000);
    eq(Object.keys(done['priya']).sort(), ['agent', 'executionId', 'status', 'tripId'], 'completed payload keys');
    const steps = w.peers.priya!.since(m.priya, 'agent.execution.updated', (p) => mine(p) && p.step);
    ok(steps.length >= 2, 'family sees AI progress steps');
    const ready = await expectOnly('trip.plan.ready', (p) => p.tripId === w.trip.key, m, ['aarav', 'priya', 'kiran']);
    version = ready['aarav'].version;
    eq([ready['priya'].version, Array.isArray(ready['priya'].warnings)], [2, true], 'trip.plan.ready payload');
  });

  let approvalId = '';
  let total = 0;
  await rec.case(S, 'approval.confirmed reaches the whole room only', null, async () => {
    ok(version === 2, 'plans v2 ready');
    const planId = (await storedPlans(w, w.trip.id)).plans.find((p: any) => p.tab === 'comfort').id;
    const created = await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id, planId } });
    expectStatus(created, 201);
    approvalId = created.data.id;
    total = created.data.total;
    const m = marks();
    expectStatus(await post(`/v1/approvals/${approvalId}/confirm`, { as: aarav }), 200);
    const got = await expectOnly('approval.confirmed', (p) => p.approvalId === approvalId, m, ['aarav', 'priya', 'kiran']);
    eq(got['kiran'], { approvalId, tripId: w.trip.key, planId, total }, 'payload');
  });

  let bookingId = '';
  let legId = '';
  await rec.case(S, 'booking.updated (handoff): travellers get reference null, circle members get no reference field', null, async () => {
    const approval = await post(`/v1/approvals/${approvalId}/confirm`, { as: aarav });
    legId = approval.data.items[0].legId;
    const m = marks();
    const res = await post('/v1/bookings', { as: aarav, body: { approvalId, legId }, headers: { 'idempotency-key': id('book') } });
    expectStatus(res, 201);
    bookingId = res.data.id;
    const got = await expectOnly('booking.updated', (p) => p.bookingId === bookingId, m, ['aarav', 'priya', 'kiran'], 5000);
    eq(got['aarav'], { bookingId, tripId: w.trip.key, stageId: null, legId, status: 'handoff', reference: null }, 'traveller payload');
    eq(got['priya'], { bookingId, tripId: w.trip.key, stageId: null, legId, status: 'handoff' }, 'family payload');
    eq(got['kiran'], got['priya'], 'friend payload');
  });

  await rec.case(S, 'booking.updated (confirmed): reference only to travellers', null, async () => {
    const pnr = `46${String(Date.now()).slice(-8)}`;
    secrets.pnrs.add(pnr);
    const m = marks();
    expectStatus(await post(`/v1/bookings/${bookingId}/reference`, { as: aarav, body: { reference: pnr } }), 200);
    const got = await expectOnly('booking.updated', (p) => p.bookingId === bookingId && p.status === 'confirmed', m, ['aarav', 'priya', 'kiran']);
    eq(got['aarav'].reference, pnr, 'traveller gets the reference');
    eq(got['priya'], { bookingId, tripId: w.trip.key, stageId: null, legId, status: 'confirmed' }, 'family gets no reference');
    ok(!JSON.stringify(w.peers.priya!.log).includes(pnr) && !JSON.stringify(w.peers.kiran!.log).includes(pnr), 'no PNR anywhere in circle sockets');
  });

  await rec.case(S, 'location.updated: owner + allowed family with consent; not the friend without canSeeLocation; not after revoke', null, async () => {
    let m = marks();
    expectStatus(await post(`${T}/locations/batch`, { as: aarav, body: { points: [{ clientPointId: id('p1'), lat: 13.05, lng: 80.25, accuracyM: 5, capturedAt: minutesAgo(0) }] } }), 200);
    const got = await expectOnly('location.updated', (p) => p.lat === 13.05, m, ['aarav', 'priya']);
    eq(Object.keys(got['priya']).sort(), ['capturedAt', 'lat', 'lng', 'tripId', 'userId'], 'payload keys');
    expectStatus(await put('/v1/consents/family_sharing', { as: aarav, body: { granted: false } }), 200);
    m = marks();
    expectStatus(await post(`${T}/locations/batch`, { as: aarav, body: { points: [{ clientPointId: id('p2'), lat: 13.06, lng: 80.26, accuracyM: 5, capturedAt: minutesAgo(0) }] } }), 200);
    await expectOnly('location.updated', (p) => p.lat === 13.06, m, ['aarav']);
    expectStatus(await put('/v1/consents/family_sharing', { as: aarav, body: { granted: true } }), 200);
  });

  let checkinId = '';
  await rec.case(S, 'checkin.created reaches the whole room, never with coordinates', null, async () => {
    const m = marks();
    const res = await post(`${T}/checkins`, { as: aarav, body: { clientId: id('c'), kind: 'delayed', lat: 13.1, lng: 80.3, capturedAt: minutesAgo(0) } });
    expectStatus(res, 201);
    checkinId = res.data.id;
    const got = await expectOnly('checkin.created', (p) => p.id === checkinId, m, ['aarav', 'priya', 'kiran']);
    for (const k of ['aarav', 'priya', 'kiran']) eq([got[k].lat, got[k].lng, got[k].seenBy], [null, null, []], `${k} payload`);
  });

  await rec.case(S, 'checkin.seen goes to travellers only', null, async () => {
    const m = marks();
    expectStatus(await post(`${T}/checkins/${checkinId}/seen`, { as: w.actors.kiran }), 200);
    const got = await expectOnly('checkin.seen', (p) => p.checkinId === checkinId, m, ['aarav']);
    eq([got['aarav'].userId, got['aarav'].name], [w.actors.kiran.id, 'Kiran'], 'payload');
  });

  await rec.case(S, 'message.created reaches the whole room for direct and relayed messages', null, async () => {
    let m = marks();
    expectStatus(await post(`${T}/messages/batch`, { as: priya, body: { messages: [{ clientMessageId: id('m'), body: 'Call when you land', sentAt: minutesAgo(0) }] } }), 200);
    const got = await expectOnly('message.created', (p) => p.clientMessageId === id('m'), m, ['aarav', 'priya', 'kiran']);
    eq(Object.keys(got['aarav']).sort(), ['body', 'clientMessageId', 'cursor', 'expiresAt', 'id', 'receivedAt', 'relayedBy', 'senderId', 'sentAt', 'tripId', 'via'], 'payload keys');
    m = marks();
    const base = { tripId: w.trip.key, senderId: aarav.id, clientMessageId: id('r'), body: 'Relayed hello', sentAt: minutesAgo(1) };
    expectStatus(await post('/v1/relay/messages', { as: w.actors.kiran, body: { messages: [{ ...base, signature: signRelay(w, base) }] } }), 200);
    const relayed = await expectOnly('message.created', (p) => p.clientMessageId === id('r'), m, ['aarav', 'priya', 'kiran']);
    eq([relayed['priya'].via, relayed['priya'].relayedBy], ['relay', w.actors.kiran.id], 'relay payload');
  });

  await rec.case(S, 'no event about this trip reached the stranger during the whole run', null, async () => {
    const events = w.peers.ravi!.log.filter((s) => [w.trip.key, w.trip.id].includes(s.payload?.tripId)).map((s) => s.event);
    eq(events, [], 'events seen by Ravi');
  });
}

