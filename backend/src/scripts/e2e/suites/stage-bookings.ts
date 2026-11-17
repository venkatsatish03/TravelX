import { Types } from 'mongoose';
import { CommunityTripDetail } from '../../../shared/contracts/community.js';
import { computeTotals, isFixedEvent, isSightseeing, Journey, validateJourney, type Stage } from '../../../shared/contracts/journey.js';
import { assessImpact } from '../../../modules/autoheal/autoheal.impact.js';
import { del, expectStatus, get, leakProblems, post, secrets } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { waitForExecution, type World } from '../world.js';
import { nowMs } from '../../../shared/clock.js';

const S = 'Flow 2b · Book journey stages' as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IRCTC = 'https://www.irctc.co.in/nget/train-search';

type StageView = Stage & { status: string };

function istDay(offset: number): string {
  return new Date(nowMs() + 5.5 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
}

function spoken(day: string): string {
  return `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** The fields a replan or heal must not touch on a booked stage. */
function fixedPart(s: Stage | undefined): unknown {
  return s ? [s.id, s.kind, s.title, s.startAt, s.amount, s.from, s.to] : null;
}

/** The smallest delay on `stageId` (from 60 min) that heals once the stage is booked. */
function healingDelay(journey: Journey, stageId: string): number | null {
  for (let m = 60; m < 24 * 60; m += 15) if (assessImpact(journey, new Map(), { stageId, kind: 'delay', minutes: m }, new Set([stageId])).verdict === 'heal') return m;
  return null;
}

/**
 * Plan → book a train stage (retrying with the same key) → add the PNR → the stage is locked for replans and a heal →
 * remove a sightseeing stop → publish a draft from the journey → publish. Same trip request as the voice flow plus
 * "sightseeing", so replay hits the same recorded provider answers.
 */
export async function stageBookingsFlow(w: World): Promise<void> {
  const { aarav } = w.actors;
  const [first, second] = [istDay(1), istDay(2)];
  const message = `I have an interview in Bangalore at 12:00 on ${spoken(first)}, then a conference in Navi Mumbai at 10:00 on ${spoken(second)}, with some sightseeing after`;
  const journeyPath = (rest = '') => `/v1/trips/${w.stages.tripId}/journey${rest}`;
  const stagePath = (stageId: string, rest = '') => journeyPath(`/stages/${stageId}${rest}`);
  const current = async (): Promise<{ journey: Journey; view: { stages: StageView[] } }> => {
    const res = await get(journeyPath(), { as: aarav });
    expectStatus(res, 200);
    return { journey: Journey.parse(res.data), view: res.data };
  };
  const bookings = () => w.db.collection('bookings').countDocuments({ tripId: new Types.ObjectId(w.stages.tripId) });
  const peer = w.peers.aarav;
  let booked: Stage | null = null;

  await rec.case(S, 'plan: a journey with both events, a train or flight per hop, and an unlocked sightseeing stop after the conference', 'POST /v1/agent/messages', async () => {
    const res = await post('/v1/agent/messages', { as: aarav, body: { message }, headers: { 'x-correlation-id': `e2e-stages-${w.runId}` } });
    expectStatus(res, 202);
    w.stages.tripId = res.data.tripId;
    const done = await waitForExecution(aarav, res.data.executionId, 240000);
    eq(done.status, 'completed', `run (${done.errorMessage ?? done.question ?? ''})`);
    const trip = await get(`/v1/trips/${w.stages.tripId}`, { as: aarav });
    const { journey } = await current();
    eq(validateJourney(journey, { events: trip.data.events }).errors, [], 'journey check');
    eq(journey.totals, computeTotals(journey.stages, journey.travellers), 'totals');
    eq(journey.stages.filter(isFixedEvent).map((s) => [s.event?.label, s.locked]), [['Interview', true], ['Conference', true]], 'fixed events');
    const sights = journey.stages.filter(isSightseeing);
    eq(sights.map((s) => [s.event?.kind, s.locked]), [['sightseeing', false]], 'one unlocked sightseeing stop');
    eq(journey.stages.at(-1)?.id, sights[0]!.id, 'the stop is last');
    if (peer) ok((await peer.join({ tripId: w.stages.tripId })).ok, 'Aarav joins the trip room');
  });

  await rec.case(S, 'the stage picker lists options for the train stage’s own route and date', 'GET /v1/trips/:id/journey/stages/:stageId/options', async () => {
    const { journey } = await current();
    const train = journey.stages.find((s) => s.kind === 'transport' && s.mode === 'train') ?? journey.stages.find((s) => s.kind === 'transport' && s.mode === 'flight');
    ok(train, 'a train or flight stage');
    if (train.mode !== 'train') rec.observe('The planned journey had no train stage in this mode, so the stage cases used a flight.');
    booked = train;
    const res = await get(stagePath(train.id, '/options'), { as: aarav });
    expectStatus(res, 200);
    eq([res.data.stageId, res.data.mode, res.data.date], [train.id, train.mode, train.startAt.slice(0, 10)], 'picker for the stage');
    ok(Array.isArray(res.data.cards), 'cards');
    if (!res.data.cards.length) rec.observe(`The picker for ${train.title} came back empty in this mode (${res.data.note ?? 'no note'}).`);
    const commute = journey.stages.find((s) => s.kind === 'commute')!;
    expectStatus(await get(stagePath(commute.id, '/options'), { as: aarav }), 400, 'INVALID_SELECTION');
  });

  await rec.case(S, 'book the train stage: 201 handoff with the provider link; a retry with the same key is 200 and the same booking', 'POST /v1/trips/:id/journey/stages/:stageId/booking', async () => {
    ok(booked, 'a stage to book');
    const stage: Stage = booked;
    const key = { 'idempotency-key': `stage-book-${w.runId}` };
    expectStatus(await post(stagePath(stage.id, '/booking'), { as: aarav }), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    const mark = peer?.mark() ?? 0;
    const res = await post(stagePath(stage.id, '/booking'), { as: aarav, headers: key });
    expectStatus(res, 201);
    const { journey } = await current();
    const amount = (stage.amount ?? 0) * journey.travellers;
    eq([res.data.stageId, res.data.journeyVersion, res.data.kind, res.data.title, res.data.status, res.data.reference, res.data.amount], [stage.id, journey.version, stage.mode, stage.title, 'handoff', null, amount], 'booking');
    if (stage.mode === 'train') eq(res.data.handoffUrl, IRCTC, 'IRCTC search');
    else ok(String(res.data.handoffUrl).startsWith('https://www.google.com/travel/flights?q='), 'Google Flights search');
    w.stages.bookingId = res.data.id;
    const retry = await post(stagePath(stage.id, '/booking'), { as: aarav, headers: key });
    expectStatus(retry, 200);
    eq(retry.data, res.data, 'the same booking');
    eq(await bookings(), 1, 'bookings on the trip');
    const sights = journey.stages.find(isSightseeing)!;
    expectStatus(await post(stagePath(sights.id, '/booking'), { as: aarav, headers: { 'idempotency-key': `stage-sights-${w.runId}` } }), 400, 'INVALID_SELECTION');
    expectStatus(await post(stagePath(journey.stages.find((s) => s.kind === 'transport' && s.id !== stage.id)?.id ?? 'x', '/booking'), { as: aarav, headers: key }), 422, 'IDEMPOTENCY_KEY_REUSED');
    if (peer) eq(await peer.waitFor('booking.updated', (p) => p.bookingId === res.data.id, mark), { bookingId: res.data.id, tripId: w.stages.tripId, stageId: stage.id, legId: stage.id, status: 'handoff', reference: null }, 'booking.updated');
  });

  await rec.case(S, 'add the PNR: confirmed, the stage shows locked, and alternative and remove are 409 STAGE_LOCKED (booked)', 'POST /v1/trips/:id/journey/stages/:stageId/booking/reference', async () => {
    ok(booked, 'a booked stage');
    const stage: Stage = booked;
    const pnr = `${4000000000 + (nowMs() % 999999999)}`;
    w.stages.pnr = pnr;
    secrets.pnrs.add(pnr);
    const mark = peer?.mark() ?? 0;
    const res = await post(stagePath(stage.id, '/booking/reference'), { as: aarav, body: { reference: pnr } });
    expectStatus(res, 200);
    eq([res.data.id, res.data.status, res.data.reference], [w.stages.bookingId, 'confirmed', pnr], 'booking');
    const list = await get(`/v1/trips/${w.stages.tripId}/bookings`, { as: aarav });
    eq(list.data.map((b: any) => [b.stageId, b.status]), [[stage.id, 'confirmed']], 'GET /bookings by stageId');
    const { view } = await current();
    eq(view.stages.find((s) => s.id === stage.id)?.locked, true, 'locked on GET /journey');
    for (const locked of [await post(stagePath(stage.id, '/alternative'), { as: aarav, body: {} }), await del(stagePath(stage.id), { as: aarav })]) {
      expectStatus(locked, 409, 'STAGE_LOCKED');
      eq(locked.body?.details?.reason, 'booked', 'details.reason');
    }
    if (peer) eq(await peer.waitFor('booking.updated', (p) => p.bookingId === w.stages.bookingId && p.status === 'confirmed', mark), { bookingId: w.stages.bookingId, tripId: w.stages.tripId, stageId: stage.id, legId: stage.id, status: 'confirmed', reference: pnr }, 'booking.updated');
  });

  await rec.case(S, 'a big delay on the booked train heals from the stage after it, and the booked stage comes back unchanged', 'POST /v1/trips/:id/journey/simulate-disruption', async () => {
    ok(booked, 'a booked stage');
    const stage: Stage = booked;
    const before = await current();
    const minutes = healingDelay(before.journey, stage.id);
    ok(minutes, `a delay on ${stage.title} that needs a heal`);
    const res = await post(journeyPath('/simulate-disruption'), { as: aarav, body: { stageId: stage.id, kind: 'delay', minutes } });
    expectStatus(res, 200);
    eq(res.data.signal?.outcome, 'healing', 'outcome');
    const run = await w.db.collection('agentExecutions').findOne({ _id: new Types.ObjectId(String(res.data.signal.executionId)) });
    const next = before.journey.stages[before.journey.stages.findIndex((s) => s.id === stage.id) + 1];
    eq([run?.['change']?.stageId, run?.['change']?.shift], [next?.id, { stageId: stage.id, minutes }], 'the heal starts after the booked stage, which is shifted');
    const done = await waitForExecution(aarav, res.data.signal.executionId, 120000);
    const after = await current();
    eq(fixedPart(after.journey.stages.find((s) => s.id === stage.id)), fixedPart(stage), 'the booked stage keeps its id, title, departure, fare and stations');
    eq(after.journey.stages.filter(isFixedEvent).map((s) => [s.startAt, s.endAt]), before.journey.stages.filter(isFixedEvent).map((s) => [s.startAt, s.endAt]), 'fixed events keep their times');
    if (done.status === 'completed') {
      eq(after.journey.version, before.journey.version + 1, 'healed version');
      eq(after.view.stages.find((s) => s.id === stage.id)?.locked, true, 'still locked');
    } else {
      rec.observe(`No heal around the booked ${stage.title} was found in this mode (${done.errorMessage}); the booked stage was kept and the failed-heal note added.`);
      eq(after.journey.version, before.journey.version, 'version kept');
      ok(after.journey.warnings.some((x) => x.startsWith("We couldn't")), 'failed-heal warning');
    }
  });

  await rec.case(S, 'remove the sightseeing stop: 202, the replan drops it and keeps the booked stage and fixed events', 'DELETE /v1/trips/:id/journey/stages/:stageId', async () => {
    ok(booked, 'a booked stage');
    const before = await current();
    const sights = before.journey.stages.find(isSightseeing);
    ok(sights, 'a sightseeing stop');
    const event = before.journey.stages.find(isFixedEvent)!;
    expectStatus(await del(stagePath(event.id), { as: aarav }), 409, 'STAGE_LOCKED');
    const res = await del(stagePath(sights.id), { as: aarav });
    expectStatus(res, 202);
    const done = await waitForExecution(aarav, res.data.executionId, 120000);
    eq(done.status, 'completed', `run (${done.errorMessage ?? ''})`);
    const after = await current();
    eq(after.journey.version, before.journey.version + 1, 'version');
    eq(after.journey.stages.filter(isSightseeing).length, 0, 'sightseeing stops left');
    eq(fixedPart(after.journey.stages.find((s) => s.id === booked!.id)), fixedPart(booked), 'the booked stage');
    eq(after.journey.stages.filter(isFixedEvent).map((s) => s.id), before.journey.stages.filter(isFixedEvent).map((s) => s.id), 'fixed events');
    const [latest] = (await get(journeyPath('/versions'), { as: aarav })).data;
    eq([latest.reason, latest.changedFromStageId], ['remove', sights.id], 'versions[0]');
  });

  await rec.case(S, 'the offline bundle has the journey and the booking by stageId', 'GET /v1/trips/:id/offline-bundle', async () => {
    ok(booked, 'a booked stage');
    const res = await get(`/v1/trips/${w.stages.tripId}/offline-bundle`, { as: aarav });
    expectStatus(res, 200);
    const { journey } = await current();
    eq(res.data.journey?.version, journey.version, 'journey version');
    eq(res.data.journey?.totals, journey.totals, 'totals');
    eq([res.data.bookingsByStage?.[booked.id]?.status, res.data.bookingsByStage?.[booked.id]?.reference], ['confirmed', w.stages.pnr], 'bookingsByStage');
    ok(!res.data.readiness.missing.includes(`booking_ref:${booked.id}`), 'the booked stage is not missing a reference');
  });

  await rec.case(S, 'publish-draft builds the itinerary from the journey, without the PNR, home area or event venues', 'POST /v1/trips/:id/publish-draft', async () => {
    const res = await post(`/v1/trips/${w.stages.tripId}/publish-draft`, { as: aarav });
    expectStatus(res, 200);
    const d = CommunityTripDetail.parse(res.data);
    const { journey } = await current();
    const legs = journey.stages.filter((s) => s.kind !== 'event').length + journey.stages.reduce((n, s) => n + s.extras.length, 0);
    eq(d.itinerary.length, legs, 'one leg per non-event stage and extra');
    eq(d.costs.planned, journey.totals.perPerson ?? 0, 'costs.planned');
    ok(d.itinerary.some((l) => l.kind === booked!.mode), `a ${booked!.mode} leg`);
    eq(leakProblems(res.raw, { community: true, names: ['Aarav', 'Priya', 'Kiran', 'Ravi'], homeTerms: ['Nizampet'] }), [], 'leaks');
    for (const word of ['Interview', 'Conference', w.stages.pnr]) ok(!res.raw.includes(word), `no "${word}"`);
    w.stages.cid = d.id;
  });

  await rec.case(S, 'publish the draft', 'POST /v1/community/:cid/publish', async () => {
    ok(w.stages.cid, 'a draft');
    const res = await post(`/v1/community/${w.stages.cid}/publish`, { as: aarav, body: { showAuthorName: false } });
    expectStatus(res, 200);
    eq([res.data.status, res.data.authorDisplay], ['published', null], 'published');
    ok(!res.raw.includes(w.stages.pnr), 'no PNR');
  });
}
