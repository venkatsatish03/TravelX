import type { FastifyInstance, FastifyRequest } from 'fastify';
import { IdempotencyKey } from '../approvals/approvals.schemas.js';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { findTrip } from '../trips/trips.service.js';
import { cloneCommunityTrip } from './community.clone.js';
import { CloneBody, CommunityParams, CommunityPatch, PublishBody, SearchQuery } from './community.schemas.js';
import {
  detailOf,
  followCommunityTrip,
  myFollows,
  patchCommunityTrip,
  publishCommunityTrip,
  publishDraft,
  searchCommunity,
  unfollowCommunityTrip,
  viewableCommunityTrip,
} from './community.service.js';

function idempotencyKey(req: FastifyRequest): string | undefined {
  const header = req.headers['idempotency-key'];
  const value = Array.isArray(header) ? header[0] : header;
  return value ? IdempotencyKey.parse(value) : undefined;
}

export async function communityRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/publish-draft', async (req) => publishDraft(await findTrip(TripParams.parse(req.params).id), currentUser(req).id));

  app.get('/community/search', async (req) => searchCommunity(currentUser(req).id, SearchQuery.parse(req.query)));

  app.get('/community/:cid', async (req) => {
    const userId = currentUser(req).id;
    return detailOf(await viewableCommunityTrip(CommunityParams.parse(req.params).cid, userId), userId);
  });

  app.patch('/community/:cid', async (req) => patchCommunityTrip(CommunityParams.parse(req.params).cid, currentUser(req).id, CommunityPatch.parse(req.body)));

  app.post('/community/:cid/publish', async (req) => publishCommunityTrip(CommunityParams.parse(req.params).cid, currentUser(req).id, PublishBody.parse(req.body ?? {})));

  app.post('/community/:cid/follow', async (req) => followCommunityTrip(CommunityParams.parse(req.params).cid, currentUser(req).id));

  app.delete('/community/:cid/follow', async (req) => unfollowCommunityTrip(CommunityParams.parse(req.params).cid, currentUser(req).id));

  app.post('/community/:cid/clone', async (req, reply) => {
    const { cid } = CommunityParams.parse(req.params);
    const result = await cloneCommunityTrip(cid, currentUser(req).id, req.correlationId, idempotencyKey(req), CloneBody.parse(req.body));
    reply.code(202);
    return result;
  });

  app.get('/me/follows', async (req) => myFollows(currentUser(req).id));
}
