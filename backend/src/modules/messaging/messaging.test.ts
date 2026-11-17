import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { CircleMember, Message } = await import('../../shared/models.js');
const { relaySigningPayload } = await import('./messaging.signing.js');

let app: FastifyInstance;
let w: CircleWorld;
let ownerKey: KeyObject;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const post = (userId: string, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(userId), payload: payload as object });
const batch = (userId: string, messages: unknown[]) => post(userId, `/v1/trips/${w.tripId}/messages/batch`, { messages });
const relay = (userId: string, messages: unknown[]) => post(userId, '/v1/relay/messages', { messages });
const list = (userId: string, query = '') => app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/messages${query}`, headers: auth(userId) });

function signed(privateKey: KeyObject, m: { tripId: string; senderId: string; clientMessageId: string; body: string; sentAt: string }) {
  return { ...m, signature: sign(null, relaySigningPayload(m), privateKey).toString('base64') };
}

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
  sockets.emitToTrip.mockClear();
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await circleWorld();
  const pair = generateKeyPairSync('ed25519');
  ownerKey = pair.privateKey;
  const raw = Buffer.from(pair.publicKey.export({ format: 'jwk' }).x as string, 'base64url').toString('base64');
  await post(w.owner, '/v1/devices', { deviceId: 'aarav-phone', publicKey: raw, platform: 'android' });
});

describe('POST /v1/trips/:id/messages/batch', () => {
  it('acks new, duplicate and rejected messages, and emits once per new message', async () => {
    const first = await batch(w.owner, [
      { clientMessageId: 'm1', body: 'Boarded', sentAt: ago(60000) },
      { clientMessageId: 'm2', body: 'Reached', sentAt: ago(1000) },
    ]);
    expect(first.json().data).toEqual({ accepted: ['m1', 'm2'], duplicates: [], rejected: [] });
    const again = await batch(w.owner, [
      { clientMessageId: 'm1', body: 'Boarded', sentAt: ago(60000) },
      { clientMessageId: 'm3', body: 'x'.repeat(2001), sentAt: ago(1000) },
      { clientMessageId: 'm4', body: 'From the future', sentAt: new Date(Date.now() + 3600000).toISOString() },
    ]);
    expect(again.json().data).toEqual({
      accepted: [],
      duplicates: ['m1'],
      rejected: [
        { id: 'm3', index: 1, reason: 'invalid' },
        { id: 'm4', index: 2, reason: 'in_future' },
      ],
    });
    const created = sockets.emitToTrip.mock.calls.filter(([, e]) => e === 'message.created');
    expect(created.map(([, , m]) => (m as { clientMessageId: string }).clientMessageId)).toEqual(['m1', 'm2']);
  });

  it('rejects more than 100 messages with 400', async () => {
    const res = await batch(w.owner, Array.from({ length: 101 }, (_, i) => ({ clientMessageId: `m${i}`, body: 'hi', sentAt: ago(1000) })));
    expect(res.statusCode).toBe(400);
  });

  it('accepted circle members can post and read; strangers and removed members cannot post', async () => {
    expect((await batch(w.mum, [{ clientMessageId: 'm1', body: 'Call me when you land', sentAt: ago(1000) }])).json().data.accepted).toEqual(['m1']);
    expect((await list(w.owner)).json().data.messages[0]).toMatchObject({ senderId: w.mum, via: 'direct' });
    expect((await batch(w.stranger, [{ clientMessageId: 'm1', body: 'Hi', sentAt: ago(1000) }])).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
    await CircleMember.updateOne({ userId: w.mum }, { $set: { inviteStatus: 'removed' } });
    expect((await batch(w.mum, [{ clientMessageId: 'm2', body: 'Hi', sentAt: ago(1000) }])).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });
});

describe('GET /v1/trips/:id/messages', () => {
  it('pages oldest first by cursor, and a late relayed message shows up after the cursor', async () => {
    await batch(w.owner, [1, 2, 3].map((n) => ({ clientMessageId: `m${n}`, body: `msg ${n}`, sentAt: ago(10000 - n) })));
    const page1 = (await list(w.traveller, '?limit=2')).json().data;
    expect(page1.messages.map((m: { body: string }) => m.body)).toEqual(['msg 1', 'msg 2']);
    const page2 = (await list(w.traveller, `?after=${page1.nextCursor}`)).json().data;
    expect(page2.messages.map((m: { body: string }) => m.body)).toEqual(['msg 3']);

    await relay(w.traveller, [signed(ownerKey, { tripId: w.tripId, senderId: w.owner, clientMessageId: 'late', body: 'sent hours ago', sentAt: ago(3 * 3600000) })]);
    const page3 = (await list(w.traveller, `?after=${page2.nextCursor}`)).json().data;
    expect(page3.messages.map((m: { clientMessageId: string }) => m.clientMessageId)).toEqual(['late']);
    const empty = (await list(w.traveller, `?after=${page3.nextCursor}`)).json().data;
    expect(empty).toEqual({ messages: [], nextCursor: page3.nextCursor });
  });

  it('hides expired messages', async () => {
    await batch(w.owner, [{ clientMessageId: 'soon', body: 'temp', sentAt: ago(1000), expiresAt: new Date(Date.now() + 60000).toISOString() }]);
    await Message.updateOne({ clientMessageId: 'soon' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await list(w.owner)).json().data.messages).toEqual([]);
  });

  it('a bad cursor is 400 and a stranger is NOT_TRIP_MEMBER', async () => {
    expect((await list(w.owner, '?after=nonsense')).statusCode).toBe(400);
    expect((await list(w.stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });
});

describe('POST /v1/relay/messages', () => {
  const message = () => ({ tripId: w.tripId, senderId: w.owner, clientMessageId: 'r1', body: 'Train delayed 40 min', sentAt: ago(600000) });

  it('a relayed message with a bad signature is rejected, and with a good one is accepted once', async () => {
    const good = signed(ownerKey, message());
    const forged = { ...good, body: 'Send money' };
    const bad = await relay(w.traveller, [forged]);
    expect(bad.json().data).toEqual({ accepted: [], duplicates: [], rejected: [{ id: 'r1', index: 0, reason: 'bad_signature' }] });

    const ok = await relay(w.traveller, [good]);
    expect(ok.json().data).toEqual({ accepted: ['r1'], duplicates: [], rejected: [] });
    const twice = await relay(w.mum, [good]);
    expect(twice.json().data).toEqual({ accepted: [], duplicates: ['r1'], rejected: [] });

    const stored = await Message.find({});
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ via: 'relay', body: 'Train delayed 40 min' });
    expect(String(stored[0]?.relayedBy)).toBe(w.traveller);
    expect(sockets.emitToTrip.mock.calls.filter(([, e]) => e === 'message.created')).toHaveLength(1);
  });

  it('a message first relayed and then sent directly is stored once', async () => {
    const m = message();
    await relay(w.traveller, [signed(ownerKey, m)]);
    const direct = await batch(w.owner, [{ clientMessageId: m.clientMessageId, body: m.body, sentAt: m.sentAt }]);
    expect(direct.json().data.duplicates).toEqual(['r1']);
  });

  it('rejects a relayer outside the trip, a sender who is not on the trip, a sender with no key, and an unknown trip', async () => {
    const stranger = await relay(w.stranger, [signed(ownerKey, message())]);
    expect(stranger.json().data.rejected).toEqual([{ id: 'r1', index: 0, reason: 'relayer_not_member' }]);

    const fromStranger = await relay(w.traveller, [signed(ownerKey, { ...message(), senderId: w.stranger })]);
    expect(fromStranger.json().data.rejected[0].reason).toBe('sender_not_member');

    const noKey = await relay(w.owner, [signed(ownerKey, { ...message(), senderId: w.traveller })]);
    expect(noKey.json().data.rejected[0].reason).toBe('no_device_key');

    const lost = await relay(w.traveller, [signed(ownerKey, { ...message(), tripId: 'no-such-trip' })]);
    expect(lost.json().data.rejected[0].reason).toBe('trip_not_found');
  });

  it('a signature from another device of someone else does not verify', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    const res = await relay(w.traveller, [signed(other, message())]);
    expect(res.json().data.rejected[0].reason).toBe('bad_signature');
  });
});
