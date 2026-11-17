import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bookablePlans } from '../../testing/booking-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const emits = vi.hoisted(() => ({ emitToTrip: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: emits.emitToTrip, emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { Approval, User } = await import('../../shared/models.js');
const { createTrip, savePlanVersion, selectPlan } = await import('../trips/trips.service.js');

let app: FastifyInstance;
let owner: string;
let stranger: string;
let tripId: string;
const planId = () => `${tripId}-recommended`;
const auth = (userId: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${signUserToken(userId)}`, ...extra });
const post = (url: string, userId: string, payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url, headers: auth(userId, headers), payload: payload as object });

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  emits.emitToTrip.mockClear();
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  const [a, b] = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  owner = String(a?._id);
  stranger = String(b?._id);
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  ({ id: tripId } = await createTrip({ origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: day, endDate: null, deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: null, purpose: 'leisure' }, owner));
});

describe('POST /v1/approvals', () => {
  it('is PLANS_NOT_READY before the agent saved plans', async () => {
    expect((await post('/v1/approvals', owner, { tripId, planId: 'x' })).json()).toMatchObject({ code: 'PLANS_NOT_READY' });
  });

  it('builds items from the bookable legs, for the whole party, and fixes the total', async () => {
    await savePlanVersion(tripId, bookablePlans(tripId), owner);
    const res = await post('/v1/approvals', owner, { tripId, planId: planId() });
    expect(res.statusCode).toBe(201);
    const approval = res.json().data;
    expect(approval).toMatchObject({
      tripId,
      planId: planId(),
      version: 1,
      status: 'pending',
      items: [
        { legId: 'main', kind: 'train', title: '12760 Charminar Exp', amount: 3350, provider: 'irctc' },
        { legId: 'stay', kind: 'stay', title: 'Sample Hotel', amount: 6000, provider: 'hotel' },
      ],
      total: 9350,
      confirmedAt: null,
    });
    const ttl = Date.parse(approval.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(14 * 60000);
    expect(ttl).toBeLessThanOrEqual(15 * 60000);
  });

  it('uses the selected option for the selected plan, and only the legs asked for', async () => {
    await savePlanVersion(tripId, bookablePlans(tripId), owner);
    await selectPlan(tripId, planId(), { stay: 1 });
    const res = await post('/v1/approvals', owner, { tripId, planId: planId(), legIds: ['stay'] });
    expect(res.json().data).toMatchObject({ items: [{ legId: 'stay', amount: 9000 }], total: 9000 });
  });

  it('rejects road legs, unknown legs and unknown plans with INVALID_SELECTION', async () => {
    await savePlanVersion(tripId, bookablePlans(tripId), owner);
    for (const body of [{ planId: planId(), legIds: ['first-mile'] }, { planId: planId(), legIds: ['nope'] }, { planId: 'nope' }]) {
      const res = await post('/v1/approvals', owner, { tripId, ...body });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'INVALID_SELECTION' });
    }
  });

  it('a non-member gets 403, and a repeated Idempotency-Key returns the same approval', async () => {
    await savePlanVersion(tripId, bookablePlans(tripId), owner);
    expect((await post('/v1/approvals', stranger, { tripId, planId: planId() })).statusCode).toBe(403);
    const first = await post('/v1/approvals', owner, { tripId, planId: planId() }, { 'idempotency-key': 'approve-0001' });
    const again = await post('/v1/approvals', owner, { tripId, planId: planId() }, { 'idempotency-key': 'approve-0001' });
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(await Approval.countDocuments()).toBe(1);
  });
});

describe('confirm and read', () => {
  async function pending(): Promise<string> {
    await savePlanVersion(tripId, bookablePlans(tripId), owner);
    return (await post('/v1/approvals', owner, { tripId, planId: planId() })).json().data.id;
  }

  it('the owner confirms once, emits approval.confirmed once, and a repeat is safe', async () => {
    const id = await pending();
    const first = await post(`/v1/approvals/${id}/confirm`, owner, {});
    expect(first.json().data).toMatchObject({ id, status: 'confirmed' });
    expect(first.json().data.confirmedAt).toBeTruthy();
    const again = await post(`/v1/approvals/${id}/confirm`, owner, {});
    expect(again.json().data.status).toBe('confirmed');
    expect(emits.emitToTrip.mock.calls.filter(([, e]) => e === 'approval.confirmed')).toEqual([[tripId, 'approval.confirmed', { approvalId: id, tripId, planId: planId(), total: 9350 }]]);
  });

  it('only the owner can confirm or read it', async () => {
    const id = await pending();
    expect((await post(`/v1/approvals/${id}/confirm`, stranger, {})).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/v1/approvals/${id}`, headers: auth(stranger) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/v1/approvals/${id}`, headers: auth(owner) })).json().data).toMatchObject({ id, status: 'pending' });
  });

  it('an expired approval is APPROVAL_EXPIRED 409 and reads as expired', async () => {
    const id = await pending();
    await Approval.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await post(`/v1/approvals/${id}/confirm`, owner, {});
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'APPROVAL_EXPIRED', details: { status: 'expired' } });
    expect((await app.inject({ method: 'GET', url: `/v1/approvals/${id}`, headers: auth(owner) })).json().data.status).toBe('expired');
    expect(emits.emitToTrip).not.toHaveBeenCalledWith(tripId, 'approval.confirmed', expect.anything());
  });
});
