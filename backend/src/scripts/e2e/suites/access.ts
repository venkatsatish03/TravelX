import { call, type Actor } from '../http.js';
import { ok, rec } from '../record.js';
import { routes, type RouteDef } from '../routes.js';
import { objectId, type World } from '../world.js';
import { now as clockNow } from '../../../shared/clock.js';

const S = 'Access sweeps' as const;

function concrete(r: RouteDef, w: World, tripId = w.trip.id): string {
  const values: Record<string, string> = {
    id: r.path.startsWith('/v1/trips') ? tripId : r.path.includes('approvals') ? w.book.approvalId : r.path.includes('bookings') ? w.book.bookingId : w.plan.executionId,
    mode: 'train',
    memberId: w.circle.kiranMemberId,
    checkinId: w.checkinId,
    cid: w.community.cid2,
    purpose: 'analytics',
    name: 'get_trip',
  };
  return r.path.replace(/:([A-Za-z]+)/g, (_, p: string) => values[p] ?? 'x');
}

function validBodies(): Record<string, unknown> {
  const now = clockNow().toISOString();
  return {
    'POST /v1/trips/:id/circle': { name: 'Sweep', phone: '+919900000055', role: 'friend' },
    'POST /v1/trips/:id/locations/batch': { points: [{ clientPointId: 'sweep', lat: 13, lng: 80, accuracyM: 5, capturedAt: now }] },
    'POST /v1/trips/:id/checkins': { clientId: 'sweep', kind: 'ok', capturedAt: now },
    'POST /v1/trips/:id/messages/batch': { messages: [{ clientMessageId: 'sweep', body: 'hi', sentAt: now }] },
    'PATCH /v1/community/:cid': { title: 'Stolen title' },
  };
}

function bodyFor(method: string, key = ''): unknown {
  return validBodies()[key] ?? (['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined);
}

async function expectCode(route: RouteDef, path: string, actor: Actor | null, allowed: string[], status: number): Promise<void> {
  const body = bodyFor(route.method, route.key);
  const res = await call(route.method, path, { ...(actor ? { as: actor } : {}), ...(body !== undefined ? { body } : {}) });
  ok(res.status === status && allowed.includes(res.code ?? ''), `${route.key} as ${actor?.name ?? 'nobody'}: expected ${status} ${allowed.join('/')}, got ${res.status} ${res.code}`);
}

const CIRCLE_DENIED: Record<string, string> = {
  'GET /v1/trips/:id/options/:mode': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/stages/:stageId/alternative': 'NOT_TRIP_OWNER',
  'DELETE /v1/trips/:id/journey/stages/:stageId': 'NOT_TRIP_OWNER',
  'DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/undo': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/stages/:stageId/status': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/simulate-disruption': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/stages/:stageId/booking': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/journey/stages/:stageId/booking/reference': 'NOT_TRIP_OWNER',
  'GET /v1/trips/:id/journey/stages/:stageId/options': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/circle': 'NOT_TRIP_OWNER',
  'DELETE /v1/trips/:id/circle/:memberId': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/locations/batch': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/checkins': 'NOT_TRIP_OWNER',
  'POST /v1/trips/:id/publish-draft': 'NOT_TRIP_OWNER',
  'PATCH /v1/community/:cid': 'NOT_TRIP_OWNER',
  'POST /v1/community/:cid/publish': 'NOT_TRIP_OWNER',
};

export async function accessSuite(w: World): Promise<void> {
  const { priya, ravi, aarav } = w.actors;
  const all = routes();

  for (const r of all.filter((x) => x.auth !== 'public')) {
    await rec.case(S, `401 without a token or with a bad token`, r.key, async () => {
      const body = bodyFor(r.method, r.key);
      for (const token of [undefined, 'not-a-token']) {
        const res = await call(r.method, concrete(r, w), { ...(token ? { token } : {}), ...(body !== undefined ? { body } : {}) });
        ok(res.status === 401 && res.code === 'UNAUTHENTICATED', `${token ? 'bad token' : 'no token'}: got ${res.status} ${res.code}`);
      }
    });
  }

  for (const [key, code] of Object.entries(CIRCLE_DENIED)) {
    const r = all.find((x) => x.key === key);
    if (!r) continue;
    await rec.case(S, `403 ${code} for a circle member (Priya)`, key, () => expectCode(r, concrete(r, w), priya, [code], 403));
  }

  await rec.case(S, '403 for a circle member on agent messages and approvals', 'POST /v1/agent/messages', async () => {
    const a = await call('POST', '/v1/agent/messages', { as: priya, body: { tripId: w.trip.id, message: 'plan' } });
    const b = await call('POST', '/v1/approvals', { as: priya, body: { tripId: w.trip.id, planId: w.plan.planId } });
    ok(a.status === 403 && a.code === 'NOT_TRIP_OWNER', `agent message: ${a.status} ${a.code}`);
    ok(b.status === 403 && b.code === 'NOT_TRIP_OWNER', `approval: ${b.status} ${b.code}`);
  });

  await rec.case(S, "a circle member gets 404 on the traveller's approval and booking ids (documented)", 'POST /v1/bookings', async () => {
    const book = await call('POST', '/v1/bookings', { as: priya, body: { approvalId: w.book.approvalId, legId: w.book.legId }, headers: { 'idempotency-key': `fam-${w.runId}` } });
    const confirm = await call('POST', `/v1/approvals/${w.book.approvalId}/confirm`, { as: priya });
    const ref = await call('POST', `/v1/bookings/${w.book.bookingId}/reference`, { as: priya, body: { reference: 'ABC1234' } });
    for (const res of [book, confirm, ref]) ok(res.status === 404 && res.code === 'NOT_FOUND', `got ${res.status} ${res.code}`);
  });

  for (const r of all.filter((x) => x.path.startsWith('/v1/trips/:id'))) {
    const owner = r.key === 'POST /v1/trips/:id/circle' || r.key === 'DELETE /v1/trips/:id/circle/:memberId';
    await rec.case(S, '403 for a stranger (Ravi)', r.key, () => expectCode(r, concrete(r, w), ravi, owner ? ['NOT_TRIP_OWNER', 'NOT_TRIP_MEMBER'] : ['NOT_TRIP_MEMBER'], 403));
    await rec.case(S, '404 TRIP_NOT_FOUND for unknown trip ids', r.key, async () => {
      await expectCode(r, concrete(r, w, objectId()), aarav, ['TRIP_NOT_FOUND'], 404);
      await expectCode(r, concrete(r, w, 'no-such-trip'), aarav, ['TRIP_NOT_FOUND'], 404);
    });
  }

  await rec.case(S, '403 for a stranger on agent messages', 'POST /v1/agent/messages', async () => {
    const res = await call('POST', '/v1/agent/messages', { as: ravi, body: { tripId: w.trip.id, message: 'plan' } });
    ok(res.status === 403 && res.code === 'NOT_TRIP_MEMBER', `got ${res.status} ${res.code}`);
  });
}
