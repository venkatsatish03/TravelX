import { Types } from 'mongoose';
import { computeTotals, Journey, type Stage } from '../../../shared/contracts/journey.js';
import { del, expectStatus, get, post } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { waitForExecution, type World } from '../world.js';
import { traceStages } from './plan.js';

const S = 'Flow 1c · Change the journey' as const;

function content(journey: Journey): Omit<Journey, 'version'> {
  const { version: _version, ...rest } = journey;
  return rest;
}

function same(a: Stage, b: Stage | undefined): boolean {
  return Boolean(b) && a.id === b!.id && a.kind === b!.kind && a.startAt === b!.startAt && a.endAt === b!.endAt && a.amount === b!.amount && JSON.stringify([a.from, a.to]) === JSON.stringify([b!.from, b!.to]);
}

const hasBreak = (s: Stage) => s.extras.some((e) => e.kind === 'break');

export async function journeyChangesFlow(w: World): Promise<void> {
  const { aarav } = w.actors;
  const tripId = w.voice.tripId;
  const path = (rest: string) => `/v1/trips/${tripId}/journey${rest}`;
  const current = async () => Journey.parse((await get(path(''), { as: aarav })).data);
  const agentRuns = () => w.db.collection('agentExecutions').countDocuments({ tripId: new Types.ObjectId(tripId) });
  const peer = w.peers.aarav;
  let v1: Journey | null = null;
  let v2: Journey | null = null;
  let v3: Journey | null = null;

  await rec.case(S, 'the two-event journey from the voice flow is version 1 with a snack break on a long ride', 'GET /v1/trips/:id/journey', async () => {
    ok(tripId, 'the voice flow made a trip');
    v1 = await current();
    eq(v1.version, 1, 'version');
    eq(v1.stages.filter((s) => s.kind === 'event').length, 2, 'events');
    ok(v1.stages.some(hasBreak), 'a stage with a break extra');
    if (peer) {
      const joined = await peer.join({ tripId });
      ok(joined.ok, `Aarav joins the trip room (${joined.code ?? ''})`);
    }
  });

  await rec.case(S, 'alternative on a transport stage: 202, everything up to the previous event stays, and every new stage traces to a tool result', 'POST /v1/trips/:id/journey/stages/:stageId/alternative', async () => {
    ok(v1, 'v1');
    const base: Journey = v1;
    const transports = base.stages.filter((s) => s.kind === 'transport');
    const target = transports.filter((s) => !hasBreak(s)).at(-1) ?? transports.at(-1);
    ok(target, 'a transport stage');
    const mark = peer?.mark() ?? 0;
    const correlationId = `e2e-alt-${w.runId}`;
    const res = await post(path(`/stages/${target.id}/alternative`), { as: aarav, body: { hint: 'cheaper' }, headers: { 'x-correlation-id': correlationId } });
    expectStatus(res, 202);
    eq(Object.keys(res.data), ['executionId'], 'response');
    const done = await waitForExecution(aarav, res.data.executionId, 120000);
    eq([done.status, done.mode], ['completed', 'replan'], `run (${done.errorMessage ?? ''})`);
    v2 = await current();
    eq(v2.version, 2, 'version');
    const at = base.stages.findIndex((s) => s.id === target.id);
    const frozen = base.stages.slice(0, base.stages.slice(0, at).map((s) => s.kind).lastIndexOf('event') + 1);
    eq(frozen.filter((s, i) => !same(s, v2!.stages[i])).map((s) => s.id), [], 'stages up to the last event before the changed one that moved');
    ok(!v2.stages.some((s) => s.title === target.title && s.amount === target.amount), `${target.title} is replaced`);
    eq(v2.stages.filter((s) => s.kind === 'event').map((s) => [s.startAt, s.endAt, s.event?.place]), base.stages.filter((s) => s.kind === 'event').map((s) => [s.startAt, s.endAt, s.event?.place]), 'events keep their times and places');
    eq(v2.totals, computeTotals(v2.stages, v2.travellers), 'totals');
    const carried = new Set(base.stages.map((s) => `${s.id}|${s.title}|${s.amount}`));
    eq(await traceStages(w, correlationId, v2.stages.filter((s) => !carried.has(`${s.id}|${s.title}|${s.amount}`))), [], 'new stages without a matching tool result');
    if (peer) eq(await peer.waitFor('journey.updated', (p) => p.tripId === tripId && p.version === 2, mark), { tripId, version: 2, reason: 'alternative', changedFromStageId: target.id }, 'journey.updated');
  });

  await rec.case(S, 'remove a snack break: the extra goes, totals are recomputed, and no agent runs', 'DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId', async () => {
    ok(v2, 'v2');
    const before: Journey = v2;
    const stage = before.stages.find(hasBreak);
    ok(stage, 'v2 still has a snack break');
    const extra = stage.extras.find((e) => e.kind === 'break')!;
    const runs = await agentRuns();
    const mark = peer?.mark() ?? 0;
    const res = await del(path(`/stages/${stage.id}/extras/${extra.id}`), { as: aarav });
    expectStatus(res, 200);
    v3 = Journey.parse(res.data);
    eq(v3.version, 3, 'version');
    eq(v3.stages.find((s) => s.id === stage.id)?.extras.map((e) => e.id), stage.extras.filter((e) => e.id !== extra.id).map((e) => e.id), 'extras left');
    eq(v3.totals, computeTotals(v3.stages, v3.travellers), 'totals');
    eq(v3.totals.perPerson, (before.totals.perPerson ?? 0) - (extra.amount ?? 0), 'per person drops by the snack');
    eq(await agentRuns(), runs, 'agent runs');
    expectStatus(await del(path(`/stages/${stage.id}/extras/${extra.id}`), { as: aarav }), 404, 'STAGE_NOT_FOUND');
    if (peer) eq(await peer.waitFor('journey.updated', (p) => p.tripId === tripId && p.version === 3, mark), { tripId, version: 3, reason: 'remove', changedFromStageId: stage.id }, 'journey.updated');
  });

  await rec.case(S, 'undo gives v4 = v2, undo again gives v5 = v1, then NOTHING_TO_UNDO', 'POST /v1/trips/:id/journey/undo', async () => {
    ok(v1 && v2 && v3, 'v1, v2 and v3');
    const mark = peer?.mark() ?? 0;
    const v4 = await post(path('/undo'), { as: aarav });
    expectStatus(v4, 200);
    eq(v4.data.version, 4, 'version');
    eq(content(Journey.parse(v4.data)), content(v2), 'v4 is v2');
    const v5 = await post(path('/undo'), { as: aarav });
    expectStatus(v5, 200);
    eq(v5.data.version, 5, 'version');
    eq(content(Journey.parse(v5.data)), content(v1), 'v5 is v1');
    expectStatus(await post(path('/undo'), { as: aarav }), 409, 'NOTHING_TO_UNDO');
    eq((await current()).version, 5, 'the current version stays 5');
    if (peer) eq(await peer.waitFor('journey.updated', (p) => p.tripId === tripId && p.version === 5, mark), { tripId, version: 5, reason: 'undo' }, 'journey.updated');
  });

  await rec.case(S, 'the versions list is newest first with each reason and changed stage', 'GET /v1/trips/:id/journey/versions', async () => {
    const res = await get(path('/versions'), { as: aarav });
    expectStatus(res, 200);
    eq(res.data.map((v: any) => [v.version, v.reason]), [[5, 'undo'], [4, 'undo'], [3, 'remove'], [2, 'alternative'], [1, 'plan']], 'versions');
    ok(res.data[2].changedFromStageId && res.data[3].changedFromStageId, 'remove and alternative name their stage');
    eq([res.data[0].changedFromStageId, res.data[1].changedFromStageId, res.data[4].changedFromStageId], [null, null, null], 'undo and plan name none');
  });

  await rec.case(S, 'locked and unknown stages: 409 STAGE_LOCKED for an event, 404 STAGE_NOT_FOUND for an unknown id', 'DELETE /v1/trips/:id/journey/stages/:stageId', async () => {
    const event = (await current()).stages.find((s) => s.kind === 'event')!;
    expectStatus(await del(path(`/stages/${event.id}`), { as: aarav }), 409, 'STAGE_LOCKED');
    expectStatus(await post(path(`/stages/${event.id}/alternative`), { as: aarav, body: {} }), 409, 'STAGE_LOCKED');
    expectStatus(await del(path('/stages/no-such-stage'), { as: aarav }), 404, 'STAGE_NOT_FOUND');
  });

  await rec.case(S, 'an alternative the agent cannot find fails with the reason over the socket and leaves the version as it was', 'POST /v1/trips/:id/journey/stages/:stageId/alternative', async () => {
    const before = await current();
    const target = before.stages.find((s) => s.kind === 'transport');
    ok(target, 'a transport stage');
    const mark = peer?.mark() ?? 0;
    const res = await post(path(`/stages/${target.id}/alternative`), { as: aarav, body: {} });
    expectStatus(res, 202);
    const done = await waitForExecution(aarav, res.data.executionId, 120000);
    if (done.status === 'completed') {
      rec.observe(`An alternative for ${target.title} was found in this mode, so the failed-replan check was not exercised end to end.`);
      eq((await current()).version, before.version + 1, 'version');
      return;
    }
    eq(done.status, 'failed', 'status');
    ok(/^AI_SERVICE_FAILED: .+: /.test(done.errorMessage ?? ''), `errorMessage carries the agent's reason (${done.errorMessage})`);
    eq(content(await current()), content(before), 'journey unchanged');
    eq((await current()).version, before.version, 'version');
    if (peer) eq((await peer.waitFor('agent.execution.updated', (p) => p.executionId === res.data.executionId && p.status === 'failed', mark)).message, done.errorMessage, 'socket message');
    const after = await post(path('/undo'), { as: aarav });
    expectStatus(after, 409, 'NOTHING_TO_UNDO');
  });
}
