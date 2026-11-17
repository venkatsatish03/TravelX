import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/contracts/errors.js';
import { currentUser } from '../../shared/http.js';
import { IdempotencyKey } from '../approvals/approvals.schemas.js';
import { TripParams } from '../trips/trips.schemas.js';
import { assertTraveller, findTrip } from '../trips/trips.service.js';
import { BookingParams, CreateBookingBody, ReferenceBody } from './booking.schemas.js';
import { bookingsFor, createBooking, setReference } from './booking.service.js';
import { createStageBooking, setStageReference } from './booking.stages.js';

const StageParams = TripParams.extend({ stageId: z.string().min(1).max(100) });

function requiredKey(req: FastifyRequest): string {
  const header = req.headers['idempotency-key'];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header');
  return IdempotencyKey.parse(value);
}

/** Marks a route the app no longer uses (RFC 9745). It keeps working. */
export function deprecated(reply: FastifyReply, successor: string): void {
  reply.header('deprecation', 'true').header('link', `<${successor}>; rel="successor-version"`);
}

export async function bookingRoutes(app: FastifyInstance): Promise<void> {
  app.post('/trips/:id/journey/stages/:stageId/booking', async (req, reply) => {
    const { id, stageId } = StageParams.parse(req.params);
    const userId = currentUser(req).id;
    // Who may do it is checked before the header and body, as on every trip route.
    await assertTraveller(await findTrip(id), userId);
    const { booking, created } = await createStageBooking(userId, requiredKey(req), id, stageId);
    reply.code(created ? 201 : 200);
    return booking;
  });

  app.post('/trips/:id/journey/stages/:stageId/booking/reference', async (req) => {
    const { id, stageId } = StageParams.parse(req.params);
    const userId = currentUser(req).id;
    await assertTraveller(await findTrip(id), userId);
    const { reference } = ReferenceBody.parse(req.body ?? {});
    return setStageReference(userId, id, stageId, reference);
  });

  app.get('/trips/:id/bookings', async (req) => {
    return bookingsFor(await findTrip(TripParams.parse(req.params).id), currentUser(req).id);
  });

  // Deprecated: the approvals flow. The app books journey stages with the routes above.
  app.post('/bookings', async (req, reply) => {
    deprecated(reply, '/v1/trips/{id}/journey/stages/{stageId}/booking');
    const key = requiredKey(req);
    const { booking, created } = await createBooking(currentUser(req).id, key, CreateBookingBody.parse(req.body));
    reply.code(created ? 201 : 200);
    return booking;
  });

  app.post('/bookings/:id/reference', async (req, reply) => {
    deprecated(reply, '/v1/trips/{id}/journey/stages/{stageId}/booking/reference');
    const { reference } = ReferenceBody.parse(req.body);
    return setReference(currentUser(req).id, BookingParams.parse(req.params).id, reference);
  });
}
