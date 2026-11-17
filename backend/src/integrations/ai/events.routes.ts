import type { FastifyInstance } from 'fastify';
import { AgentEvent } from '../../shared/contracts/agent.js';
import { AppError } from '../../shared/contracts/errors.js';
import { bearerToken } from '../../shared/http.js';
import { AgentExecution } from '../../shared/models.js';
import { emitToTrip } from '../../shared/sockets.js';
import { verifyToolToken } from './tokens.js';
import { now as clockNow } from '../../shared/clock.js';

const OPEN_STATUSES = new Set(['queued', 'running', 'awaiting_approval', 'awaiting_input']);

export async function eventsRoutes(app: FastifyInstance): Promise<void> {
  app.post('/agent-events', async (req) => {
    const claims = verifyToolToken(bearerToken(req));
    const event = AgentEvent.parse(req.body);
    if (event.requestId !== claims.requestId) {
      throw new AppError('TOOL_SCOPE_DENIED', 'Event requestId does not match the tool token');
    }

    const execution = await AgentExecution.findOne({ requestId: event.requestId }).exec();
    if (!execution) throw new AppError('NOT_FOUND', `No execution for request '${event.requestId}'`);

    const agent = event.agent ?? execution.agent;
    execution.steps.push({
      stepIndex: execution.steps.length,
      kind: 'decision',
      label: event.step,
      agent,
      durationMs: event.durationMs ?? 0,
      sources: event.sources ?? [],
      startedAt: clockNow(),
    });
    if (OPEN_STATUSES.has(execution.status)) {
      execution.status = event.status === 'needs_input' ? 'awaiting_input' : 'running';
    }
    await execution.save();

    emitToTrip(claims.tripId, 'agent.execution.updated', {
      executionId: String(execution._id),
      tripId: claims.tripId,
      status: execution.status,
      agent,
      step: event.step,
      message: event.message,
    });
    return { ok: true };
  });
}
