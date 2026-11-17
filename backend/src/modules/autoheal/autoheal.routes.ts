import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { currentUser } from '../../shared/http.js';
import { currentJourneyWithStatus } from '../journey/journey.service.js';
import { TripParams } from '../trips/trips.schemas.js';
import { assertTraveller, findTrip, tripKey } from '../trips/trips.service.js';
import { SIGNAL_KINDS } from './autoheal.model.js';
import { assertDemoTools, raiseSignal, signalView } from './autoheal.service.js';

export const SimulateBody = z
  .object({
    stageId: z.string().min(1).max(100),
    kind: z.enum(SIGNAL_KINDS),
    minutes: z.number().int().min(0).max(1440).optional(),
  })
  .strict();

export async function autohealRoutes(app: FastifyInstance): Promise<void> {
  /** The demo button: a made-up disruption that goes through the same impact check and heal as a real one. DEMO_TOOLS=1 only. */
  app.post('/trips/:id/journey/simulate-disruption', async (req) => {
    const { id } = TripParams.parse(req.params);
    const userId = currentUser(req).id;
    const trip = await findTrip(id);
    await assertTraveller(trip, userId);
    assertDemoTools(config.DEMO_TOOLS);
    const body = SimulateBody.parse(req.body ?? {});
    const { journey } = await currentJourneyWithStatus(trip);
    if (!journey.stages.some((s) => s.id === body.stageId)) throw new AppError('STAGE_NOT_FOUND', `No stage '${body.stageId}' in journey version ${journey.version}`);
    const result = await raiseSignal(trip, { stageId: body.stageId, kind: body.kind, minutes: body.minutes, source: 'simulated', userId });
    if (!result) return { duplicate: true, signal: null };
    return { duplicate: false, waiting: result.status === 'busy', signal: result.signal ? signalView(result.signal, tripKey(trip)) : null };
  });
}
