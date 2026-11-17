import { SafetyAgentAdvisoryContext } from '../../../shared/contracts/domain-payloads.schema.js';

export interface SafetyFetchResult {
  success: boolean;
  advisory?: SafetyAgentAdvisoryContext;
  error?: string;
  sourceType: 'GOVERNMENT_FEED' | 'DATABASE_CACHE';
  provider: string;
  retrievedAt: string;
}

export interface ISafetyAgentClient {
  getAdvisoryForCountry(countryCode: string): Promise<SafetyFetchResult>;
  getAdvisoryForDestination(destinationId: string, countryCode: string): Promise<SafetyFetchResult>;
}

