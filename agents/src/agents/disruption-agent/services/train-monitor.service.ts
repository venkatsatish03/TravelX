/**
 * Train and Public Transit Monitoring Service.
 */

import { getLogger } from '../../../core/logger.js';
import {
  trainTransportProvider,
  TrainTransportProvider,
} from '../providers/train-transport.provider.js';
import {
  disruptionRepository,
  DisruptionRepository,
} from '../repositories/disruption.repository.js';
import { TransitType, TransportStatus } from '../types.js';
import { DelayCalculator } from '../utils/delay-calculator.js';

const logger = getLogger('TrainMonitorService');

export class TrainMonitorService {
  constructor(
    private readonly provider: TrainTransportProvider = trainTransportProvider,
    private readonly repo: DisruptionRepository = disruptionRepository,
  ) {}

  async lookupTransport(
    serviceId: string,
    type: TransitType = 'train',
    origin?: string,
    destination?: string,
  ): Promise<TransportStatus> {
    const transit = await this.provider.lookupTransport(serviceId, type, origin, destination);

    if (transit.scheduledDeparture && (transit.actualDeparture || transit.estimatedDeparture)) {
      const delay = DelayCalculator.calculateDelayMinutes(
        transit.scheduledDeparture,
        transit.actualDeparture || transit.estimatedDeparture || undefined,
      );
      transit.delayMinutes = delay;
      if (delay >= 10 && transit.status === 'ON_TIME') {
        transit.status = 'DELAYED';
      }
    } else if (
      transit.status === 'UNKNOWN' &&
      (transit.sourceMetadata.status === 'unavailable' ||
        transit.sourceMetadata.liveProviderStatus === 'unavailable')
    ) {
      transit.delayMinutes = null;
    }

    if (transit.status !== 'UNKNOWN') {
      this.repo
        .save({
          _id: `TRANSIT-${transit.transportType}-${transit.serviceId}`,
          type: transit.transportType,
          identifier: transit.serviceId,
          location: `${transit.originStation}->${transit.destinationStation}`,
          status: transit.status,
          details: transit as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .catch(err => logger.debug(`Failed to save transit record: ${(err as Error).message}`));
    }

    return transit;
  }
}

export const trainMonitorService = new TrainMonitorService();
