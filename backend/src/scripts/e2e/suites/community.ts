import mongoose from 'mongoose';
import { AI_URL } from '../env.js';
import { CommunityTripDetail } from '../../../shared/contracts/community.js';
import { del, expectStatus, get, leakProblems, patch, post, type Res } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { objectId, selectStoredPlan, storedPlans, waitForExecution, type World } from '../world.js';
import { traceStages } from './plan.js';

const S = 'Flow 5 · Community' as const;
const NAMES = ['Aarav', 'Priya', 'Kiran', 'Ravi', 'Temp Cousin', 'Gone'];
const HOME = ['Nizampet', 'Visa interview'];

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function withoutAuthor(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAuthor);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'authorDisplay' ? null : withoutAuthor(v)]));
}

export function communityLeaks(res: Res, allowAuthor = false): string[] {
  const data = allowAuthor ? JSON.stringify(withoutAuthor(res.data)) : res.raw;
  return leakProblems(data, { community: true, names: NAMES, homeTerms: HOME });
}

export async function communityFlow(w: World): Promise<void> {
  const { aarav, priya, kiran, ravi } = w.actors;
  const C = () => `/v1/community/${w.community.cid}`;
  const search = (q: string) => get(`/v1/community/search?${q}`, { as: ravi });
  const found = (res: Res, cid = w.community.cid) => res.data.results.some((r: any) => r.id === cid);

  await rec.case(S, 'publish-draft: 403 family / stranger, 404 unknown, 409 no journey and no plans', 'POST /v1/trips/:id/publish-draft', async () => {
    expectStatus(await post(`/v1/trips/${w.trip.id}/publish-draft`, { as: priya }), 403, 'NOT_TRIP_OWNER');
    expectStatus(await post(`/v1/trips/${w.trip.id}/publish-draft`, { as: ravi }), 403, 'NOT_TRIP_MEMBER');
    expectStatus(await post(`/v1/trips/${objectId()}/publish-draft`, { as: aarav }), 404, 'TRIP_NOT_FOUND');
    expectStatus(await post('/v1/trips/araku/publish-draft', { as: aarav }), 409, 'PLANS_NOT_READY');
    // "chennai" has a journey from the plan flow, so it drafts without a selected plan (see the second community trip below).
  });

  await rec.case(S, 'publish-draft builds a redacted draft: no home area, phones, PNRs or names', 'POST /v1/trips/:id/publish-draft', async () => {
    const res = await post(`/v1/trips/${w.trip.id}/publish-draft`, { as: aarav });
    expectStatus(res, 200);
    const d = CommunityTripDetail.parse(res.data);
    eq([d.status, d.version, d.origin, d.destination, d.group, d.authorDisplay, d.publishedAt], ['draft', 1, 'Hyderabad', 'Chennai', 'solo', null, null], 'draft fields');
    // The trip has a journey, so the draft is built from it and costs.planned is its per-person total.
    const journey = await get(`/v1/trips/${w.trip.id}/journey`, { as: aarav });
    eq([d.costs.planned, d.costs.label, d.isAuthor, d.heldForReview], [journey.data.totals.perPerson, 'planned', true, false], 'costs and author view');
    eq(d.itinerary.length, journey.data.stages.filter((s: any) => s.kind !== 'event').length + journey.data.stages.reduce((n: number, s: any) => n + s.extras.length, 0), 'one leg per non-event stage and extra');
    eq(d.durationDays, 2, 'durationDays');
    eq(communityLeaks(res), [], 'leaks in the draft');
    const trip = await get(`/v1/trips/${w.trip.id}`, { as: aarav });
    const home = trip.data.originPoint;
    for (const leg of d.itinerary) for (const p of [leg.from, leg.to]) if (p) ok(km(home, p) > 1, `point ${p.name} is not within 1 km of home`);
    ok(d.itinerary.every((l) => !('reference' in l) && !('handoffUrl' in l)), 'no references or links in the itinerary');
    w.community.cid = d.id;
    const again = await post(`/v1/trips/${w.trip.id}/publish-draft`, { as: aarav });
    eq(again.data.id, d.id, 'a repeat returns the same draft');
  });

  await rec.case(S, 'draft is hidden from others (404), visible to the author', 'GET /v1/community/:cid', async () => {
    expectStatus(await get(C(), { as: ravi }), 404, 'NOT_FOUND');
    const own = await get(C(), { as: aarav });
    expectStatus(own, 200);
    eq(own.data.heldForReview, false, 'author sees heldForReview');
    expectStatus(await get(`/v1/community/${objectId()}`, { as: aarav }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'patch draft: 404 non-author, 400 visibility on a draft / empty / unknown field', 'PATCH /v1/community/:cid', async () => {
    expectStatus(await patch(C(), { as: ravi, body: { title: 'Mine now' } }), 404, 'NOT_FOUND');
    expectStatus(await patch(C(), { as: aarav, body: { visibility: 'public' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await patch(C(), { as: aarav, body: {} }), 400, 'VALIDATION_FAILED');
    expectStatus(await patch(C(), { as: aarav, body: { owner: 'x' } }), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'publish with a phone, an email and a link in tips is 422 CONTENT_REJECTED', 'POST /v1/community/:cid/publish', async () => {
    const tips = ['Call me on +91 98765 43210', 'Write to me at aarav@example.com', 'See www.tavira-tips.in for more'];
    expectStatus(await patch(C(), { as: aarav, body: { tips, interests: ['Food', 'temples', 'food'] } }), 200);
    const res = await post(`${C()}/publish`, { as: aarav, body: {} });
    expectStatus(res, 422, 'CONTENT_REJECTED');
    eq(res.body.details?.issues, [{ field: 'tips[0]', kind: 'phone' }, { field: 'tips[1]', kind: 'email' }, { field: 'tips[2]', kind: 'url' }], 'issues');
    expectStatus(await post(`${C()}/publish`, { as: ravi, body: {} }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'publish after clean tips: published, authorDisplay, experience, publishedAt', 'POST /v1/community/:cid/publish', async () => {
    const tipsRes = await patch(C(), { as: aarav, body: { tips: ['Take the early train', 'Carry an umbrella'] } });
    eq(tipsRes.data.interests, ['food', 'temples'], 'interests are lower-cased and unique');
    expectStatus(await post(`${C()}/publish`, { as: aarav, body: { extra: 1 } }), 400, 'VALIDATION_FAILED');
    const res = await post(`${C()}/publish`, { as: aarav, body: { showAuthorName: true } });
    expectStatus(res, 200);
    eq([res.data.status, res.data.authorDisplay, res.data.experience, res.data.version], ['published', 'Aarav', 'planned', 1], 'published');
    ok(res.data.publishedAt, 'publishedAt');
    eq(communityLeaks(res, true), [], 'leaks in the published trip');
  });

  await rec.case(S, 'patch published: 403 non-author, 422 blocked text, title change bumps version', 'PATCH /v1/community/:cid', async () => {
    expectStatus(await patch(C(), { as: ravi, body: { title: 'Mine now' } }), 403, 'NOT_TRIP_OWNER');
    expectStatus(await post(`${C()}/publish`, { as: ravi, body: {} }), 403, 'NOT_TRIP_OWNER');
    expectStatus(await patch(C(), { as: aarav, body: { tips: ['https://spam.example.com'] } }), 422, 'CONTENT_REJECTED');
    const res = await patch(C(), { as: aarav, body: { title: 'Hyderabad to Chennai for an interview' } });
    expectStatus(res, 200);
    eq(res.data.version, 2, 'version bumped');
    const same = await patch(C(), { as: aarav, body: { title: 'Hyderabad to Chennai for an interview' } });
    eq(same.data.version, 2, 'no bump without a change');
  });

  await rec.case(S, 'detail as another user: public view without heldForReview', 'GET /v1/community/:cid', async () => {
    const res = await get(C(), { as: ravi });
    expectStatus(res, 200);
    eq([res.data.isAuthor, 'heldForReview' in res.data], [false, false], 'public view');
    eq(communityLeaks(res, true), [], 'leaks');
  });

  await rec.case(S, 'search filters: destination, budget, days, transport, group, style, interest, season, experience, q', 'GET /v1/community/search', async () => {
    const detail = (await get(C(), { as: aarav })).data;
    const planned = detail.costs.planned;
    const mode = detail.transportModes.find((m: string) => m !== 'road') ?? 'road';
    const hits = ['destination=Chennai', 'destination=chennai', `maxBudget=${planned}`, 'minDays=2&maxDays=2', `transport=${mode}`, 'group=solo', 'style=business', 'interest=food', `season=${detail.season}`, 'experience=planned', 'q=Chennai', 'q=interview'];
    const misses = ['destination=Goa', `maxBudget=${Math.max(1, planned - 1)}`, 'minDays=3', 'group=family', 'style=leisure', 'interest=beaches', 'experience=travelled', 'q=Kashmir'];
    for (const q of hits) ok(found(await search(q)), `${q} finds it`);
    for (const q of misses) ok(!found(await search(q)), `${q} does not find it`);
    const one = await search('destination=Chennai');
    const row = one.data.results.find((r: any) => r.id === w.community.cid);
    eq([row.isAuthor, 'itinerary' in row, row.costs.label], [false, false, 'planned'], 'summary row');
    eq(communityLeaks(one, true), [], 'leaks in search');
  });

  await rec.case(S, 'search validation: bad cursor and minDays > maxDays are 400', 'GET /v1/community/search', async () => {
    expectStatus(await search('cursor=zzz'), 400, 'VALIDATION_FAILED');
    expectStatus(await search('minDays=5&maxDays=2'), 400, 'VALIDATION_FAILED');
    expectStatus(await search('transport=boat'), 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'second community trip from "chennai" (author name hidden); search paging with cursor', 'POST /v1/community/:cid/publish', async () => {
    const pick = (await storedPlans(w, 'chennai')).plans.find((p: any) => p.tab === 'budget');
    await selectStoredPlan(w, 'chennai', pick.id);
    const draft = await post('/v1/trips/chennai/publish-draft', { as: aarav });
    expectStatus(draft, 200);
    w.community.cid2 = draft.data.id;
    const pub = await post(`/v1/community/${w.community.cid2}/publish`, { as: aarav, body: { showAuthorName: false } });
    eq([pub.data.status, pub.data.authorDisplay], ['published', null], 'published without author name');
    const page1 = await search('destination=Chennai&limit=1');
    eq(page1.data.results.length, 1, 'one per page');
    ok(page1.data.nextCursor, 'nextCursor');
    const page2 = await search(`destination=Chennai&limit=1&cursor=${page1.data.nextCursor}`);
    eq(page2.data.results.length, 1, 'second page');
    ok(page1.data.results[0].id !== page2.data.results[0].id, 'pages differ');
    eq(page2.data.nextCursor, null, 'last page');
  });

  await rec.case(S, 'follow twice gives one follower; unfollow twice is idempotent; 404 unknown', 'POST /v1/community/:cid/follow', async () => {
    const a = await post(`${C()}/follow`, { as: ravi });
    const b = await post(`${C()}/follow`, { as: ravi });
    eq([a.data, b.data], [{ following: true, followers: 1 }, { following: true, followers: 1 }], 'follow twice');
    eq((await post(`${C()}/follow`, { as: priya })).data.followers, 2, 'second follower');
    expectStatus(await post(`/v1/community/${objectId()}/follow`, { as: ravi }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'unfollow twice is idempotent; 404 unknown', 'DELETE /v1/community/:cid/follow', async () => {
    const a = await del(`${C()}/follow`, { as: priya });
    const b = await del(`${C()}/follow`, { as: priya });
    eq([a.data, b.data], [{ following: false, followers: 1 }, { following: false, followers: 1 }], 'unfollow twice');
    expectStatus(await del(`/v1/community/${objectId()}/follow`, { as: priya }), 404, 'NOT_FOUND');
  });

  await rec.case(S, 'me/follows lists the followed trip with followedAt', 'GET /v1/me/follows', async () => {
    const res = await get('/v1/me/follows', { as: ravi });
    expectStatus(res, 200);
    eq(res.data.map((f: any) => f.id), [w.community.cid], 'follows');
    ok(res.data[0].followedAt, 'followedAt');
    eq((await get('/v1/me/follows', { as: priya })).data, [], 'Priya unfollowed');
  });

  await rec.case(S, 'clone: key required, 404 unknown, 400 bad body and unknown origin', 'POST /v1/community/:cid/clone', async () => {
    const body = { startDate: w.dates.startDate, travellers: 1, origin: 'Nizampet, Hyderabad' };
    expectStatus(await post(`${C()}/clone`, { as: kiran, body }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    expectStatus(await post(`/v1/community/${objectId()}/clone`, { as: kiran, body, headers: { 'idempotency-key': `nf-${w.runId}` } }), 404, 'NOT_FOUND');
    expectStatus(await post(`${C()}/clone`, { as: kiran, body: { ...body, travellers: 0 }, headers: { 'idempotency-key': `bad-${w.runId}` } }), 400, 'VALIDATION_FAILED');
    const unknown = await post(`${C()}/clone`, { as: kiran, body: { ...body, origin: 'Qwzxv Plkjhgf Nowhere' }, headers: { 'idempotency-key': `org-${w.runId}` } });
    expectStatus(unknown, 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'clone with retry: 202, same trip and execution on repeat, one clone counted, key reuse 422', 'POST /v1/community/:cid/clone', async () => {
    const before = (await get(C(), { as: aarav })).data;
    const body = { startDate: w.dates.startDate, travellers: 1, origin: 'Nizampet, Hyderabad', budgetPerPerson: 6000 };
    const headers = { 'idempotency-key': `clone-${w.runId}` };
    const first = await post(`${C()}/clone`, { as: kiran, body, headers });
    expectStatus(first, 202);
    const again = await post(`${C()}/clone`, { as: kiran, body, headers });
    expectStatus(again, 202);
    eq(again.data, first.data, 'same tripId and executionId');
    w.community.cloneTripId = first.data.tripId;
    w.community.cloneExecutionId = first.data.executionId;
    expectStatus(await post(`/v1/community/${w.community.cid2}/clone`, { as: kiran, body, headers }), 422, 'IDEMPOTENCY_KEY_REUSED');
    const after = (await get(C(), { as: aarav })).data;
    eq(after.clones, before.clones + 1, 'one clone counted');
    const strip = (d: any) => ({ ...d, clones: 0, followers: 0 });
    eq(strip(after), strip(before), 'original unchanged');
  });

  await rec.case(S, 'cloned trip: owned by the cloner, attributed, given an arrival anchor, and planned with the source itinerary', 'POST /v1/community/:cid/clone', async () => {
    const trip = await get(`/v1/trips/${w.community.cloneTripId}`, { as: kiran });
    expectStatus(trip, 200);
    eq(trip.data.clonedFrom, { communityTripId: w.community.cid, version: 2, authorId: aarav.id }, 'clonedFrom');
    eq([trip.data.budgetPerPerson, trip.data.kind], [6000, 'leisure'], 'clone settings');
    expectStatus(await get(`/v1/trips/${w.community.cloneTripId}`, { as: aarav }), 403, 'NOT_TRIP_MEMBER');
    const row = await w.db.collection('trips').findOne({ cloneKey: `clone-${w.runId}` });
    eq((row?.['sourceItinerary'] as any)?.communityTripId, w.community.cid, 'sourceItinerary stored');
    eq(trip.data.events.map((e: any) => [e.label, e.at]), [[`Arrive in ${trip.data.destinations[0].city}`, `${w.dates.startDate}T14:00:00+05:30`]], 'arrival anchor');
    const done = await waitForExecution(kiran, w.community.cloneExecutionId, 240000);
    eq(done.status, 'completed', `clone run status (${done.errorMessage ?? done.question ?? ''})`);
    const journey = await get(`/v1/trips/${w.community.cloneTripId}/journey`, { as: kiran });
    expectStatus(journey, 200);
    const last = journey.data.stages.at(-1);
    eq([last.kind, last.title, last.durationMin, last.startAt], ['event', `Arrive in ${trip.data.destinations[0].city}`, 0, `${w.dates.startDate}T14:00:00+05:30`], 'the journey ends at the anchor');
    eq(await traceStages(w, String((await w.db.collection('agentExecutions').findOne({ _id: new mongoose.Types.ObjectId(w.community.cloneExecutionId) }))?.['requestId']), journey.data.stages), [], 'untraceable clone stages');
    const exec = await w.db.collection('agentExecutions').findOne({ _id: new mongoose.Types.ObjectId(w.community.cloneExecutionId) });
    eq(exec?.['goal'], 'Personalise this journey for my dates, party and budget', 'clone message sent to the planner');
    const received = await fetch(`${AI_URL}/received?requestId=${encodeURIComponent(String(exec?.['requestId']))}`).then((r) => r.json() as Promise<{ runs: { context: Record<string, any> }[] }>);
    eq(received.runs[0]?.context['sourceItinerary']?.communityTripId, w.community.cid, 'the planner received the source itinerary');
  });

  await rec.case(S, 'report: 400 own trip and short reason; one report per user', 'POST /v1/community/:cid/report', async () => {
    expectStatus(await post(`${C()}/report`, { as: aarav, body: { reason: 'my own trip' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`${C()}/report`, { as: priya, body: { reason: 'x' } }), 400, 'VALIDATION_FAILED');
    expectStatus(await post(`/v1/community/${objectId()}/report`, { as: priya, body: { reason: 'spam spam' } }), 404, 'NOT_FOUND');
    eq((await post(`${C()}/report`, { as: priya, body: { reason: 'Looks like spam' } })).data, { reported: true }, 'Priya');
    eq((await post(`${C()}/report`, { as: priya, body: { reason: 'Looks like spam' } })).data, { reported: true }, 'Priya again');
    eq((await post(`${C()}/report`, { as: ravi, body: { reason: 'Wrong prices' } })).data, { reported: true }, 'Ravi');
    expectStatus(await get(C(), { as: ravi }), 200);
  });

  await rec.case(S, 'third reporter hides it: gone from search and detail, author sees held, publish 409', 'POST /v1/community/:cid/report', async () => {
    expectStatus(await post(`${C()}/report`, { as: kiran, body: { reason: 'Misleading' } }), 200);
    expectStatus(await get(C(), { as: ravi }), 404, 'NOT_FOUND');
    ok(!found(await search('destination=Chennai')), 'not in search');
    const own = await get(C(), { as: aarav });
    eq([own.data.status, own.data.heldForReview], ['unlisted', true], 'author view');
    expectStatus(await post(`${C()}/publish`, { as: aarav, body: {} }), 409, 'COMMUNITY_TRIP_HELD');
    expectStatus(await patch(C(), { as: aarav, body: { visibility: 'public' } }), 409, 'COMMUNITY_TRIP_HELD');
    expectStatus(await post(`${C()}/follow`, { as: kiran }), 404, 'NOT_FOUND');
    eq((await get('/v1/me/follows', { as: ravi })).data, [], 'held trip drops out of follows');
  });
}
