import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { CircleMember, User } = await import('../../shared/models.js');
const { createTrip } = await import('../trips/trips.service.js');
const { generateInviteCode } = await import('./circle.service.js');
const { INVITE_CODE_ALPHABET } = await import('./circle.schemas.js');

let app: FastifyInstance;
let owner: string;
let participant: string;
let mum: string;
let stranger: string;
let tripId: string;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'DELETE', url: string, userId: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(userId), ...(payload === undefined ? {} : { payload: payload as object }) });
const invite = (userId: string, body: Record<string, unknown> = {}) =>
  call('POST', `/v1/trips/${tripId}/circle`, userId, { name: 'Mum', phone: '+919811111111', role: 'family', canSeeLocation: true, ...body });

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
  const users = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Ravi', phone: '+919900000002', locale: 'en-IN' },
    { name: 'Mum', phone: '+919811111111', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  [owner, participant, mum, stranger] = users.map((u) => String(u._id)) as [string, string, string, string];
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  ({ id: tripId } = await createTrip(
    { origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: day, endDate: null, deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: null, purpose: 'leisure' },
    owner,
    { slug: 'circle-test', memberIds: [participant] },
  ));
});

describe('circle invite codes', () => {
  it('are 8 characters from the unambiguous alphabet', () => {
    const codes = new Set(Array.from({ length: 2000 }, generateInviteCode));
    for (const code of codes) expect(code).toMatch(new RegExp(`^[${INVITE_CODE_ALPHABET}]{8}$`));
    expect(codes.size).toBeGreaterThan(1990);
  });
});

describe('POST /v1/trips/:id/circle', () => {
  it('the owner invites and gets an 8-char code', async () => {
    const res = await invite(owner);
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ name: 'Mum', phone: '+919811111111', role: 'family', canSeeLocation: true, inviteStatus: 'invited', userId: null });
    expect(res.json().data.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
  });

  it('inviting the same phone again returns the same invite', async () => {
    const first = (await invite(owner)).json().data;
    const again = await invite(owner);
    expect(again.statusCode).toBe(200);
    expect(again.json().data).toMatchObject({ id: first.id, inviteCode: first.inviteCode });
    expect(await CircleMember.countDocuments({})).toBe(1);
  });

  it('a participant who is not the owner gets 403 NOT_TRIP_OWNER', async () => {
    const res = await invite(participant);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('rejects a phone that is neither an Indian mobile nor E.164', async () => {
    const res = await invite(owner, { phone: '12345' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('POST /v1/circle/join', () => {
  it('links the user and accepts, and repeating is safe', async () => {
    const { inviteCode, id } = (await invite(owner)).json().data;
    const joined = await call('POST', '/v1/circle/join', mum, { inviteCode: inviteCode.toLowerCase() });
    expect(joined.statusCode).toBe(200);
    expect(joined.json().data).toMatchObject({ id, userId: mum, inviteStatus: 'accepted', tripId: 'circle-test' });
    expect(joined.json().data).not.toHaveProperty('inviteCode');
    const again = await call('POST', '/v1/circle/join', mum, { inviteCode });
    expect(again.json().data).toMatchObject({ id, acceptedAt: joined.json().data.acceptedAt });
  });

  it('an invite sent as "98481 11111" stores +919848111111 and matches the member who signed up as +919848111111', async () => {
    const res = await invite(owner, { phone: '98481 11111' });
    expect(res.json().data.phone).toBe('+919848111111');
    await User.updateOne({ _id: mum }, { $set: { phone: '+919848111111' } });
    expect((await call('POST', '/v1/circle/join', mum, { inviteCode: res.json().data.inviteCode })).statusCode).toBe(200);
  });

  it('a legacy invite saved unnormalised ("98480 12345") still matches the member who signed up as +919848012345', async () => {
    await User.updateOne({ _id: mum }, { $set: { phone: '+919848012345' } });
    await CircleMember.collection.insertOne({ tripId: new Types.ObjectId(tripId), name: 'Mum', phone: '98480 12345', role: 'family', canSeeLocation: true, inviteStatus: 'invited', inviteCode: 'LEGACY22', invitedBy: new Types.ObjectId(owner), createdAt: new Date(), updatedAt: new Date() });
    const res = await call('POST', '/v1/circle/join', mum, { inviteCode: 'LEGACY22' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ userId: mum, inviteStatus: 'accepted' });
  });

  it('inviting the same person twice in two formats reuses the first invite', async () => {
    const first = await invite(owner, { phone: '+919811111111' });
    const second = await invite(owner, { phone: '098111 11111' });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.id).toBe(first.json().data.id);
  });

  it('a code already used by someone else is not valid', async () => {
    const { inviteCode } = (await invite(owner)).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode });
    await User.updateOne({ _id: mum }, { $set: { phone: '+919811111113' } });
    await User.updateOne({ _id: stranger }, { $set: { phone: '+919811111111' } });
    const res = await call('POST', '/v1/circle/join', stranger, { inviteCode });
    expect(res.statusCode).toBe(404);
  });

  it('a user whose phone does not match the invite gets 404, the same as an unknown code', async () => {
    const { inviteCode } = (await invite(owner)).json().data;
    const wrongPhone = await call('POST', '/v1/circle/join', stranger, { inviteCode });
    const unknown = await call('POST', '/v1/circle/join', stranger, { inviteCode: 'ABCDEFGH' });
    expect(wrongPhone.statusCode).toBe(404);
    expect(wrongPhone.json()).toMatchObject({ code: unknown.json().code, message: unknown.json().message });
    expect(await CircleMember.findOne({ inviteCode })).toMatchObject({ inviteStatus: 'invited', userId: null });
  });

  it('an unknown code is 404', async () => {
    const res = await call('POST', '/v1/circle/join', mum, { inviteCode: 'ABCDEFGH' });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET and DELETE /v1/trips/:id/circle', () => {
  it('lists active members for trip members and hides removed ones', async () => {
    const mumInvite = (await invite(owner)).json().data;
    await invite(owner, { name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false });
    await call('DELETE', `/v1/trips/${tripId}/circle/${mumInvite.id}`, owner);
    const res = await call('GET', `/v1/trips/${tripId}/circle`, participant);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.members.map((m: { name: string }) => m.name)).toEqual(['Friend']);
  });

  it('travellers (owner and participants) see the inviteCode of pending members only', async () => {
    const mumInvite = (await invite(owner)).json().data;
    const friendInvite = (await invite(owner, { name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false })).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode: mumInvite.inviteCode });
    for (const viewer of [owner, participant]) {
      const members = (await call('GET', `/v1/trips/${tripId}/circle`, viewer)).json().data.members;
      const byName = Object.fromEntries(members.map((m: { name: string }) => [m.name, m]));
      expect(byName.Friend).toMatchObject({ inviteStatus: 'invited', inviteCode: friendInvite.inviteCode });
      expect(byName.Mum).toMatchObject({ inviteStatus: 'accepted' });
      expect(byName.Mum).not.toHaveProperty('inviteCode');
    }
  });

  it('circle members never see invite codes, not even for pending members', async () => {
    const mumInvite = (await invite(owner)).json().data;
    const friendInvite = (await invite(owner, { name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false })).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode: mumInvite.inviteCode });
    const res = await call('GET', `/v1/trips/${tripId}/circle`, mum);
    expect(res.statusCode).toBe(200);
    for (const m of res.json().data.members) expect(m).not.toHaveProperty('inviteCode');
    expect(res.body).not.toContain(friendInvite.inviteCode);
    expect(res.body).not.toContain(mumInvite.inviteCode);
  });

  it('travellers see every member phone and the travellers section', async () => {
    await invite(owner);
    await invite(owner, { name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false });
    const data = (await call('GET', `/v1/trips/${tripId}/circle`, owner)).json().data;
    expect(data.members.map((m: { phone: string }) => m.phone)).toEqual(['+919811111111', '+919822222222']);
    expect(data.travellers).toEqual([
      { userId: owner, name: 'Aarav', phone: '+919900000001', presence: { state: 'offline', online: false, lastSeenAt: null } },
      { userId: participant, name: 'Ravi', phone: '+919900000002', presence: { state: 'offline', online: false, lastSeenAt: null } },
    ]);
  });

  it("circle members see the travellers' phones and their own entry, but only name and role for other members", async () => {
    const { inviteCode } = (await invite(owner)).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode });
    await invite(owner, { name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false });
    const res = await call('GET', `/v1/trips/${tripId}/circle`, mum);
    const data = res.json().data;
    expect(data.members).toEqual([
      expect.objectContaining({ userId: mum, name: 'Mum', phone: '+919811111111', role: 'family', inviteStatus: 'accepted' }),
      { name: 'Friend', role: 'friend' },
    ]);
    expect(data.travellers).toEqual([
      { userId: owner, name: 'Aarav', phone: '+919900000001', presence: { state: 'offline', online: false, lastSeenAt: null } },
      { userId: participant, name: 'Ravi', phone: '+919900000002', presence: { state: 'offline', online: false, lastSeenAt: null } },
    ]);
    expect(res.body).not.toContain('+919822222222');
  });

  it('a stranger cannot list the circle', async () => {
    const res = await call('GET', `/v1/trips/${tripId}/circle`, stranger);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });

  it('a member can remove themselves, and the code stops working', async () => {
    const { inviteCode, id } = (await invite(owner)).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode });
    const res = await call('DELETE', `/v1/trips/${tripId}/circle/${id}`, mum);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ inviteStatus: 'removed' });
    expect((await call('POST', '/v1/circle/join', mum, { inviteCode })).statusCode).toBe(404);
  });

  it('someone who is neither the owner nor the member gets 403', async () => {
    const { id } = (await invite(owner)).json().data;
    const res = await call('DELETE', `/v1/trips/${tripId}/circle/${id}`, participant);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('a removed phone can be invited again with a new code', async () => {
    const first = (await invite(owner)).json().data;
    await call('DELETE', `/v1/trips/${tripId}/circle/${first.id}`, owner);
    const second = await invite(owner);
    expect(second.statusCode).toBe(201);
    expect(second.json().data.inviteCode).not.toBe(first.inviteCode);
  });

  it('an unknown member id is 404', async () => {
    const res = await call('DELETE', `/v1/trips/${tripId}/circle/64b0000000000000000000ff`, owner);
    expect(res.statusCode).toBe(404);
  });
});

describe('circle members are read-only', () => {
  beforeEach(async () => {
    const { inviteCode } = (await invite(owner)).json().data;
    await call('POST', '/v1/circle/join', mum, { inviteCode });
  });

  it('can read the trip, its circle and its bookings', async () => {
    expect((await call('GET', `/v1/trips/${tripId}`, mum)).statusCode).toBe(200);
    expect((await call('GET', `/v1/trips/${tripId}/circle`, mum)).statusCode).toBe(200);
    expect((await call('GET', `/v1/trips/${tripId}/bookings`, mum)).statusCode).toBe(200);
    const journey = await call('GET', `/v1/trips/${tripId}/journey`, mum);
    expect(journey.json().code).toBe('JOURNEY_NOT_READY');
  });

  it('see the trip in GET /v1/trips with role circle, while travellers see role traveller', async () => {
    const mine = (await call('GET', '/v1/trips', mum)).json().data;
    expect(mine).toEqual([expect.objectContaining({ slug: 'circle-test', role: 'circle' })]);
    const owners = (await call('GET', '/v1/trips', owner)).json().data;
    expect(owners).toEqual([expect.objectContaining({ slug: 'circle-test', role: 'traveller' })]);
    const participants = (await call('GET', '/v1/trips', participant)).json().data;
    expect(participants).toEqual([expect.objectContaining({ role: 'traveller' })]);
  });

  it.each([['GET', '/options/train', undefined]] as const)('%s /v1/trips/:id%s is travellers only (NOT_TRIP_OWNER)', async (method, path, body) => {
    const res = await call(method, `/v1/trips/${tripId}${path}`, mum, body);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('cannot create approvals or send planner messages (NOT_TRIP_OWNER)', async () => {
    const approval = await call('POST', '/v1/approvals', mum, { tripId, planId: `${tripId}-recommended` });
    expect(approval.statusCode).toBe(403);
    expect(approval.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    const message = await call('POST', '/v1/agent/messages', mum, { tripId, message: 'Plan it' });
    expect(message.statusCode).toBe(403);
    expect(message.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('a stranger still gets NOT_TRIP_MEMBER on writes', async () => {
    const res = await call('POST', '/v1/agent/messages', stranger, { tripId, message: 'Plan it' });
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });

  it('a removed member loses read access and the trip leaves their list', async () => {
    const [member] = (await call('GET', `/v1/trips/${tripId}/circle`, owner)).json().data.members;
    await call('DELETE', `/v1/trips/${tripId}/circle/${member.id}`, owner);
    const res = await call('GET', `/v1/trips/${tripId}`, mum);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
    expect((await call('GET', '/v1/trips', mum)).json().data).toEqual([]);
  });
});
