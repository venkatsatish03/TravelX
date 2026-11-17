import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { communityWorld, type CommunityWorld } from '../../testing/community-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';
import { issuesIn, scanContent } from './moderation.service.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { CommunityTrip, Report } = await import('../../shared/models.js');

let app: FastifyInstance;
let w: CommunityWorld;
let cid: string;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'PATCH', userId: string, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(userId), ...(payload ? { payload } : {}) });
const publish = () => call('POST', w.owner, `/v1/community/${cid}/publish`);
const report = (userId: string, reason = 'Looks like spam') => call('POST', userId, `/v1/community/${cid}/report`, { reason });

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
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await communityWorld();
  cid = (await call('POST', w.owner, `/v1/trips/${w.tripId}/publish-draft`)).json().data.id;
});

describe('C4 · content checks', () => {
  it('flag phone numbers, emails and URLs, and pass ordinary travel text', () => {
    expect(issuesIn('t', 'Call +91 98765 43210')).toEqual([{ field: 't', kind: 'phone' }]);
    expect(issuesIn('t', 'ring 9876543210 on arrival')).toEqual([{ field: 't', kind: 'phone' }]);
    expect(issuesIn('t', 'mail aarav@example.com')).toEqual([{ field: 't', kind: 'email' }]);
    expect(issuesIn('t', 'see https://x.test/a')).toEqual([{ field: 't', kind: 'url' }]);
    expect(issuesIn('t', 'book at www.stays.example')).toEqual([{ field: 't', kind: 'url' }]);
    expect(issuesIn('t', 'cheaper on makemytrip.com')).toEqual([{ field: 't', kind: 'url' }]);
    for (const clean of ['12760 Charminar Exp leaves 18:10, arrives 07:00', '₹6,175 per person for 2 nights', 'Platform 4. Coach B2, seats 33-36', 'Opens 2026-11-20 at 9.30']) {
      expect(issuesIn('t', clean)).toEqual([]);
    }
    expect(scanContent({ title: 'ok', tips: ['fine', 'call 9876543210'], accessibility: null })).toEqual([{ field: 'tips[1]', kind: 'phone' }]);
  });

  it('publish is blocked with CONTENT_REJECTED and details, and the trip stays a draft', async () => {
    await call('PATCH', w.owner, `/v1/community/${cid}`, { title: 'Write to me at aarav@example.com', tips: ['Fine tip', 'WhatsApp 98765 43210'] });
    const res = await publish();
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'CONTENT_REJECTED',
      details: { issues: [{ field: 'title', kind: 'email' }, { field: 'tips[1]', kind: 'phone' }] },
    });
    expect((await CommunityTrip.findById(cid).orFail()).status).toBe('draft');

    await call('PATCH', w.owner, `/v1/community/${cid}`, { title: 'Overnight to Chennai', tips: ['Fine tip'] });
    expect((await publish()).json().data.status).toBe('published');
  });

  it('an edit to a published trip is checked too and is not saved when rejected', async () => {
    await publish();
    const res = await call('PATCH', w.owner, `/v1/community/${cid}`, { tips: ['Deals on https://spam.example'] });
    expect(res.json()).toMatchObject({ code: 'CONTENT_REJECTED', details: { issues: [{ field: 'tips[0]', kind: 'url' }] } });
    expect(await CommunityTrip.findById(cid).orFail()).toMatchObject({ tips: [], version: 1 });
  });
});

describe('C4 · POST /v1/community/:cid/report', () => {
  beforeEach(async () => {
    await publish();
  });

  it('three reports from different users unlist the trip until reviewed', async () => {
    for (const userId of [w.stranger, w.mum]) expect((await report(userId)).json().data).toEqual({ reported: true });
    expect((await CommunityTrip.findById(cid).orFail()).status).toBe('published');
    await report(w.friend);

    expect(await CommunityTrip.findById(cid).orFail()).toMatchObject({ status: 'unlisted', heldForReview: true });
    expect((await call('GET', w.stranger, '/v1/community/search?destination=Chennai')).json().data.results).toEqual([]);
    expect((await call('GET', w.traveller, `/v1/community/${cid}`)).statusCode).toBe(404);
    expect((await call('POST', w.traveller, `/v1/community/${cid}/follow`)).statusCode).toBe(404);
    expect((await call('GET', w.owner, `/v1/community/${cid}`)).json().data).toMatchObject({ status: 'unlisted', heldForReview: true });
  });

  it('the author cannot make a held trip public again', async () => {
    for (const userId of [w.stranger, w.mum, w.friend]) await report(userId);
    expect((await call('PATCH', w.owner, `/v1/community/${cid}`, { visibility: 'public' })).json().code).toBe('COMMUNITY_TRIP_HELD');
    expect((await publish()).json().code).toBe('COMMUNITY_TRIP_HELD');
  });

  it('the same user reporting three times counts once, and the author cannot report', async () => {
    for (let i = 0; i < 3; i += 1) await report(w.stranger, `Report ${i}`);
    expect(await Report.countDocuments({})).toBe(1);
    expect((await CommunityTrip.findById(cid).orFail()).status).toBe('published');
    expect((await report(w.owner)).json().code).toBe('VALIDATION_FAILED');
    expect((await call('POST', w.stranger, `/v1/community/${cid}/report`, {})).json().code).toBe('VALIDATION_FAILED');
  });

  it('an owner-unlisted trip can still be reported by someone with the link', async () => {
    await call('PATCH', w.owner, `/v1/community/${cid}`, { visibility: 'unlisted' });
    expect((await report(w.stranger)).statusCode).toBe(200);
  });
});
