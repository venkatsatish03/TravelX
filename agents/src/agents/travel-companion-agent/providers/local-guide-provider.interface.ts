import { ILocalGuide } from '../../../data/models/local-guide.types.js';
import {
  EtiquetteItem,
  TransitPassOption,
  LocalGuideAgentResult,
  SafetyAgentAdvisoryContext
} from '../../../shared/contracts/domain-payloads.schema.js';
import { SourceReference } from '../../../shared/contracts/agent-response.schema.js';

export type LocalGuideProviderErrorCode =
  | 'NOT_FOUND'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'MALFORMED_RESPONSE';

export interface LocalGuideProviderQuery {
  destinationId: string;
  destinationName?: string;
  countryCode?: string;
  preferredLanguage?: string;
  nowIso?: string;
}

export interface LocalGuideProviderResult {
  success: boolean;
  guide?: ILocalGuide;
  /**
   * Optional raw unvalidated payload used when an upstream feed supplies
   * partially corrupted records that must be quarantined per-item rather
   * than crashing the whole request.
   */
  rawGuidePayload?: unknown;
  providerName: string;
  sourceType: SourceReference['sourceType'];
  retrievedAt: string;
  freshnessSeconds?: number;
  sourceUrl?: string;
  errorCode?: LocalGuideProviderErrorCode;
  errorMessage?: string;
}

export interface SafetyHandoffFetchResult {
  success: boolean;
  advisory?: SafetyAgentAdvisoryContext;
  error?: string;
  sourceType: 'GOVERNMENT_FEED' | 'DATABASE_CACHE';
  provider: string;
  retrievedAt: string;
}

/**
 * Minimal typed boundary client for delegating safety/scam advisory requests
 * to the teammate-owned `safety_agent` (SRS-08) without duplicating safety logic.
 */
export interface ISafetyHandoffClient {
  getAdvisoryForDestination(destinationId: string, countryCode: string): Promise<SafetyHandoffFetchResult>;
}

/**
 * Provider abstraction for Local Guide knowledge retrieval (SRS-07 tools).
 * Keeps agent workflows independent of HTTP/vendor transport details and allows
 * deterministic simulation or replacement with live government/transit feeds.
 */
export interface ILocalGuideProvider {
  readonly providerName: string;

  fetchLocalGuide(query: LocalGuideProviderQuery): Promise<LocalGuideProviderResult>;

  getLocalCustoms?(query: LocalGuideProviderQuery): Promise<EtiquetteItem[]>;
  getVisitorRules?(query: LocalGuideProviderQuery): Promise<EtiquetteItem[]>;
  getTippingGuidance?(query: LocalGuideProviderQuery): Promise<LocalGuideAgentResult['tippingNorms'] | null>;
  getTransitPassOptions?(query: LocalGuideProviderQuery): Promise<{
    passOptions: TransitPassOption[];
    generalAdvice: string;
  } | null>;
  getCulturalPhrases?(query: LocalGuideProviderQuery): Promise<LocalGuideAgentResult['scenarioPhrases']>;
}
