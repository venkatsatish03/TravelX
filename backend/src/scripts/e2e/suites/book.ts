import mongoose from 'mongoose';
import { expectStatus, get, post, secrets } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { settle } from '../sockets.js';
import { objectId, type World } from '../world.js';
import { nowMs } from '../../../shared/clock.js';

const S = 'Flow 2 · Book' as const;

export async function bookFlow(w: World): Promise<void> {
  const { aarav, ravi } = w.actors;
  const key = (k: string) => ({ 'idempotency-key': `${k}-${w.runId}` });
  const travellers = () => Number(w.plan.plans?.travellers ?? 1);

  await rec.case(S, 'approval: 400 bad body, 404 unknown trip, 409 no plans, 400 unknown plan / unbookable leg', 'POST /v1/approvals', async () => {
    expectStatus(await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/approvals', { as: aarav, body: { tripId: 'no-such-trip', planId: w.plan.planId } }), 404, 'TRIP_NOT_FOUND');
    expectStatus(await post('/v1/approvals', { as: aarav, body: { tripId: 'araku', planId: 'x' } }), 409, 'PLANS_NOT_READY');
    expectStatus(await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id, planId: 'no-plan' } }), 400, 'INVALID_SELECTION');
    const road = await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id, planId: w.plan.planId, legIds: ['first-mile'] } });
    expectStatus(road, 400, 'INVALID_SELECTION');
    ok(Array.isArray(road.body.details?.problems), 'details.problems');
    expectStatus(await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id, planId: w.plan.planId }, headers: { 'idempotency-key': 'short' } }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'approval created (201), repeat with the same key is 200 and the same id', 'POST /v1/approvals', async () => {
    const body = { tripId: w.trip.id, planId: w.plan.planId };
    const first = await post('/v1/approvals', { as: aarav, body, headers: key('appr') });
    expectStatus(first, 201);
    const a = first.data;
    eq(a.status, 'pending', 'status');
    eq(a.tripId, w.trip.key, 'tripId');
    ok(a.items.length >= 1 && a.items.every((i: any) => ['train', 'flight', 'stay'].includes(i.kind)), 'only bookable legs');
    eq(a.total, a.items.reduce((s: number, i: any) => s + i.amount, 0), 'total = sum of items');
    const plan = w.plan.plans.plans.find((p: any) => p.id === w.plan.planId);
    for (const item of a.items) eq(item.amount, (plan.legs.find((l: any) => l.id === item.legId)?.amount ?? -1) * travellers(), `${item.legId} amount = leg × travellers`);
    const ttl = Date.parse(a.expiresAt) - nowMs();
    ok(ttl > 13 * 60000 && ttl <= 15 * 60000, `expires in ~15 min (got ${Math.round(ttl / 1000)} s)`);
    const again = await post('/v1/approvals', { as: aarav, body, headers: key('appr') });
    expectStatus(again, 200);
    eq(again.data.id, a.id, 'same id');
    w.book.approvalId = a.id;
    w.book.legId = a.items[0].legId;
    w.book.itemAmount = a.items[0].amount;
  });

  await rec.case(S, 'GET approval as owner; 404 for others and unknown ids', 'GET /v1/approvals/:id', async () => {
    const res = await get(`/v1/approvals/${w.book.approvalId}`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.id, w.book.approvalId, 'id');
    expectStatus(await get(`/v1/approvals/${w.book.approvalId}`, { as: ravi }), 404, 'NOT_FOUND');
    expectStatus(await get(`/v1/approvals/${objectId()}`, { as: aarav }), 404, 'NOT_FOUND');
    expectStatus(await get('/v1/approvals/nope', { as: aarav }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'booking before confirm is 409 APPROVAL_NOT_CONFIRMED', 'POST /v1/bookings', async () => {
    const res = await post('/v1/bookings', { as: aarav, body: { approvalId: w.book.approvalId, legId: w.book.legId }, headers: key('early') });
    expectStatus(res, 409, 'APPROVAL_NOT_CONFIRMED');
  });

  await rec.case(S, 'confirm: 404 for another user, then confirmed with approval.confirmed', 'POST /v1/approvals/:id/confirm', async () => {
    expectStatus(await post(`/v1/approvals/${w.book.approvalId}/confirm`, { as: ravi }), 404, 'NOT_FOUND');
    expectStatus(await post(`/v1/approvals/${objectId()}/confirm`, { as: aarav }), 404, 'NOT_FOUND');
    const mark = w.peers.aarav!.mark();
    const res = await post(`/v1/approvals/${w.book.approvalId}/confirm`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.status, 'confirmed', 'status');
    ok(res.data.confirmedAt, 'confirmedAt');
    const event = await w.peers.aarav!.waitFor('approval.confirmed', (p) => p.approvalId === w.book.approvalId, mark);
    eq(event, { approvalId: w.book.approvalId, tripId: w.trip.key, planId: w.plan.planId, total: res.data.total }, 'approval.confirmed payload');
    const again = await post(`/v1/approvals/${w.book.approvalId}/confirm`, { as: aarav });
    expectStatus(again, 200);
    eq(again.data.status, 'confirmed', 'repeat confirm is a no-op');
  });

  await rec.case(S, 'an expired approval cannot be confirmed (409 APPROVAL_EXPIRED)', 'POST /v1/approvals/:id/confirm', async () => {
    const created = await post('/v1/approvals', { as: aarav, body: { tripId: w.trip.id, planId: w.plan.planId } });
    expectStatus(created, 201);
    await w.db.collection('approvals').updateOne({ _id: new mongoose.Types.ObjectId(created.data.id) }, { $set: { expiresAt: new Date(nowMs() - 1000) } });
    const res = await post(`/v1/approvals/${created.data.id}/confirm`, { as: aarav });
    expectStatus(res, 409, 'APPROVAL_EXPIRED');
    eq(res.body.details?.status, 'expired', 'details.status');
  });

  await rec.case(S, 'booking: key required, key format, unknown approval, leg not in approval', 'POST /v1/bookings', async () => {
    const body = { approvalId: w.book.approvalId, legId: w.book.legId };
    expectStatus(await post('/v1/bookings', { as: aarav, body }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    expectStatus(await post('/v1/bookings', { as: aarav, body, headers: { 'idempotency-key': 'bad key!' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/bookings', { as: aarav, body: { approvalId: objectId(), legId: 'main' }, headers: key('nf') }), 404, 'NOT_FOUND');
    expectStatus(await post('/v1/bookings', { as: aarav, body: { approvalId: w.book.approvalId, legId: 'first-mile' }, headers: key('leg') }), 400, 'INVALID_SELECTION');
    expectStatus(await post('/v1/bookings', { as: aarav, body: {}, headers: key('body') }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'booking with key: 201 handoff, no reference, booking.updated to the traveller', 'POST /v1/bookings', async () => {
    const mark = w.peers.aarav!.mark();
    const res = await post('/v1/bookings', { as: aarav, body: { approvalId: w.book.approvalId, legId: w.book.legId }, headers: key('book') });
    expectStatus(res, 201);
    eq(res.data.status, 'handoff', 'status');
    eq(res.data.reference, null, 'reference');
    eq(res.data.amount, w.book.itemAmount, 'amount');
    ok(res.data.handoffUrl === null || /^https:\/\//.test(res.data.handoffUrl), 'handoffUrl is https or null');
    w.book.bookingId = res.data.id;
    const event = await w.peers.aarav!.waitFor('booking.updated', (p) => p.bookingId === w.book.bookingId, mark, 5000);
    eq(event, { bookingId: w.book.bookingId, tripId: w.trip.key, stageId: null, legId: w.book.legId, status: 'handoff', reference: null }, 'booking.updated payload');
  });

  await rec.case(S, 'booking retry: same key → 200 same id; same key other leg → 422; new key same leg → same id', 'POST /v1/bookings', async () => {
    const body = { approvalId: w.book.approvalId, legId: w.book.legId };
    const mark = w.peers.aarav!.mark();
    const again = await post('/v1/bookings', { as: aarav, body, headers: key('book') });
    expectStatus(again, 200);
    eq(again.data.id, w.book.bookingId, 'same id');
    expectStatus(await post('/v1/bookings', { as: aarav, body: { ...body, legId: 'other-leg' }, headers: key('book') }), 422, 'IDEMPOTENCY_KEY_REUSED');
    const other = await post('/v1/bookings', { as: aarav, body, headers: key('book2') });
    expectStatus(other, 200);
    eq(other.data.id, w.book.bookingId, 'one booking per leg');
    await settle();
    eq(w.peers.aarav!.since(mark, 'booking.updated').length, 0, 'retries send no new booking.updated');
  });

  await rec.case(S, 'reference: 400 bad format, 404 unknown or not owner', 'POST /v1/bookings/:id/reference', async () => {
    expectStatus(await post(`/v1/bookings/${w.book.bookingId}/reference`, { as: aarav, body: { reference: 'ab' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`/v1/bookings/${w.book.bookingId}/reference`, { as: aarav, body: { reference: '<script>' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`/v1/bookings/${objectId()}/reference`, { as: aarav, body: { reference: 'ABC123' } }), 404, 'NOT_FOUND');
    expectStatus(await post(`/v1/bookings/${w.book.bookingId}/reference`, { as: ravi, body: { reference: 'ABC123' } }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'reference sets confirmed and sends booking.updated with the reference', 'POST /v1/bookings/:id/reference', async () => {
    w.book.pnr = `45${String(Date.now()).slice(-8)}`;
    secrets.pnrs.add(w.book.pnr);
    const mark = w.peers.aarav!.mark();
    const res = await post(`/v1/bookings/${w.book.bookingId}/reference`, { as: aarav, body: { reference: w.book.pnr } });
    expectStatus(res, 200);
    eq([res.data.status, res.data.reference], ['confirmed', w.book.pnr], 'status and reference');
    const event = await w.peers.aarav!.waitFor('booking.updated', (p) => p.status === 'confirmed', mark);
    eq(event.reference, w.book.pnr, 'event reference');
    const again = await post(`/v1/bookings/${w.book.bookingId}/reference`, { as: aarav, body: { reference: w.book.pnr } });
    expectStatus(again, 200);
    eq(again.data.status, 'confirmed', 'repeat is a no-op');
  });

  await rec.case(S, 'GET bookings as the traveller has the reference and link', 'GET /v1/trips/:id/bookings', async () => {
    const res = await get(`/v1/trips/${w.trip.id}/bookings`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.length, 1, 'one booking');
    eq(res.data[0].reference, w.book.pnr, 'reference');
    ok('handoffUrl' in res.data[0], 'handoffUrl present');
  });
}
