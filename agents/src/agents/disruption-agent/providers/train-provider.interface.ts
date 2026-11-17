/**
 * Provider interface for Train, Metro, and Public Transit data.
 */

import { TransitType, TransportStatus } from '../types.js';

export interface ITrainTransportProvider {
  readonly providerName: string;
  isConfigured(): boolean;
  lookupTransport(
    serviceId: string,
    type: TransitType,
    origin?: string,
    destination?: string,
  ): Promise<TransportStatus>;
}
