import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { matchesEtag, offlineBundle } from './sync.service.js';

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trips/:id/offline-bundle', async (req, reply) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    const { etag, bundle } = await offlineBundle(trip, currentUser(req).id);
    reply.header('etag', etag).header('cache-control', 'private, no-cache');
    const header = req.headers['if-none-match'];
    if (matchesEtag(Array.isArray(header) ? header.join(',') : header, etag)) return reply.code(304).send();
    return bundle;
  });
}
