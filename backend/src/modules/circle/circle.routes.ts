import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { TripParams } from '../trips/trips.schemas.js';
import { assertTripMember, findTrip } from '../trips/trips.service.js';
import { InviteBody, JoinBody, MemberParams } from './circle.schemas.js';
import { circleFor, inviteToCircle, joinCircle, removeFromCircle } from './circle.service.js';

export async function circleRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/circle', async (req, reply) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    const { member, created } = await inviteToCircle(trip, currentUser(req).id, InviteBody.parse(req.body));
    reply.code(created ? 201 : 200);
    return member;
  });

  app.post('/circle/join', async (req) => joinCircle(currentUser(req).id, JoinBody.parse(req.body).inviteCode));

  app.get('/trips/:id/circle', async (req) => {
    const trip = await findTrip(TripParams.parse(req.params).id);
    const viewerId = currentUser(req).id;
    return circleFor(trip, viewerId, await assertTripMember(trip, viewerId));
  });

  app.delete('/trips/:id/circle/:memberId', async (req) => {
    const { id, memberId } = MemberParams.parse(req.params);
    return removeFromCircle(await findTrip(id), currentUser(req).id, memberId);
  });
}
