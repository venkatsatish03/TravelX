import type { FastifyInstance, FastifyRequest } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { deprecated } from '../booking/booking.routes.js';
import { ApprovalParams, CreateApprovalBody, IdempotencyKey } from './approvals.schemas.js';
import { confirmApproval, createApproval, getApproval } from './approvals.service.js';

function optionalKey(req: FastifyRequest): string | undefined {
  const header = req.headers['idempotency-key'];
  const value = Array.isArray(header) ? header[0] : header;
  return value === undefined ? undefined : IdempotencyKey.parse(value);
}

const SUCCESSOR = '/v1/trips/{id}/journey/stages/{stageId}/booking';

/** Deprecated: the app books journey stages directly, with no approvals step. These keep working. */
export async function approvalsRoutes(app: FastifyInstance): Promise<void> {
  app.post('/approvals', async (req, reply) => {
    deprecated(reply, SUCCESSOR);
    const { approval, created } = await createApproval(currentUser(req).id, CreateApprovalBody.parse(req.body), optionalKey(req));
    reply.code(created ? 201 : 200);
    return approval;
  });

  app.post('/approvals/:id/confirm', async (req, reply) => {
    deprecated(reply, SUCCESSOR);
    return confirmApproval(currentUser(req).id, ApprovalParams.parse(req.params).id);
  });

  app.get('/approvals/:id', async (req, reply) => {
    deprecated(reply, SUCCESSOR);
    return getApproval(currentUser(req).id, ApprovalParams.parse(req.params).id);
  });
}
