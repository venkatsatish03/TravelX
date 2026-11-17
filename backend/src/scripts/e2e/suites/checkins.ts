import { generateKeyPairSync, sign } from 'node:crypto';
import mongoose from 'mongoose';
import { stableStringify } from '../../../shared/stable-json.js';
import { expectStatus, get, post } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { settle } from '../sockets.js';
import { minutesAgo, objectId, waitFor, type World } from '../world.js';
import { now as clockNow } from '../../../shared/clock.js';

const S = 'Flow 4 · Check-ins, SOS and messages' as const;

export function signRelay(w: World, m: { tripId: string; senderId: string; clientMessageId: string; body: string; sentAt: string }): string {
  const payload = Buffer.from(stableStringify({ body: m.body, clientMessageId: m.clientMessageId, senderId: m.senderId, sentAt: m.sentAt, tripId: m.tripId }), 'utf8');
  return sign(null, payload, w.device.privateKey!).toString('base64');
}

export async function checkinsFlow(w: World): Promise<void> {
  const { aarav, priya, kiran, ravi } = w.actors;
  const T = `/v1/trips/${w.trip.id}`;
  const id = (s: string) => `${w.runId}-${s}`;
  const marks = () => ({ aarav: w.peers.aarav!.mark(), priya: w.peers.priya!.mark(), kiran: w.peers.kiran!.mark(), ravi: w.peers.ravi!.mark() });
  const ci = { clientId: id('c1'), kind: 'ok', note: 'Reached the station', lat: 13.0827, lng: 80.2707, capturedAt: minutesAgo(1) };

  await rec.case(S, 'check-in: 400 bad body, too_old, in_future; 403 for family', 'POST /v1/trips/:id/checkins', async () => {
    expectStatus(await post(`${T}/checkins`, { as: aarav, body: { ...ci, lng: undefined } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`${T}/checkins`, { as: aarav, body: { ...ci, kind: 'party' } }), 400, 'VALIDATION_FAILED');
    const old = await post(`${T}/checkins`, { as: aarav, body: { ...ci, clientId: id('old'), capturedAt: minutesAgo(8 * 1440) } });
    expectStatus(old, 400, 'VALIDATION_FAILED');
    eq(old.body.details?.reason, 'too_old', 'too_old');
    const future = await post(`${T}/checkins`, { as: aarav, body: { ...ci, clientId: id('fut'), capturedAt: minutesAgo(-30) } });
    eq(future.body.details?.reason, 'in_future', 'in_future');
    expectStatus(await post(`${T}/checkins`, { as: priya, body: { ...ci, clientId: id('fam') } }), 403, 'NOT_TRIP_OWNER');
  });

  await rec.case(S, 'check-in ok: 201, checkin.created to the whole room without coordinates', 'POST /v1/trips/:id/checkins', async () => {
    const m = marks();
    const res = await post(`${T}/checkins`, { as: aarav, body: ci });
    expectStatus(res, 201);
    eq([res.data.kind, res.data.lat, res.data.hasLocation, res.data.via, res.data.seenBy], ['ok', 13.0827, true, 'direct', []], 'view');
    w.checkinId = res.data.id;
    for (const who of ['aarav', 'priya', 'kiran'] as const) {
      const event = await w.peers[who]!.waitFor('checkin.created', (p) => p.id === w.checkinId, m[who]);
      eq([event.lat, event.lng, event.hasLocation, event.tripId], [null, null, true, w.trip.key], `${who} payload has no coordinates`);
    }
    await settle();
    eq(w.peers.ravi!.since(m.ravi, 'checkin.created').length, 0, 'stranger got nothing');
  });

  await rec.case(S, 'check-in retry: same clientId 200 same id no event; changed content 422', 'POST /v1/trips/:id/checkins', async () => {
    const m = marks();
    const again = await post(`${T}/checkins`, { as: aarav, body: ci });
    expectStatus(again, 200);
    eq(again.data.id, w.checkinId, 'same id');
    expectStatus(await post(`${T}/checkins`, { as: aarav, body: { ...ci, kind: 'delayed' } }), 422, 'IDEMPOTENCY_KEY_REUSED');
    await settle();
    eq(w.peers.priya!.since(m.priya, 'checkin.created').length, 0, 'no event on a repeat');
  });

  await rec.case(S, 'check-ins list: coordinates for owner and allowed family only; limit validated', 'GET /v1/trips/:id/checkins', async () => {
    const own = await get(`${T}/checkins`, { as: aarav });
    expectStatus(own, 200);
    eq(own.data[0]?.lat, 13.0827, 'owner sees lat');
    eq((await get(`${T}/checkins`, { as: priya })).data[0]?.lat, 13.0827, 'allowed family sees lat');
    const hidden = (await get(`${T}/checkins`, { as: kiran })).data[0];
    eq([hidden?.lat, hidden?.lng, hidden?.hasLocation], [null, null, true], 'not-allowed family sees no lat');
    expectStatus(await get(`${T}/checkins?limit=0`, { as: aarav }), 400, 'VALIDATION_FAILED');
    expectStatus(await get(`${T}/checkins`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });

  await rec.case(S, 'seen: Priya recorded once with her circle name; checkin.seen to travellers only', 'POST /v1/trips/:id/checkins/:checkinId/seen', async () => {
    const m = marks();
    const res = await post(`${T}/checkins/${w.checkinId}/seen`, { as: priya });
    expectStatus(res, 200);
    eq(res.data.seenBy.map((s: any) => [s.userId, s.name]), [[priya.id, 'Priya']], 'seenBy');
    const event = await w.peers.aarav!.waitFor('checkin.seen', (p) => p.checkinId === w.checkinId, m.aarav);
    eq([event.userId, event.name, event.seenAt], [priya.id, 'Priya', res.data.seenBy[0].seenAt], 'checkin.seen payload');
    const again = await post(`${T}/checkins/${w.checkinId}/seen`, { as: priya });
    eq(again.data.seenBy.length, 1, 'recorded once');
    await settle();
    eq(w.peers.aarav!.since(m.aarav, 'checkin.seen').length, 1, 'one event only');
    eq(w.peers.priya!.since(m.priya, 'checkin.seen').length, 0, 'family does not get checkin.seen');
    eq(w.peers.kiran!.since(m.kiran, 'checkin.seen').length, 0, 'other family does not get checkin.seen');
  });

  await rec.case(S, 'seen: a traveller is not recorded; 404 unknown check-in; 403 stranger', 'POST /v1/trips/:id/checkins/:checkinId/seen', async () => {
    const res = await post(`${T}/checkins/${w.checkinId}/seen`, { as: aarav });
    expectStatus(res, 200);
    eq(res.data.seenBy.length, 1, 'traveller not added');
    expectStatus(await post(`${T}/checkins/${objectId()}/seen`, { as: priya }), 404, 'NOT_FOUND');
    expectStatus(await post(`${T}/checkins/${w.checkinId}/seen`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });

  await rec.case(S, 'SOS: SMS queued for Priya (sms_alerts) and marked skipped; none for Kiran; no body text in SMS', 'POST /v1/trips/:id/checkins', async () => {
    const res = await post(`${T}/checkins`, { as: aarav, body: { clientId: id('sos'), kind: 'sos', note: 'Secret note body', capturedAt: minutesAgo(0) } });
    expectStatus(res, 201);
    const checkInId = new mongoose.Types.ObjectId(res.data.id);
    const rows = await waitFor('skipped SMS', async () => {
      const found = await w.db.collection('notifications').find({ checkInId }).toArray();
      return found.length && found.every((n) => n['status'] !== 'queued') ? found : null;
    });
    eq(rows.map((n) => [n['to'], n['status'], n['error']]), [[priya.phone, 'skipped', 'sms_not_configured']], 'notifications');
    ok(!JSON.stringify(rows[0]?.['params']).includes('Secret note body'), 'SMS params carry no note text');
    eq(rows[0]?.['template'], 'checkin_alert', 'fixed template');
  });

  await rec.case(S, 'device key: 400 for a bad key; Ed25519 key registered (upsert)', 'POST /v1/devices', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    w.device = { privateKey, deviceId: id('phone') };
    const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
    expectStatus(await post('/v1/devices', { as: aarav, body: { deviceId: w.device.deviceId, publicKey: 'bm90LWEta2V5', platform: 'android' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post('/v1/devices', { as: aarav, body: { deviceId: w.device.deviceId, publicKey: raw, platform: 'fridge' } }), 400, 'VALIDATION_FAILED');
    const res = await post('/v1/devices', { as: aarav, body: { deviceId: w.device.deviceId, publicKey: raw, platform: 'android' } });
    expectStatus(res, 200);
    eq([res.data.deviceId, res.data.platform, res.data.publicKey], [w.device.deviceId, 'android', raw], 'device');
    const again = await post('/v1/devices', { as: aarav, body: { deviceId: w.device.deviceId, publicKey: raw, platform: 'ios' } });
    eq(again.data.platform, 'ios', 'upsert updates platform');
  });

  await rec.case(S, 'messages: traveller and family post; acks for duplicates, in_future, expired and invalid', 'POST /v1/trips/:id/messages/batch', async () => {
    const m = marks();
    const now = clockNow().toISOString();
    const res = await post(`${T}/messages/batch`, {
      as: aarav,
      body: {
        messages: [
          { clientMessageId: id('m1'), body: 'On the train now', sentAt: minutesAgo(2) },
          { clientMessageId: id('m1'), body: 'On the train now', sentAt: minutesAgo(2) },
          { clientMessageId: id('m2'), body: 'Later', sentAt: minutesAgo(-30) },
          { clientMessageId: id('m3'), body: 'Old news', sentAt: minutesAgo(10), expiresAt: minutesAgo(1) },
          { clientMessageId: id('m4'), body: '', sentAt: now },
        ],
      },
    });
    expectStatus(res, 200);
    eq(res.data.accepted, [id('m1')], 'accepted');
    eq(res.data.duplicates, [id('m1')], 'in-batch duplicate');
    eq(res.data.rejected.map((r: any) => [r.index, r.reason]), [[2, 'in_future'], [3, 'expired'], [4, 'invalid']], 'rejected');
    const fam = await post(`${T}/messages/batch`, { as: priya, body: { messages: [{ clientMessageId: id('f1'), body: 'Safe travels!', sentAt: now }] } });
    eq(fam.data.accepted, [id('f1')], 'family message accepted');
    const repeat = await post(`${T}/messages/batch`, { as: aarav, body: { messages: [{ clientMessageId: id('m1'), body: 'On the train now', sentAt: minutesAgo(2) }] } });
    eq(repeat.data.duplicates, [id('m1')], 'duplicate on resend');
    for (const who of ['aarav', 'priya', 'kiran'] as const) {
      await w.peers[who]!.waitFor('message.created', (p) => p.clientMessageId === id('m1'), m[who]);
      await w.peers[who]!.waitFor('message.created', (p) => p.clientMessageId === id('f1'), m[who]);
    }
    await settle();
    eq(w.peers.aarav!.since(m.aarav, 'message.created').length, 2, 'one event per new message');
    eq(w.peers.ravi!.since(m.ravi, 'message.created').length, 0, 'stranger got nothing');
    expectStatus(await post(`${T}/messages/batch`, { as: ravi, body: { messages: [{ clientMessageId: id('x'), body: 'hi', sentAt: now }] } }), 403, 'NOT_TRIP_MEMBER');
    expectStatus(await post(`${T}/messages/batch`, { as: aarav, body: { messages: [] } }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'relay: good signature accepted once (via relay); bad signature, no key, outsiders rejected', 'POST /v1/relay/messages', async () => {
    const m = marks();
    const base = { tripId: w.trip.key, senderId: aarav.id, clientMessageId: id('r1'), body: 'Relayed over Bluetooth', sentAt: minutesAgo(5) };
    const good = { ...base, signature: signRelay(w, base) };
    const res = await post('/v1/relay/messages', { as: priya, body: { messages: [good] } });
    expectStatus(res, 200);
    eq(res.data.accepted, [id('r1')], 'accepted');
    const event = await w.peers.aarav!.waitFor('message.created', (p) => p.clientMessageId === id('r1'), m.aarav);
    eq([event.via, event.relayedBy, event.senderId], ['relay', priya.id, aarav.id], 'relay event');
    const again = await post('/v1/relay/messages', { as: priya, body: { messages: [good] } });
    eq(again.data.duplicates, [id('r1')], 'duplicate on re-relay');
    const tampered = { ...good, clientMessageId: id('r2'), body: 'Tampered' };
    const kiranSender = { ...base, senderId: kiran.id, clientMessageId: id('r3') };
    const items = [tampered, { ...kiranSender, signature: signRelay(w, kiranSender) }, { ...good, clientMessageId: id('r4'), tripId: 'no-such-trip' }, { clientMessageId: id('r5') }];
    const bad = await post('/v1/relay/messages', { as: priya, body: { messages: items } });
    eq(bad.data.rejected.map((r: any) => r.reason), ['bad_signature', 'no_device_key', 'trip_not_found', 'invalid'], 'rejections');
    const outsider = await post('/v1/relay/messages', { as: ravi, body: { messages: [{ ...good, clientMessageId: id('r6') }] } });
    eq(outsider.data.rejected.map((r: any) => r.reason), ['relayer_not_member'], 'relayer must be a member');
    const notSender = { ...base, senderId: ravi.id, clientMessageId: id('r7') };
    const stranger = await post('/v1/relay/messages', { as: priya, body: { messages: [{ ...notSender, signature: signRelay(w, notSender) }] } });
    eq(stranger.data.rejected.map((r: any) => r.reason), ['sender_not_member'], 'sender must be a member');
  });

  await rec.case(S, 'messages list: oldest first, cursor paging, bad cursor 400, stranger 403', 'GET /v1/trips/:id/messages', async () => {
    const all = await get(`${T}/messages`, { as: kiran });
    expectStatus(all, 200);
    eq(all.data.messages.map((x: any) => x.clientMessageId), [id('m1'), id('f1'), id('r1')], 'order');
    const page1 = await get(`${T}/messages?limit=1`, { as: priya });
    eq(page1.data.messages.length, 1, 'page size');
    const page2 = await get(`${T}/messages?limit=5&after=${encodeURIComponent(page1.data.nextCursor)}`, { as: priya });
    eq(page2.data.messages.map((x: any) => x.clientMessageId), [id('f1'), id('r1')], 'after cursor');
    expectStatus(await get(`${T}/messages?after=not-a-cursor`, { as: priya }), 400, 'VALIDATION_FAILED');
    expectStatus(await get(`${T}/messages`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
  });
}
