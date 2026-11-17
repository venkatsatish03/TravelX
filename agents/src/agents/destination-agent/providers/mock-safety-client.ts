import { ISafetyAgentClient, SafetyFetchResult } from './safety-client.interface.js';
import { SafetyAgentAdvisoryContext, SafetyAdvisoryLevel } from '../../../shared/contracts/domain-payloads.schema.js';

export class MockSafetyAgentClient implements ISafetyAgentClient {
  private simulateFailure: boolean = false;
  private simulateTimeout: boolean = false;
  private simulateUnavailable: boolean = false;
  private simulateStale: boolean = false;
  private customAdvisories: Map<string, SafetyAgentAdvisoryContext> = new Map();

  constructor() {
    this.seedDefaultAdvisories();
  }

  private seedDefaultAdvisories(): void {
    // India (IN) - Level 1 Normal Standard Precautions
    this.customAdvisories.set('IN', {
      sourceAgent: 'safety_agent',
      countryCode: 'IN',
      status: 'AVAILABLE',
      advisoryLevel: 'LEVEL_1_NORMAL',
      isStale: false,
      officialSource: 'Ministry of External Affairs India',
      advisorySummary: 'Normal standard precautions apply across urban areas and commercial hubs.',
      retrievedAt: new Date().toISOString()
    });

    // France (FR) - Level 2 Increased Caution
    this.customAdvisories.set('FR', {
      sourceAgent: 'safety_agent',
      countryCode: 'FR',
      status: 'AVAILABLE',
      advisoryLevel: 'LEVEL_2_INCREASED_CAUTION',
      isStale: false,
      officialSource: 'US Department of State Travel Advisory',
      advisorySummary: 'Exercise increased caution in metropolitan transit centers due to potential demonstrations.',
      retrievedAt: new Date().toISOString()
    });

    // Egypt (EG) - Level 3 Reconsider Travel
    this.customAdvisories.set('EG', {
      sourceAgent: 'safety_agent',
      countryCode: 'EG',
      status: 'AVAILABLE',
      advisoryLevel: 'LEVEL_3_RECONSIDER',
      isStale: false,
      officialSource: 'UK Foreign, Commonwealth & Development Office',
      advisorySummary: 'Reconsider travel to border regions and specific desert territories due to security risks.',
      retrievedAt: new Date().toISOString()
    });

    // Afghanistan (AF) - Level 4 Do Not Travel (Must trigger hard exclusion)
    this.customAdvisories.set('AF', {
      sourceAgent: 'safety_agent',
      countryCode: 'AF',
      status: 'AVAILABLE',
      advisoryLevel: 'LEVEL_4_DO_NOT_TRAVEL',
      isStale: false,
      officialSource: 'US Department of State Travel Advisory',
      advisorySummary: 'Do not travel due to armed conflict, civil unrest, crime, and terrorism.',
      retrievedAt: new Date().toISOString()
    });
  }

  public setSimulateFailure(value: boolean): void {
    this.simulateFailure = value;
  }

  public setSimulateTimeout(value: boolean): void {
    this.simulateTimeout = value;
  }

  public setSimulateUnavailable(value: boolean): void {
    this.simulateUnavailable = value;
  }

  public setSimulateStale(value: boolean): void {
    this.simulateStale = value;
  }

  public setCountryAdvisory(countryCode: string, advisory: SafetyAgentAdvisoryContext): void {
    this.customAdvisories.set(countryCode.toUpperCase(), advisory);
  }

  public setCountryLevel(countryCode: string, level: SafetyAdvisoryLevel, summary?: string): void {
    this.customAdvisories.set(countryCode.toUpperCase(), {
      sourceAgent: 'safety_agent',
      countryCode: countryCode.toUpperCase(),
      status: 'AVAILABLE',
      advisoryLevel: level,
      isStale: false,
      officialSource: 'Official Safety Feed',
      advisorySummary: summary ?? `Advisory level ${level} issued by official foreign affairs agency.`,
      retrievedAt: new Date().toISOString()
    });
  }

  public async getAdvisoryForCountry(countryCode: string): Promise<SafetyFetchResult> {
    const code = countryCode.toUpperCase();
    const retrievedAt = new Date().toISOString();

    if (this.simulateTimeout) {
      return {
        success: false,
        sourceType: 'GOVERNMENT_FEED',
        provider: 'SafetyAgentIntegrationClient',
        error: 'Safety Agent connection timed out after 5000ms',
        retrievedAt
      };
    }

    if (this.simulateFailure) {
      return {
        success: false,
        advisory: {
          sourceAgent: 'safety_agent',
          countryCode: code,
          status: 'SERVICE_FAILURE',
          isStale: false,
          officialSource: 'Safety Agent Feed',
          advisorySummary: 'Safety Agent service temporarily unavailable. Upstream government feeds offline.',
          retrievedAt
        },
        sourceType: 'GOVERNMENT_FEED',
        provider: 'SafetyAgentIntegrationClient',
        error: 'Safety Agent upstream service returned 503 Service Unavailable',
        retrievedAt
      };
    }

    if (this.simulateUnavailable) {
      return {
        success: true,
        advisory: {
          sourceAgent: 'safety_agent',
          countryCode: code,
          status: 'UNAVAILABLE',
          isStale: false,
          officialSource: 'Safety Agent Registry',
          advisorySummary: `No active government safety advisory registered for country code ${code}.`,
          retrievedAt
        },
        sourceType: 'GOVERNMENT_FEED',
        provider: 'SafetyAgentIntegrationClient',
        retrievedAt
      };
    }

    const baseAdvisory = this.customAdvisories.get(code);
    if (!baseAdvisory) {
      return {
        success: true,
        advisory: {
          sourceAgent: 'safety_agent',
          countryCode: code,
          status: 'UNAVAILABLE',
          isStale: false,
          officialSource: 'Safety Agent Registry',
          advisorySummary: `No safety advisory found for country ${code}.`,
          retrievedAt
        },
        sourceType: 'GOVERNMENT_FEED',
        provider: 'SafetyAgentIntegrationClient',
        retrievedAt
      };
    }

    if (this.simulateStale) {
      // 48 hours ago
      const staleTime = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
      return {
        success: true,
        advisory: {
          ...baseAdvisory,
          status: 'STALE',
          isStale: true,
          retrievedAt: staleTime
        },
        sourceType: 'DATABASE_CACHE',
        provider: 'SafetyAgentIntegrationClient',
        retrievedAt: staleTime
      };
    }

    return {
      success: true,
      advisory: baseAdvisory,
      sourceType: 'GOVERNMENT_FEED',
      provider: 'SafetyAgentIntegrationClient',
      retrievedAt
    };
  }

  public async getAdvisoryForDestination(destinationId: string, countryCode: string): Promise<SafetyFetchResult> {
    // By default, country-level advisory applies; if destination-specific override exists, use it
    if (this.customAdvisories.has(destinationId)) {
      const adv = this.customAdvisories.get(destinationId)!;
      return {
        success: true,
        advisory: adv,
        sourceType: 'GOVERNMENT_FEED',
        provider: 'SafetyAgentIntegrationClient',
        retrievedAt: new Date().toISOString()
      };
    }
    return this.getAdvisoryForCountry(countryCode);
  }
}

