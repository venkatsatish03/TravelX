import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeTotals, Journey, validateJourney } from '../../../shared/contracts/journey.js';
import { expectStatus, get, post } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { waitForExecution, type World } from '../world.js';
import { traceStages } from './plan.js';
import { nowMs } from '../../../shared/clock.js';

const S = 'Flow 1b · Voice to trip' as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const SAMPLE_PATH = join(import.meta.dirname, '../../../../docs/reference/SAMPLE-JOURNEY.json');

function istDay(offset: number): string {
  return new Date(nowMs() + 5.5 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
}

function spoken(day: string): string {
  return `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

export async function voiceFlow(w: World): Promise<void> {
  const { aarav } = w.actors;
  const [first, second] = [istDay(1), istDay(2)];
  const message = `I have an interview in Bangalore at 12:00 on ${spoken(first)}, then a conference in Navi Mumbai at 10:00 on ${spoken(second)}`;
  const correlationId = `e2e-voice-${w.runId}`;
  let tripId = '';
  let executionId = '';

  await rec.case(S, 'a message without a tripId makes a draft trip from Aarav’s home city (Hyderabad)', 'POST /v1/agent/messages', async () => {
    const res = await post('/v1/agent/messages', { as: aarav, body: { message }, headers: { 'x-correlation-id': correlationId } });
    expectStatus(res, 202);
    ({ tripId, executionId } = res.data);
    w.voice.tripId = tripId;
    ok(tripId && executionId, 'tripId and executionId');
    const again = await post('/v1/agent/messages', { as: aarav, body: { message }, headers: { 'x-correlation-id': correlationId } });
    eq([again.data.tripId, again.data.executionId], [tripId, executionId], 'a repeat returns the same draft and run');
    const trip = await get(`/v1/trips/${tripId}`, { as: aarav });
    eq([trip.data.origin.label, trip.data.origin.city], ['Hyderabad', 'Hyderabad'], 'origin is the home city');
  });

  await rec.case(S, 'the run geocodes both events onto the trip and saves a two-event journey that traces to tool results', 'GET /v1/trips/:id/journey', async () => {
    const done = await waitForExecution(aarav, executionId, 240000);
    eq(done.status, 'completed', `status (${done.errorMessage ?? done.question ?? ''})`);
    const trip = await get(`/v1/trips/${tripId}`, { as: aarav });
    eq(trip.data.events.map((e: any) => [e.label, e.at, e.placeText]), [
      ['Interview', `${first}T12:00:00+05:30`, 'Bangalore'],
      ['Conference', `${second}T10:00:00+05:30`, 'Navi Mumbai'],
    ], 'trip events');
    eq([trip.data.status, trip.data.kind, trip.data.currentJourneyVersion], ['planning', 'time_critical', 1], 'trip state');
    const res = await get(`/v1/trips/${tripId}/journey`, { as: aarav });
    expectStatus(res, 200);
    const journey = Journey.parse(res.data);
    eq(validateJourney(journey, { events: trip.data.events }).errors, [], 'journey check');
    const events = journey.stages.filter((s) => s.kind === 'event');
    eq(events.map((s) => [s.locked, s.event?.at]), [[true, `${first}T12:00:00+05:30`], [true, `${second}T10:00:00+05:30`]], 'two locked events at their times');
    eq(journey.totals, computeTotals(journey.stages, journey.travellers), 'totals');
    eq(journey.totals.headline, 'person', 'solo headline');
    ok(journey.stages.filter((s) => s.kind === 'transport').length >= 2, 'a transport stage for each hop');
    ok(journey.stages.filter((s) => s.kind === 'commute').every((s) => s.valueState !== 'quote'), 'commutes are never quotes');
    eq(await traceStages(w, correlationId, journey.stages), [], 'stages without a matching tool result');
    if (w.mode === 'live' || w.mode === 'record-live') writeFileSync(SAMPLE_PATH, `${JSON.stringify({ generatedAt: new Date().toISOString(), message, origin: 'Hyderabad', trip: { title: trip.data.title, travellers: trip.data.travellers, events: trip.data.events }, journey }, null, 2)}\n`);
  });
}
