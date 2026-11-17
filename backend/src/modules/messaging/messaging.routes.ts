import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { MessageBatchBody, MessageListQuery } from './messaging.schemas.js';
import { listMessages, postMessages, relayMessages } from './messaging.service.js';

export async function messagingRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/messages/batch', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    return postMessages(trip, currentUser(req).id, MessageBatchBody.parse(req.body).messages);
  });

  app.post('/relay/messages', async (req) => relayMessages(currentUser(req).id, MessageBatchBody.parse(req.body).messages));

  app.get('/trips/:id/messages', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    return listMessages(trip, currentUser(req).id, MessageListQuery.parse(req.query));
  });
}
