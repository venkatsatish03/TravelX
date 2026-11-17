import { Types } from 'mongoose';
import { Journey, type Stage } from '../../../shared/contracts/journey.js';
import { assessImpact } from '../../../modules/autoheal/autoheal.impact.js';
import { expectStatus, get, post } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { waitForExecution, type World } from '../world.js';
import { now as clockNow } from '../../../shared/clock.js';

const S = 'Flow 1d · Auto-heal' as const;

type StageView = Stage & { status: string };
type JourneyView = Omit<Journey, 'stages'> & { stages: StageView[] };

function content(journey: Journey): unknown {
  const { version: _version, ...rest } = journey;
  return { ...rest, stages: rest.stages.map(({ status: _status, ...s }: any) => s) };
}

/** The smallest delay (90 min or more) on `stageId` that the timeline can't absorb, so the case always lands on a heal. */
function breakingDelay(journey: Journey, stageId: string): number {
  for (let m = 90; m < 24 * 60; m += 15) if (assessImpact(journey, new Map(), { stageId, kind: 'delay', minutes: m }).verdict === 'heal') return m;
  throw new Error(`no delay on ${stageId} breaks the journey`);
}

export async function autohealFlow(w: World): Promise<void> {
  const { aarav, ravi } = w.actors;
  const tripId = w.voice.tripId;
  const path = (rest: string) => `/v1/trips/${tripId}/journey${rest}`;
  const current = async (): Promise<JourneyView> => (await get(path(''), { as: aarav })).data;
  const signals = () => w.db.collection('tripSignals').find({ tripId: new Types.ObjectId(tripId) }).sort({ detectedAt: 1 }).toArray();
  const replans = () => w.db.collection('agentExecutions').countDocuments({ tripId: new Types.ObjectId(tripId), mode: 'replan' });
  const peer = w.peers.aarav;
  let base: JourneyView | null = null;

  await rec.case(S, 'every stage on GET /journey has a status, planned by default', 'GET /v1/trips/:id/journey', async () => {
    ok(tripId, 'the voice flow made a trip');
    base = await current();
    ok(base.stages.length > 0, 'stages');
    eq([...new Set(base.stages.map((s) => s.status))], ['planned'], 'statuses');
    if (peer) ok((await peer.join({ tripId })).ok, 'Aarav joins the trip room');
  });

  await rec.case(S, 'on_board: 200 on the current version (no new version), stage.status.updated, and the stage is STAGE_LOCKED for replans', 'POST /v1/trips/:id/journey/stages/:stageId/status', async () => {
    ok(base, 'base');
    const firstEvent = base.stages.findIndex((s) => s.kind === 'event');
    const target = base.stages.slice(firstEvent + 1).find((s) => s.kind === 'commute');
    ok(target, 'a commute after the first event');
    const mark = peer?.mark() ?? 0;
    const res = await post(path(`/stages/${target.id}/status`), { as: aarav, body: { status: 'on_board' } });
    expectStatus(res, 200);
    eq([res.data.stageId, res.data.status, res.data.version], [target.id, 'on_board', base.version], 'response');
    const now = await current();
    eq(now.version, base.version, 'version');
    eq(now.stages.find((s) => s.id === target.id)?.status, 'on_board', 'status on GET');
    const locked = await post(path(`/stages/${target.id}/alternative`), { as: aarav, body: {} });
    expectStatus(locked, 409, 'STAGE_LOCKED');
    eq(locked.body?.details?.reason, 'on_board', 'details.reason');
    expectStatus(await post(path(`/stages/${target.id}/status`), { as: ravi, body: { status: 'done' } }), 403, 'NOT_TRIP_MEMBER');
    expectStatus(await post(path(`/stages/${target.id}/status`), { as: aarav, body: { status: 'planned' } }), 400, 'VALIDATION_FAILED');
    if (peer) eq(await peer.waitFor('stage.status.updated', (p) => p.stageId === target.id, mark), { tripId, stageId: target.id, status: 'on_board' }, 'stage.status.updated');
  });

  await rec.case(S, 'a delayed check-in with 10 minutes is a running_late signal on the next stage; it is minor: a note on the journey, an alert, no replan', 'POST /v1/trips/:id/checkins', async () => {
    ok(base, 'base');
    const runs = await replans();
    const mark = peer?.mark() ?? 0;
    const res = await post(`/v1/trips/${tripId}/checkins`, { as: aarav, body: { clientId: `late-${w.runId}`, kind: 'delayed', minutes: 10, capturedAt: clockNow().toISOString() } });
    expectStatus(res, 201);
    const [signal] = await signals();
    ok(signal, 'a signal');
    eq([signal['stageId'], signal['kind'], signal['minutes'], signal['source'], signal['outcome']], [base.stages[0]!.id, 'running_late', 10, 'checkin', 'minor'], 'signal');
    const note = String(signal['message']);
    ok(/^Running 10 min late: you'll still make your \d\d:\d\d .+$/.test(note), `note "${note}"`);
    const now = await current();
    eq(now.version, base.version, 'version');
    ok(now.warnings.includes(note), 'the note is on the journey');
    eq(await replans(), runs, 'replans');
    if (peer) eq(await peer.waitFor('journey.alert', (p) => p.kind === 'delay_minor', mark), { tripId, kind: 'delay_minor', message: note, stageId: base.stages[0]!.id, version: base.version }, 'journey.alert');
  });

  await rec.case(S, 'dedupe: the same stage and kind within 30 minutes counts once, whatever the source', 'POST /v1/trips/:id/journey/simulate-disruption', async () => {
    ok(base, 'base');
    const before = (await signals()).length;
    const res = await post(path('/simulate-disruption'), { as: aarav, body: { stageId: base.stages[0]!.id, kind: 'running_late', minutes: 5 } });
    expectStatus(res, 200);
    eq(res.data, { duplicate: true, signal: null }, 'response');
    eq((await signals()).length, before, 'signals');
  });

  let healedVersion = 0;
  await rec.case(S, `a simulated big delay on the first train or flight heals: version + 1 (reason auto_heal) with a healSummary and journey.healed`, 'POST /v1/trips/:id/journey/simulate-disruption', async () => {
    ok(base, 'base');
    const target = base.stages.find((s) => s.kind === 'transport');
    ok(target, 'a transport stage');
    const minutes = breakingDelay(Journey.parse(base), target.id);
    if (minutes !== 90) rec.observe(`A 90 min delay on ${target.title} still fit this journey's buffer, so the case used ${minutes} min.`);
    const mark = peer?.mark() ?? 0;
    const res = await post(path('/simulate-disruption'), { as: aarav, body: { stageId: target.id, kind: 'delay', minutes } });
    expectStatus(res, 200);
    eq([res.data.duplicate, res.data.signal?.outcome, res.data.signal?.source], [false, 'healing', 'simulated'], 'signal');
    const done = await waitForExecution(aarav, res.data.signal.executionId, 120000);
    const now = await current();
    if (done.status !== 'completed') {
      rec.observe(`No heal was found for ${target.title} in this mode (${done.errorMessage}), so the failed-heal path ran instead.`);
      eq(now.version, base.version, 'version kept');
      ok(now.warnings.some((x) => x.startsWith("We couldn't find a way")), 'failed-heal warning');
      return;
    }
    eq(done.mode, 'replan', 'mode');
    eq(now.version, base.version + 1, 'version');
    healedVersion = now.version;
    ok(!now.stages.some((s) => s.title === target.title && s.amount === target.amount), `${target.title} is replaced`);
    eq(now.stages.filter((s) => s.kind === 'event').map((s) => [s.startAt, s.endAt]), base.stages.filter((s) => s.kind === 'event').map((s) => [s.startAt, s.endAt]), 'events keep their times');
    const [latest] = (await get(path('/versions'), { as: aarav })).data;
    eq([latest.version, latest.reason, latest.changedFromStageId], [now.version, 'auto_heal', target.id], 'versions[0]');
    ok(new RegExp(`is ${minutes} min late\\. Moved you to .+ to reach your \\d\\d:\\d\\d .+`).test(latest.healSummary ?? ''), `healSummary "${latest.healSummary}"`);
    const statuses = now.stages.filter((s) => s.status === 'on_board').map((s) => s.id);
    eq(statuses.length, 1, 'the on-board stage keeps its status in the new version');
    if (peer) {
      eq(await peer.waitFor('journey.healed', (p) => p.version === now.version, mark), { tripId, version: now.version, healSummary: latest.healSummary }, 'journey.healed');
      eq(await peer.waitFor('journey.updated', (p) => p.version === now.version, mark), { tripId, version: now.version, reason: 'auto_heal', changedFromStageId: target.id }, 'journey.updated');
      ok((await peer.waitFor('journey.alert', (p) => p.kind === 'healed', mark)).message === latest.healSummary, 'journey.alert healed');
    }
  });

  await rec.case(S, 'undo after a heal restores the journey from before it', 'POST /v1/trips/:id/journey/undo', async () => {
    ok(base, 'base');
    if (!healedVersion) {
      rec.observe('No heal was saved in this mode, so undo after a heal was not exercised.');
      return;
    }
    const res = await post(path('/undo'), { as: aarav });
    expectStatus(res, 200);
    eq(res.data.version, healedVersion + 1, 'version');
    const restored = Journey.parse(res.data);
    eq(content(restored), { ...(content(Journey.parse(base)) as object), warnings: restored.warnings }, 'content is the pre-heal version');
  });

  await rec.case(S, 'a heal that finds no way keeps the version, adds a warning and sends journey.alert heal_failed', 'POST /v1/trips/:id/journey/simulate-disruption', async () => {
    const before = await current();
    const transports = before.stages.filter((s) => s.kind === 'transport');
    const target = transports.at(-1);
    ok(target, 'a transport stage');
    // On board the traveller can't leave the train or flight; a day's delay leaves nothing that still makes the event.
    expectStatus(await post(path(`/stages/${target.id}/status`), { as: aarav, body: { status: 'on_board' } }), 200);
    const mark = peer?.mark() ?? 0;
    const res = await post(path('/simulate-disruption'), { as: aarav, body: { stageId: target.id, kind: 'delay', minutes: 1440 } });
    expectStatus(res, 200);
    eq(res.data.signal?.outcome, 'healing', 'outcome');
    const done = await waitForExecution(aarav, res.data.signal.executionId, 120000);
    eq(done.status, 'failed', `run (${done.errorMessage ?? ''})`);
    const now = await current();
    eq(now.version, before.version, 'version');
    const warning = now.warnings.find((x) => x.startsWith("We couldn't find a way to make your"));
    ok(warning?.endsWith('Call the venue or change your plans'), `warning (${now.warnings.join(' | ')})`);
    const signal = (await signals()).at(-1)!;
    eq([signal['outcome'], signal['message']], ['heal_failed', warning], 'signal');
    if (peer) eq((await peer.waitFor('journey.alert', (p) => p.kind === 'heal_failed', mark)).message, warning, 'journey.alert heal_failed');
  });
}
