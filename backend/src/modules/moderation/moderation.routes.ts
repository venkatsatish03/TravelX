import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { CommunityParams } from '../community/community.schemas.js';
import { reportCommunityTrip } from './moderation.report.js';
import { ReportBody } from './moderation.schemas.js';

export async function moderationRoutes(app: FastifyInstance): Promise<void> {
  app.post('/community/:cid/report', async (req) => {
    const { cid } = CommunityParams.parse(req.params);
    return reportCommunityTrip(cid, currentUser(req).id, ReportBody.parse(req.body).reason);
  });
}
