import { istDate } from '../../providers/live/ist.js';
import { toolHandlers } from '../../providers/tools.js';
import { AppError } from '../../shared/contracts/errors.js';
import { toolSchemas, type ToolOutput } from '../../shared/contracts/tools.js';
import { assertTraveller, findTrip, tripKey } from '../trips/trips.service.js';
import { currentJourney } from './journey.service.js';

const PICKER_MODES = new Set(['train', 'flight', 'bus']);

export type StageOptions = ToolOutput<'search_transport'> & { stageId: string; mode: 'train' | 'flight' | 'bus'; date: string };

/**
 * The picker for one transport stage: search_transport for the stage's own from, to, date (IST) and mode. Provider
 * answers are cached and every live call takes quota (providers/live/cache.ts), so opening the picker again is free.
 */
export async function stageOptions(userId: string, correlationId: string, tripId: string, stageId: string): Promise<StageOptions> {
  const trip = await findTrip(tripId);
  await assertTraveller(trip, userId);
  const journey = await currentJourney(trip);
  const stage = journey.stages.find((s) => s.id === stageId);
  if (!stage) throw new AppError('STAGE_NOT_FOUND', `No stage '${stageId}' in journey version ${journey.version}`);
  const mode = stage.mode;
  if (stage.kind !== 'transport' || !mode || !PICKER_MODES.has(mode) || !stage.from || !stage.to) {
    throw new AppError('INVALID_SELECTION', `Stage '${stageId}' has no options to pick from: only train, flight and bus stages do`, { stageId, kind: stage.kind, ...(mode ? { mode } : {}) });
  }
  const pickerMode = mode as StageOptions['mode'];
  const key = tripKey(trip);
  const date = istDate(stage.startAt);
  const input = toolSchemas.search_transport.input.parse({ tripId: key, from: stage.from, to: stage.to, date, mode: pickerMode });
  try {
    const result = toolSchemas.search_transport.output.parse(await toolHandlers.search_transport(input, { userId, tripId: key, correlationId }));
    return { stageId, mode: pickerMode, date, ...result };
  } catch (err) {
    // The stage's stations couldn't be placed (no town found, or the geocoder is down): an empty picker with the reason.
    if (!(err instanceof AppError) || !['VALIDATION_FAILED', 'PROVIDER_UNAVAILABLE'].includes(err.code)) throw err;
    const label = { train: 'Trains', flight: 'Flights', bus: 'Buses' }[pickerMode];
    return { stageId, mode: pickerMode, date, title: `${label} for ${stage.title}`, subtitle: `${stage.from.name} → ${stage.to.name} · ${date} · 0 options`, note: `Options for this stage can't be looked up right now: ${err.message}`, filters: [], cards: [] };
  }
}
