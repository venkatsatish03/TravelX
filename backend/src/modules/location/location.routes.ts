import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { LocationBatchBody, TrailQuery } from './location.schemas.js';
import { lastLocations, syncLocations, trail } from './location.service.js';

export async function locationRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/locations/batch', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    return syncLocations(trip, currentUser(req).id, LocationBatchBody.parse(req.body).points);
  });

  app.get('/trips/:id/locations/last', async (req) => lastLocations(await findTrip(TripParams.parse(req.params).id), currentUser(req).id));

  app.get('/trips/:id/locations/trail', async (req) => trail(await findTrip(TripParams.parse(req.params).id), currentUser(req).id, TrailQuery.parse(req.query)));
}
