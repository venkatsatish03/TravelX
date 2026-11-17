import { del, expectStatus, get, post, put, secrets } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { settle } from '../sockets.js';
import { minutesAgo, objectId, type World } from '../world.js';

const S = 'Flow 3 · Family' as const;

function point(id: string, minAgo: number, lat: number, lng: number) {
  return { clientPointId: id, lat, lng, accuracyM: 12, speed: 8.5, heading: 90, battery: 76, capturedAt: minutesAgo(minAgo) };
}

export async function familyFlow(w: World): Promise<void> {
  const { aarav, priya, kiran, ravi } = w.actors;
  const T = `/v1/trips/${w.trip.id}`;
  const pid = (n: number) => `${w.runId}-p${n}`;

  await rec.case(S, 'consents: eight purposes, none granted yet', 'GET /v1/consents', async () => {
    const res = await get('/v1/consents', { as: aarav });
    expectStatus(res, 200);
    eq(res.data.length, 8, 'purposes');
    ok(res.data.every((c: any) => c.granted === false), 'none granted');
  });

  await rec.case(S, 'consents: 400 for an unknown purpose or a bad body', 'PUT /v1/consents/:purpose', async () => {
    expectStatus(await put('/v1/consents/telepathy', { as: aarav, body: { granted: true } }), 400, 'VALIDATION_FAILED');
    expectStatus(await put('/v1/consents/location_tracking', { as: aarav, body: { granted: 'yes' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await put('/v1/consents/location_tracking', { as: aarav, body: { granted: true, scope: 'everything' } }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'location batch without location_tracking consent is 403 CONSENT_REQUIRED', 'POST /v1/trips/:id/locations/batch', async () => {
    expectStatus(await post(`${T}/locations/batch`, { as: aarav, body: { points: [point(pid(0), 1, 13.08, 80.27)] } }), 403, 'CONSENT_REQUIRED');
  });

  await rec.case(S, 'grant consents (Aarav: tracking + family sharing, Priya: SMS); a repeat keeps grantedAt', 'PUT /v1/consents/:purpose', async () => {
    const first = await put('/v1/consents/location_tracking', { as: aarav, body: { granted: true } });
    expectStatus(first, 200);
    eq([first.data.granted, first.data.scope, first.data.policyVersion], [true, 'full', '2026-11'], 'granted view');
    const again = await put('/v1/consents/location_tracking', { as: aarav, body: { granted: true } });
    eq(again.data.grantedAt, first.data.grantedAt, 'same grantedAt on repeat');
    expectStatus(await put('/v1/consents/family_sharing', { as: aarav, body: { granted: true } }), 200);
    expectStatus(await put('/v1/consents/sms_alerts', { as: priya, body: { granted: true } }), 200);
    const list = await get('/v1/consents', { as: aarav });
    eq(list.data.filter((c: any) => c.granted).map((c: any) => c.purpose).sort(), ['family_sharing', 'location_tracking'], 'granted purposes');
  });

  await rec.case(S, 'invite: Priya (family, can see location) 201, repeat 200 with the same code', 'POST /v1/trips/:id/circle', async () => {
    const body = { name: 'Priya', phone: priya.phone, role: 'family', canSeeLocation: true };
    const first = await post(`${T}/circle`, { as: aarav, body });
    expectStatus(first, 201);
    eq([first.data.inviteStatus, first.data.userId, first.data.inviteCode.length], ['invited', null, 8], 'invite');
    const again = await post(`${T}/circle`, { as: aarav, body });
    expectStatus(again, 200);
    eq(again.data.inviteCode, first.data.inviteCode, 'same code');
    w.circle.priyaMemberId = first.data.id;
    w.circle.priyaCode = first.data.inviteCode;
    secrets.circlePhones.set('priya', priya.phone);
  });

  await rec.case(S, 'invite: Kiran (friend, location not allowed); 400 bad phone; 403 non-owner', 'POST /v1/trips/:id/circle', async () => {
    const res = await post(`${T}/circle`, { as: aarav, body: { name: 'Kiran', phone: kiran.phone, role: 'friend', canSeeLocation: false } });
    expectStatus(res, 201);
    w.circle.kiranMemberId = res.data.id;
    w.circle.kiranCode = res.data.inviteCode;
    secrets.circlePhones.set('kiran', kiran.phone);
    expectStatus(await post(`${T}/circle`, { as: aarav, body: { name: 'X', phone: '12345', role: 'family' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`${T}/circle`, { as: priya, body: { name: 'X', phone: '+919900000055', role: 'family' } }), 403, 'NOT_TRIP_OWNER');
  });

  await rec.case(S, 'join: wrong phone (Ravi with Priya’s code) is 404; bad format 400; unknown code 404', 'POST /v1/circle/join', async () => {
    const wrong = await post('/v1/circle/join', { as: ravi, body: { inviteCode: w.circle.priyaCode } });
    expectStatus(wrong, 404, 'NOT_FOUND');
    eq(wrong.body.message, 'This invite code is not valid', 'message');
    expectStatus(await post('/v1/circle/join', { as: priya, body: { inviteCode: 'abc' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/circle/join', { as: priya, body: { inviteCode: 'ZZZZZZZZ' } }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'join: Priya and Kiran accept; a repeat join is idempotent', 'POST /v1/circle/join', async () => {
    const res = await post('/v1/circle/join', { as: priya, body: { inviteCode: w.circle.priyaCode.toLowerCase() } });
    expectStatus(res, 200);
    eq([res.data.inviteStatus, res.data.userId, res.data.tripId], ['accepted', priya.id, w.trip.key], 'accepted');
    const again = await post('/v1/circle/join', { as: priya, body: { inviteCode: w.circle.priyaCode } });
    eq(again.data.acceptedAt, res.data.acceptedAt, 'same acceptedAt');
    expectStatus(await post('/v1/circle/join', { as: kiran, body: { inviteCode: w.circle.kiranCode } }), 200);
  });

  await rec.case(S, 'circle: Priya reads the journey with the same totals and no handoff links', 'GET /v1/trips/:id/journey', async () => {
    const res = await get(`${T}/journey`, { as: priya });
    expectStatus(res, 200);
    ok(!JSON.stringify(res.data).includes('handoffUrl'), 'no handoffUrl for the circle');
    const mine = await get(`${T}/journey`, { as: aarav });
    eq([res.data.version, res.data.totals, res.data.stages.length], [mine.data.version, mine.data.totals, mine.data.stages.length], 'same journey');
  });

  await rec.case(S, 'remove: self-removal, owner removing a pending invite, 403 and 404 cases', 'DELETE /v1/trips/:id/circle/:memberId', async () => {
    const tempInvite = await post(`${T}/circle`, { as: aarav, body: { name: 'Temp Cousin', phone: '+919900000099', role: 'family' } });
    expectStatus(tempInvite, 201);
    const signup = await post('/v1/auth/signup', { body: { name: 'Temp Cousin', age: 22, email: 'temp.cousin@tavira.demo', phone: '+919900000099', password: 'Cousin2026x' } });
    expectStatus(signup, 201);
    secrets.emailsById.set(signup.data.user.id, 'temp.cousin@tavira.demo');
    secrets.passwords.add('Cousin2026x');
    const temp = { key: 'temp', name: 'Temp Cousin', phone: '+919900000099', id: signup.data.user.id, token: signup.data.accessToken };
    expectStatus(await post('/v1/circle/join', { as: temp, body: { inviteCode: tempInvite.data.inviteCode } }), 200);
    const self = await del(`${T}/circle/${tempInvite.data.id}`, { as: temp });
    expectStatus(self, 200);
    eq(self.data.inviteStatus, 'removed', 'self removed');
    expectStatus(await get(T, { as: temp }), 403, 'NOT_TRIP_MEMBER');
    const pending = await post(`${T}/circle`, { as: aarav, body: { name: 'Gone', phone: '+919900000098', role: 'friend' } });
    const removed = await del(`${T}/circle/${pending.data.id}`, { as: aarav });
    eq(removed.data.inviteStatus, 'removed', 'owner removed invite');
    expectStatus(await del(`${T}/circle/${w.circle.kiranMemberId}`, { as: priya }), 403, 'NOT_TRIP_OWNER');
    expectStatus(await del(`${T}/circle/${objectId()}`, { as: aarav }), 404, 'NOT_FOUND');
  });

  const travellerContact = () => [{ userId: aarav.id, name: 'Aarav', phone: aarav.phone }];

  await rec.case(S, 'circle list as the owner: every member with phone, plus the travellers section', 'GET /v1/trips/:id/circle', async () => {
    const res = await get(`${T}/circle`, { as: aarav });
    expectStatus(res, 200);
    eq(Object.keys(res.data).sort(), ['members', 'travellers'], 'shape');
    eq(res.data.members.map((m: any) => [m.name, m.phone, m.inviteStatus]), [['Priya', priya.phone, 'accepted'], ['Kiran', kiran.phone, 'accepted']], 'members');
    ok(res.data.members.every((m: any) => !('inviteCode' in m)), 'no invite codes in the list');
    eq(res.data.travellers, travellerContact(), 'travellers');
  });

  await rec.case(S, "circle list as family and friend: travellers' phones, own entry, only name and role for others; stranger 403", 'GET /v1/trips/:id/circle', async () => {
    for (const [viewer, other] of [[priya, { name: 'Kiran', role: 'friend' }], [kiran, { name: 'Priya', role: 'family' }]] as const) {
      const res = await get(`${T}/circle`, { as: viewer });
      expectStatus(res, 200);
      eq(res.data.travellers, travellerContact(), `${viewer.name}: travellers`);
      const own = res.data.members.find((m: any) => m.userId === viewer.id);
      eq([own?.name, own?.phone], [viewer.name, viewer.phone], `${viewer.name}: own entry`);
      eq(res.data.members.filter((m: any) => m !== own), [other], `${viewer.name}: other members`);
    }
    expectStatus(await get(`${T}/circle`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });

  await rec.case(S, 'trip:join now works for Priya and Kiran', null, async () => {
    eq(await w.peers.priya!.join({ tripId: w.trip.id }), { ok: true }, 'Priya');
    eq(await w.peers.kiran!.join({ tripId: w.trip.key }), { ok: true }, 'Kiran');
  });

  const marks = () => ({ aarav: w.peers.aarav!.mark(), priya: w.peers.priya!.mark(), kiran: w.peers.kiran!.mark(), ravi: w.peers.ravi!.mark() });

  await rec.case(S, 'batch #1: 3 accepted, too_old / in_future / invalid rejected; location.updated to Aarav and Priya only', 'POST /v1/trips/:id/locations/batch', async () => {
    const m = marks();
    const points = [point(pid(1), 3, 13.0801, 80.2701), point(pid(2), 2, 13.0802, 80.2702), point(pid(3), 1, 13.0803, 80.2703), point(pid(4), 8 * 1440, 13, 80), point(pid(5), -10, 13, 80), { ...point(pid(6), 1, 13, 80), lat: 200 }];
    const res = await post(`${T}/locations/batch`, { as: aarav, body: { points } });
    expectStatus(res, 200);
    eq(res.data.accepted, [pid(1), pid(2), pid(3)], 'accepted');
    eq(res.data.duplicates, [], 'duplicates');
    eq(res.data.rejected, [{ id: pid(4), index: 3, reason: 'too_old' }, { id: pid(5), index: 4, reason: 'in_future' }, { id: pid(6), index: 5, reason: 'invalid' }], 'rejected');
    const toAarav = await w.peers.aarav!.waitFor('location.updated', (p) => p.lat === 13.0803, m.aarav);
    eq(toAarav, { tripId: w.trip.key, userId: aarav.id, lat: 13.0803, lng: 80.2703, capturedAt: points[2]!.capturedAt }, 'payload');
    await w.peers.priya!.waitFor('location.updated', (p) => p.lat === 13.0803, m.priya);
    await settle();
    eq(w.peers.kiran!.since(m.kiran, 'location.updated').length, 0, 'Kiran (not allowed) got nothing');
    eq(w.peers.ravi!.since(m.ravi, 'location.updated').length, 0, 'Ravi got nothing');
    eq(w.peers.aarav!.since(m.aarav, 'location.updated').length, 1, 'only the newest point is announced');
  });

  await rec.case(S, 'batch #2 (same points): all duplicates, no events', 'POST /v1/trips/:id/locations/batch', async () => {
    const m = marks();
    const points = [point(pid(1), 3, 13.0801, 80.2701), point(pid(2), 2, 13.0802, 80.2702), point(pid(3), 1, 13.0803, 80.2703)];
    const res = await post(`${T}/locations/batch`, { as: aarav, body: { points } });
    expectStatus(res, 200);
    eq([res.data.accepted, res.data.duplicates], [[], [pid(1), pid(2), pid(3)]], 'acks');
    await settle();
    eq(w.peers.aarav!.since(m.aarav, 'location.updated').length, 0, 'no event for duplicates');
  });

  await rec.case(S, 'batch: 403 for a circle member, 400 for an empty batch', 'POST /v1/trips/:id/locations/batch', async () => {
    expectStatus(await post(`${T}/locations/batch`, { as: priya, body: { points: [point(pid(9), 1, 13, 80)] } }), 403, 'NOT_TRIP_OWNER');
    expectStatus(await post(`${T}/locations/batch`, { as: aarav, body: { points: [] } }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'last: owner and allowed family see the point, not stale', 'GET /v1/trips/:id/locations/last', async () => {
    for (const viewer of [aarav, priya]) {
      const res = await get(`${T}/locations/last`, { as: viewer });
      expectStatus(res, 200);
      eq(res.data.length, 1, 'one traveller');
      const entry = res.data[0];
      eq([entry.userId, entry.name, entry.shared, entry.point?.lat, entry.stale], [aarav.id, 'Aarav', true, 13.0803, false], `${viewer.name} view`);
      ok(entry.ageSec >= 0 && entry.ageSec < 900, 'ageSec under 900');
      ok(entry.point.capturedAt && entry.point.receivedAt && entry.point.via === 'direct', 'capturedAt, receivedAt, via');
    }
  });

  await rec.case(S, 'last: not-allowed family gets no coordinates; stranger is 403', 'GET /v1/trips/:id/locations/last', async () => {
    const res = await get(`${T}/locations/last`, { as: kiran });
    expectStatus(res, 200);
    eq(res.data, [{ userId: aarav.id, name: 'Aarav', shared: false, reason: 'not_allowed' }], 'hidden entry');
    expectStatus(await get(`${T}/locations/last`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });

  await rec.case(S, 'trail: owner and allowed family get 3 points oldest first', 'GET /v1/trips/:id/locations/trail', async () => {
    const own = await get(`${T}/locations/trail`, { as: aarav });
    expectStatus(own, 200);
    eq([own.data.userId, own.data.total, own.data.points.map((p: any) => p.lat)], [aarav.id, 3, [13.0801, 13.0802, 13.0803]], 'owner trail');
    const fam = await get(`${T}/locations/trail?userId=${aarav.id}`, { as: priya });
    expectStatus(fam, 200);
    eq(fam.data.total, 3, 'family trail');
  });

  await rec.case(S, 'trail: 403 not_allowed, 404 non-traveller, 400 from after to', 'GET /v1/trips/:id/locations/trail', async () => {
    const hidden = await get(`${T}/locations/trail?userId=${aarav.id}`, { as: kiran });
    expectStatus(hidden, 403, 'LOCATION_NOT_ALLOWED');
    eq(hidden.body.details?.reason, 'not_allowed', 'details.reason');
    expectStatus(await get(`${T}/locations/trail?userId=${priya.id}`, { as: aarav }), 404, 'NOT_FOUND');
    expectStatus(await get(`${T}/locations/trail?from=${minutesAgo(1)}&to=${minutesAgo(60)}`, { as: aarav }), 400, 'VALIDATION_FAILED');
    expectStatus(await get(`${T}/locations/trail?from=yesterday`, { as: aarav }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'stale: a 30-minute-old point shows stale with its age (araku, Ravi)', 'GET /v1/trips/:id/locations/last', async () => {
    expectStatus(await put('/v1/consents/location_tracking', { as: ravi, body: { granted: true } }), 200);
    expectStatus(await post('/v1/trips/araku/locations/batch', { as: ravi, body: { points: [point(`${w.runId}-r1`, 30, 18.33, 82.87)] } }), 200);
    const res = await get('/v1/trips/araku/locations/last', { as: aarav });
    const entry = res.data.find((e: any) => e.userId === ravi.id);
    eq([entry?.shared, entry?.stale], [true, true], 'shared and stale');
    ok(entry.ageSec >= 1790, `ageSec ${entry.ageSec}`);
    const none = res.data.find((e: any) => e.userId === aarav.id);
    eq([none?.point, none?.stale], [null, true], 'traveller without points');
  });

  await rec.case(S, 'after family_sharing is revoked: last hidden (not_shared), trail 403, no location.updated to family', 'GET /v1/trips/:id/locations/last', async () => {
    const revoked = await put('/v1/consents/family_sharing', { as: aarav, body: { granted: false } });
    eq([revoked.data.granted, Boolean(revoked.data.revokedAt)], [false, true], 'revoked');
    const last = await get(`${T}/locations/last`, { as: priya });
    eq(last.data, [{ userId: aarav.id, name: 'Aarav', shared: false, reason: 'not_shared' }], 'hidden from family');
    const trail = await get(`${T}/locations/trail?userId=${aarav.id}`, { as: priya });
    expectStatus(trail, 403, 'CONSENT_REQUIRED');
    eq(trail.body.details?.reason, 'not_shared', 'details.reason');
    const own = await get(`${T}/locations/last`, { as: aarav });
    eq(own.data[0].shared, true, 'owner still sees own point');
    const m = marks();
    expectStatus(await post(`${T}/locations/batch`, { as: aarav, body: { points: [point(pid(7), 0, 13.0804, 80.2704)] } }), 200);
    await w.peers.aarav!.waitFor('location.updated', (p) => p.lat === 13.0804, m.aarav);
    await settle();
    eq(w.peers.priya!.since(m.priya, 'location.updated').length, 0, 'Priya got nothing after revoke');
    expectStatus(await put('/v1/consents/family_sharing', { as: aarav, body: { granted: true } }), 200);
    const back = await get(`${T}/locations/last`, { as: priya });
    eq([back.data[0].shared, back.data[0].point?.lat], [true, 13.0804], 'visible again after re-grant');
  });

  await rec.case(S, 'bookings as family: no reference and no link', 'GET /v1/trips/:id/bookings', async () => {
    const res = await get(`${T}/bookings`, { as: priya });
    expectStatus(res, 200);
    eq(res.data.length, 1, 'one booking');
    eq(Object.keys(res.data[0]).sort(), ['kind', 'stageId', 'status', 'title'], 'reduced fields');
  });

  await rec.case(S, 'offline bundle as owner: ETag, then 304 with If-None-Match', 'GET /v1/trips/:id/offline-bundle', async () => {
    const res = await get(`${T}/offline-bundle`, { as: aarav });
    expectStatus(res, 200);
    const etag = res.headers.get('etag');
    ok(etag, 'ETag header');
    const b = res.data;
    eq(Object.keys(b).sort(), ['bookings', 'bookingsByStage', 'checkIns', 'circle', 'generatedAt', 'journey', 'readiness', 'selectedPlan', 'travellers', 'trip', 'version'], 'bundle keys');
    eq(b.circle.map((m: any) => m.phone), [priya.phone, kiran.phone], 'owner sees member phones');
    eq(b.travellers, travellerContact(), 'travellers');
    eq(b.selectedPlan?.id, w.plan.planId, 'selected plan');
    eq(b.bookings[0]?.reference, w.book.pnr, 'owner sees the reference');
    eq([b.readiness.hasPlan, b.readiness.hasCircle], [true, true], 'readiness');
    eq(b.readiness.hasBookingRefs, !b.readiness.missing.some((m: string) => m.startsWith('booking_ref:')), 'hasBookingRefs matches missing');
    const cached = await get(`${T}/offline-bundle`, { as: aarav, headers: { 'if-none-match': etag! } });
    expectStatus(cached, 304);
    eq(cached.raw, '', '304 has no body');
  });

  await rec.case(S, "offline bundle as family: travellers' phones, no other member's phone, no PNRs, no links, own ETag and 304", 'GET /v1/trips/:id/offline-bundle', async () => {
    const res = await get(`${T}/offline-bundle`, { as: priya });
    expectStatus(res, 200);
    eq(res.data.travellers, travellerContact(), 'travellers');
    eq(res.data.circle.filter((m: any) => m.userId !== priya.id), [{ name: 'Kiran', role: 'friend' }], 'other members are name and role only');
    ok(!res.raw.includes(kiran.phone), "no other member's phone");
    ok(!res.raw.includes(w.book.pnr), 'no PNR');
    ok(!res.raw.includes('"handoffUrl"'), 'no handoff links');
    ok(res.data.bookings.every((b: any) => !('reference' in b)), 'bookings without reference');
    ok(!res.data.readiness.missing.some((m: string) => m.startsWith('booking_ref:')), 'no booking_ref hints for family');
    const etag = res.headers.get('etag')!;
    expectStatus(await get(`${T}/offline-bundle`, { as: priya, headers: { 'if-none-match': etag } }), 304);
    expectStatus(await get(`${T}/offline-bundle`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });
}
