/**
 * Strike & Operational Disruption Monitoring Service.
 */

import {
  disruptionNewsProvider,
  DisruptionNewsProvider,
} from '../providers/disruption-news.provider.js';
import { StrikeDisruption } from '../types.js';

export class StrikeMonitorService {
  constructor(private readonly provider: DisruptionNewsProvider = disruptionNewsProvider) {}

  async getOperationalDisruptions(location?: string): Promise<StrikeDisruption[]> {
    return this.provider.queryDisruptions(location);
  }
}

export const strikeMonitorService = new StrikeMonitorService();
