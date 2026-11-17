import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { ExecutionParams, SendMessageBody } from './planning.schemas.js';
import { getExecution, sendMessage, startTripFromMessage } from './planning.service.js';

export async function planningRoutes(app: FastifyInstance): Promise<void> {
  app.post('/agent/messages', async (req, reply) => {
    const { tripId, message } = SendMessageBody.parse(req.body);
    const userId = currentUser(req).id;
    const queued = tripId ? await sendMessage(userId, req.correlationId, tripId, message) : await startTripFromMessage(userId, req.correlationId, message);
    reply.code(202);
    return queued;
  });

  app.get('/agent/executions/:id', async (req) => {
    const { id } = ExecutionParams.parse(req.params);
    return getExecution(id, currentUser(req).id);
  });
}
