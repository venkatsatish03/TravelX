import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../../shared/contracts/errors.js';
import { searchTransport } from '../../providers/index.js';
import { DeleteTripBody, OptionsParams, TripParams } from './trips.schemas.js';
import { completeTrip, deleteDrafts, deleteTrip, deletionInfo, leaveTrip, restoreTrip, travelMap, undoCompleteTrip } from './trips.lifecycle.js';
import { assertTraveller, assertTripMember, findTrip, listTripsForUser, tripDetail, travelQueryFor } from './trips.service.js';

function userId(req: FastifyRequest): string {
  if (!req.user) throw new AppError('UNAUTHENTICATED', 'Not signed in');
  return req.user.id;
}

async function memberTrip(req: FastifyRequest, id: string) {
  const trip = await findTrip(id);
  await assertTripMember(trip, userId(req));
  return trip;
}

async function travellerTrip(req: FastifyRequest, id: string) {
  const trip = await findTrip(id);
  await assertTraveller(trip, userId(req));
  return trip;
}

export async function tripsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trips', async (req) => listTripsForUser(userId(req)));

  app.get('/trips/:id', async (req) => {
    const trip = await memberTrip(req, TripParams.parse(req.params).id);
    const isOwner = String(trip.ownerId) === userId(req);
    return { ...tripDetail(trip), isOwner, ...(isOwner ? { deletion: await deletionInfo(trip) } : {}) };
  });

  app.post('/trips/:id/complete', async (req) => completeTrip(TripParams.parse(req.params).id, userId(req)));
  app.delete('/trips/:id/complete', async (req) => undoCompleteTrip(TripParams.parse(req.params).id, userId(req)));
  app.get('/me/travel-map', async (req) => travelMap(userId(req)));

  // Static route: wins over DELETE /trips/:id.
  app.delete('/trips/drafts', async (req) => deleteDrafts(userId(req)));
  app.delete('/trips/:id', async (req) => {
    const body = DeleteTripBody.parse(req.body ?? {});
    return deleteTrip(TripParams.parse(req.params).id, userId(req), body);
  });
  app.post('/trips/:id/restore', async (req) => restoreTrip(TripParams.parse(req.params).id, userId(req)));
  app.post('/trips/:id/leave', async (req) => leaveTrip(TripParams.parse(req.params).id, userId(req)));

  // Deprecated: searches the trip's origin → first destination. The app uses /journey/stages/:stageId/options.
  app.get('/trips/:id/options/:mode', async (req, reply) => {
    reply.header('deprecation', 'true').header('link', '</v1/trips/{id}/journey/stages/{stageId}/options>; rel="successor-version"');
    const { id, mode } = OptionsParams.parse(req.params);
    const trip = await travellerTrip(req, id);
    return searchTransport(travelQueryFor(trip), mode);
  });
}
