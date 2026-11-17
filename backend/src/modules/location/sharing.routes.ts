import type { FastifyInstance } from 'fastify';
import { LocationSharingBody, SharedPointInput } from '../../shared/contracts/location-sharing.js';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { readSharing, setSharing, shareLatest } from './sharing.service.js';

export async function sharingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trips/:id/location-sharing', async (req) => readSharing(await findTrip(TripParams.parse(req.params).id), currentUser(req).id));

  app.put('/trips/:id/location-sharing', async (req) =>
    setSharing(await findTrip(TripParams.parse(req.params).id), currentUser(req).id, LocationSharingBody.parse(req.body).enabled),
  );

  app.post('/trips/:id/location-sharing/point', async (req) =>
    shareLatest(await findTrip(TripParams.parse(req.params).id), currentUser(req).id, SharedPointInput.parse(req.body)),
  );
}
