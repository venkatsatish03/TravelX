import type { FastifyInstance } from 'fastify';
import { TripCreateBody } from '../../shared/contracts/trip.js';
import { currentUser } from '../../shared/http.js';
import { createTrip, originFor } from './trips.service.js';

export async function tripCreateRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips', async (req, reply) => {
    const body = TripCreateBody.parse(req.body);
    const userId = currentUser(req).id;
    const created = await createTrip({ ...body, origin: await originFor(body.origin, userId) }, userId);
    reply.code(201);
    return created;
  });
}
