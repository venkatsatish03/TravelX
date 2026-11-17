import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { assertTraveller, assertTripMember, findTrip } from '../trips/trips.service.js';
import { listVersions, removeExtra, requestAlternative, requestStageRemoval, selectStageAlternative, setStageStatus, undoJourney } from './journey.actions.js';
import { SETTABLE_STAGE_STATUSES } from './journey.model.js';
import { currentJourneyWithStatus, journeyFor } from './journey.service.js';
import { stageOptions } from './journey.options.js';

const StageParams = TripParams.extend({ stageId: z.string().min(1).max(100) });
const ExtraParams = StageParams.extend({ extraId: z.string().min(1).max(100) });
export const AlternativeBody = z.object({ hint: z.string().trim().max(200).optional() }).strict();
export const SelectAlternativeBody = z.object({ alternativeId: z.string().min(1) }).strict();
export const StageStatusBody = z.object({ status: z.enum(SETTABLE_STAGE_STATUSES) }).strict();

export async function journeyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trips/:id/journey', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    const role = await assertTripMember(trip, currentUser(req).id);
    const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
    return journeyFor(journey, role, statuses, booked);
  });

  app.post('/trips/:id/journey/stages/:stageId/status', async (req) => {
    const { id, stageId } = StageParams.parse(req.params);
    const userId = currentUser(req).id;
    // Who may do it is checked before the body, as on every trip route.
    await assertTraveller(await findTrip(id), userId);
    const { status } = StageStatusBody.parse(req.body ?? {});
    return setStageStatus(userId, id, stageId, status);
  });

  app.get('/trips/:id/journey/stages/:stageId/options', async (req) => {
    const { id, stageId } = StageParams.parse(req.params);
    return stageOptions(currentUser(req).id, req.correlationId, id, stageId);
  });

  app.get('/trips/:id/journey/versions', async (req) => listVersions(currentUser(req).id, TripParams.parse(req.params).id));

  app.post('/trips/:id/journey/stages/:stageId/alternative', async (req, reply) => {
    const { id, stageId } = StageParams.parse(req.params);
    const { hint } = AlternativeBody.parse(req.body ?? {});
    const queued = await requestAlternative(currentUser(req).id, req.correlationId, id, stageId, hint || undefined);
    reply.code(202);
    return queued;
  });

  app.post('/trips/:id/journey/stages/:stageId/select', async (req) => {
    const { id, stageId } = StageParams.parse(req.params);
    const { alternativeId } = SelectAlternativeBody.parse(req.body ?? {});
    return selectStageAlternative(currentUser(req).id, id, stageId, alternativeId);
  });

  app.delete('/trips/:id/journey/stages/:stageId', async (req, reply) => {
    const { id, stageId } = StageParams.parse(req.params);
    const queued = await requestStageRemoval(currentUser(req).id, req.correlationId, id, stageId);
    reply.code(202);
    return queued;
  });

  app.delete('/trips/:id/journey/stages/:stageId/extras/:extraId', async (req) => {
    const { id, stageId, extraId } = ExtraParams.parse(req.params);
    return removeExtra(currentUser(req).id, id, stageId, extraId);
  });

  app.post('/trips/:id/journey/undo', async (req) => undoJourney(currentUser(req).id, TripParams.parse(req.params).id));
}
