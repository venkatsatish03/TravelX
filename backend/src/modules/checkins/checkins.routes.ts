import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { CheckInBody, CheckInListQuery, CheckInParams } from './checkins.schemas.js';
import { createCheckIn, listCheckIns, markSeen } from './checkins.service.js';

export async function checkinsRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/checkins', async (req, reply) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    const { checkIn, created } = await createCheckIn(trip, currentUser(req).id, CheckInBody.parse(req.body));
    reply.code(created ? 201 : 200);
    return checkIn;
  });

  app.post('/trips/:id/checkins/:checkinId/seen', async (req) => {
    const { id, checkinId } = CheckInParams.parse(req.params);
    return markSeen(await findTrip(id), currentUser(req).id, checkinId);
  });

  app.get('/trips/:id/checkins', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    return listCheckIns(trip, currentUser(req).id, CheckInListQuery.parse(req.query).limit);
  });
}
