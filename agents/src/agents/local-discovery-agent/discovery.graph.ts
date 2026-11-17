import { StateGraph, END, START, MemorySaver } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  DiscoveryAgentStateAnnotation,
  DiscoveryAgentState
} from './discovery.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import {
  IPlaceDiscoveryProvider,
  DiscoveredPlaceCandidate
} from './providers/place-discovery-provider.interface.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { repositoryContainer } from '../../data/container/container.js';
import { RsiEvaluator, DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { DiscoveryDomainValidator, DiscoveryValidationContext } from './discovery.evaluator.js';
import {
  applyDiscoveryHardConstraints,
  areLikelyPhysicalDuplicates,
  buildDiscoveryAgentResult,
  computePreliminaryScores,
  convertRepoPlaceToCandidate,
  deduplicatePhysicalVenues,
  extractDiscoveryIntent,
  filterCandidatesByDestination,
  resolveTravelerPreferences,
  selectDiversifiedFromPreliminary,
  validateDiscoveredCandidate,
  verifyPersonalizedSummaryGrounding
} from './discovery.helpers.js';
import { DiscoveryAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import {
  AgentResponse,
  AgentWarning,
  ExecutionStatus,
  SourceReference
} from '../../shared/contracts/agent-response.schema.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { IFeedback } from '../../data/models/feedback.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import { OwnershipError } from '../../shared/errors/agent.error.js';
import { PersonalizationService } from '../../runtime/personalization/personalization.service.js';
import { logger } from '../../shared/logger/logger.js';

export interface DiscoveryGraphDependencies {
  placeDiscoveryProvider: IPlaceDiscoveryProvider;
  aiProvider?: GeminiProvider;
  personalizationService?: PersonalizationService;
  domainValidators?: DomainValidator<DiscoveryAgentResult>[];
  maxIterations?: number;
  candidatePostProcessor?: (
    result: DiscoveryAgentResult,
    iteration: number,
    state: DiscoveryAgentState
  ) => DiscoveryAgentResult;
}

export function buildDiscoveryAgentGraph(deps: DiscoveryGraphDependencies) {
  const ai = deps.aiProvider ?? geminiProvider;
  const evaluator = new RsiEvaluator(ai, 0.85);
  const rsiController = new RsiLoopController(evaluator);
  const personalization = deps.personalizationService ?? new PersonalizationService(ai);

  const graph = new StateGraph(DiscoveryAgentStateAnnotation);

  // Node 1: Retrieve Context (Security boundaries, trip ownership, traveler profile, destination catalog)
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const userId = request.userId;
      const authOpts = { authContext: request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];

      if (request.authenticatedUserContext.userId !== userId) {
        const msg = `Unauthorized: authenticated user '${request.authenticatedUserContext.userId}' does not match request userId '${userId}'.`;
        return {
          userId,
          error: { code: 'OWNERSHIP_ACCESS_DENIED', message: msg },
          warnings: [{ code: 'OWNERSHIP_ACCESS_DENIED', message: msg, severity: 'CRITICAL' }]
        };
      }

      const metaUserId = request.metadata?.userId ?? request.metadata?.targetUserId;
      if (typeof metaUserId === 'string' && metaUserId !== userId) {
        const msg = `Cross-user identity override denied: metadata user '${metaUserId}' does not match authenticated user '${userId}'.`;
        return {
          userId,
          error: { code: 'OWNERSHIP_ACCESS_DENIED', message: msg },
          warnings: [{ code: 'OWNERSHIP_ACCESS_DENIED', message: msg, severity: 'CRITICAL' }]
        };
      }

      const reqTripId = request.tripId;
      const ctxTripId = request.relevantTripContext?.tripId;
      const metaTripId = typeof request.metadata?.tripId === 'string' ? request.metadata.tripId : undefined;

      if (reqTripId && ctxTripId && reqTripId !== ctxTripId) {
        const msg = `Conflicting trip identifiers: request.tripId '${reqTripId}' != relevantTripContext.tripId '${ctxTripId}'.`;
        return {
          userId,
          error: { code: 'TRIP_ID_MISMATCH', message: msg },
          warnings: [{ code: 'TRIP_ID_MISMATCH', message: msg, severity: 'CRITICAL' }]
        };
      }

      const activeTripId = reqTripId ?? ctxTripId ?? metaTripId;
      if (metaTripId && activeTripId && metaTripId !== activeTripId) {
        const msg = `Cross-trip override denied: metadata.tripId '${metaTripId}' does not match '${activeTripId}'.`;
        return {
          userId,
          error: { code: 'OWNERSHIP_ACCESS_DENIED', message: msg },
          warnings: [{ code: 'OWNERSHIP_ACCESS_DENIED', message: msg, severity: 'CRITICAL' }]
        };
      }

      let trip: ITrip | null = null;
      if (activeTripId) {
        try {
          trip = await repositoryContainer.tripRepository.getById(activeTripId, authOpts);
          if (
            trip &&
            trip.userId !== userId &&
            !trip.participantUserIds.includes(userId) &&
            request.authenticatedUserContext.role !== 'ADMIN'
          ) {
            throw new OwnershipError(`User '${userId}' does not own trip '${activeTripId}'.`);
          }
          if (trip) {
            sources.push({
              provider: 'JsonTripRepository',
              sourceType: 'DATABASE_CACHE',
              retrievedAt: new Date().toISOString(),
              confidence: 1.0
            });
          }
        } catch (err) {
          if (err instanceof OwnershipError) {
            warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
            return {
              userId,
              tripId: activeTripId,
              error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message },
              warnings
            };
          }
          logger.debug({ tripId: activeTripId, err }, 'Trip lookup non-fatal issue');
        }
      }

      let traveler: ITraveler | null = null;
      try {
        traveler = await repositoryContainer.travelerRepository.getById(userId, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
          return {
            userId,
            tripId: activeTripId,
            error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message },
            warnings
          };
        }
      }

      const destinationsCatalog = await repositoryContainer.destinationRepository.search({}, authOpts);
      if (destinationsCatalog.length > 0) {
        sources.push({
          provider: 'JsonDestinationRepository',
          sourceType: 'DATABASE_CACHE',
          retrievedAt: new Date().toISOString(),
          confidence: 0.95
        });
      }

      return {
        userId,
        tripId: activeTripId,
        trip,
        traveler,
        destinationsCatalog,
        warnings,
        sources
      };
    })
  );

  // Node 2: Retrieve Preferences, Feedback, Memories & Active RSL Rules (F-DISC-09, F-DISC-12)
  graph.addNode(
    'retrievePreferences',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('retrievePreferences', async (state) => {
      if (state.error) return {};

      const request = state.request;
      const authOpts = { authContext: request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];

      // Essential user preferences (OwnershipError propagates fail-closed)
      let userPreferences: IPreference[] = [];
      try {
        userPreferences = await repositoryContainer.preferenceRepository.getUserPreferences(state.userId, undefined, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
          return {
            error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message },
            warnings
          };
        }
        throw err;
      }

      // Non-critical enrichment repositories degrade gracefully while never concealing OwnershipError
      let userFeedbacks: IFeedback[] = [];
      try {
        userFeedbacks = await repositoryContainer.feedbackRepository.listByUserId(state.userId, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
          return { error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message }, warnings };
        }
        warnings.push({
          code: 'FEEDBACK_UNAVAILABLE',
          message: 'Feedback repository temporarily unavailable; proceeding without historical corrections.',
          severity: 'WARNING'
        });
      }

      let learnedPatterns: ILearningRecord[] = [];
      let rslUnavailable = false;
      try {
        const rawLearned = await repositoryContainer.learningRepository.getActiveRecordsForUser(
          state.userId,
          'discovery_agent',
          authOpts
        );
        learnedPatterns = Array.isArray(rawLearned) ? rawLearned : [];
      } catch (err) {
        if (err instanceof OwnershipError) {
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
          return { error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message }, warnings };
        }
        rslUnavailable = true;
        learnedPatterns = [];
        warnings.push({
          code: 'RSL_UNAVAILABLE',
          message: 'Learning repository temporarily unavailable; continuing without learned RSL rules.',
          severity: 'WARNING'
        });
      }

      let userMemories: IMemoryRecord[] = [];
      try {
        userMemories = await repositoryContainer.memoryRepository.getMemoriesForUser(
          state.userId,
          'USER_PREFERENCE',
          state.tripId,
          authOpts
        );
      } catch (err) {
        if (err instanceof OwnershipError) {
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: err.message, severity: 'CRITICAL' });
          return { error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message }, warnings };
        }
        logger.debug({ userId: state.userId, err }, 'Memory retrieval skipped non-fatally');
      }

      const resolvedPreferences = resolveTravelerPreferences(
        request,
        state.traveler,
        state.trip,
        userPreferences,
        userFeedbacks,
        learnedPatterns,
        userMemories,
        rslUnavailable
      );

      return {
        userPreferences,
        userFeedbacks,
        learnedPatterns,
        userMemories,
        rslUnavailable,
        resolvedPreferences,
        warnings
      };
    })
  );

  // Node 3: Understand Discovery Intent (NL + Trip Context + Clarification / Conflicts)
  graph.addNode(
    'understandIntent',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('understandIntent', async (state) => {
      if (state.error) return {};

      const prefs =
        state.resolvedPreferences ??
        resolveTravelerPreferences(state.request, state.traveler, state.trip, [], [], []);
      const intent = extractDiscoveryIntent(state.request, state.trip, state.destinationsCatalog, prefs);

      const warnings: AgentWarning[] = [];
      if (intent.dietaryConflictDetected) {
        warnings.push({
          code: 'DIETARY_PREFERENCE_CONFLICT',
          message:
            intent.clarificationQuestion ??
            'Stored dietary restriction conflicts with current dining request; clarification required.',
          affectedField: 'appliedDietaryFilters',
          severity: 'WARNING'
        });
      }
      if (intent.unsupportedCategories.length > 0) {
        warnings.push({
          code: 'UNSUPPORTED_CATEGORY',
          message: `Unsupported category filter(s) ignored: [${intent.unsupportedCategories.join(', ')}]. Supported categories: FOOD, SCENIC, ARTISAN, CULTURE, ACTIVITY.`,
          affectedField: 'metadata.categories',
          severity: 'WARNING'
        });
      }
      if (intent.invalidDateRangeDetected) {
        warnings.push({
          code: 'INVALID_DATE_RANGE',
          message: 'Provided trip dateRange is malformed or endDate precedes startDate; duration normalization skipped.',
          affectedField: 'relevantTripContext.dateRange',
          severity: 'WARNING'
        });
      }
      if (intent.invalidBudgetDetected) {
        warnings.push({
          code: 'INVALID_BUDGET_CONSTRAINT',
          message:
            intent.budgetClassificationEvidence ??
            'Invalid non-finite budget amount or currency code provided; budget filtering skipped.',
          affectedField: 'relevantTripContext.constraints.budgetCap',
          severity: 'WARNING'
        });
      }
      if (intent.budgetCurrencyUnsupported) {
        warnings.push({
          code: 'UNSUPPORTED_BUDGET_CURRENCY',
          message:
            intent.budgetClassificationEvidence ??
            `Currency '${intent.budgetCurrency}' has no supported threshold or shared FX conversion in discovery_agent; budget tier left unclassified.`,
          affectedField: 'relevantTripContext.constraints.currency',
          severity: 'WARNING'
        });
      }
      if (intent.ambiguousNegationDetected) {
        warnings.push({
          code: 'AMBIGUOUS_NEGATION_CONFLICT',
          message:
            intent.ambiguousNegationQuestion ??
            'Ambiguous or contradictory positive/negative clause detected; clarification requested.',
          affectedField: 'userMessage',
          severity: 'WARNING'
        });
      }
      if (intent.budgetAmbiguousDuration) {
        warnings.push({
          code: 'BUDGET_DURATION_AMBIGUOUS',
          message:
            'budgetCap provided without a valid dateRange or per-day marker; treating as conservative total-trip estimate without strict auto-exclusion.',
          affectedField: 'relevantTripContext.constraints.budgetCap',
          severity: 'INFO'
        });
      }
      if (intent.weekdayOutsideRange) {
        warnings.push({
          code: 'WEEKDAY_OUTSIDE_TRIP_RANGE',
          message:
            intent.clarificationQuestion ??
            'Requested weekday does not fall inside the trip dateRange.',
          affectedField: 'relevantTripContext.dateRange',
          severity: 'WARNING'
        });
      } else if (intent.weekdayMultipleOccurrences.length > 1) {
        warnings.push({
          code: 'WEEKDAY_MULTIPLE_OCCURRENCES',
          message: `Requested weekday appears multiple times within the trip window (${intent.weekdayMultipleOccurrences.join(', ')}); using earliest date ${intent.resolvedVisitDate}.`,
          affectedField: 'relevantTripContext.dateRange',
          severity: 'INFO'
        });
      }
      if (intent.invalidTimezoneProvided) {
        warnings.push({
          code: 'INVALID_DESTINATION_TIMEZONE',
          message: `Provided destinationTimezone '${intent.invalidTimezoneProvided}' is not a valid IANA timezone identifier and was ignored.`,
          affectedField: 'metadata.destinationTimezone',
          severity: 'WARNING'
        });
      }
      if (intent.timezoneAssumedFallback) {
        warnings.push({
          code: 'TIMEZONE_FALLBACK_UTC',
          message: `Destination '${intent.destinationId}' has no mapped timezone (did not inherit traveler timezone '${intent.travelerTimezone ?? 'unspecified'}'); fell back to UTC for schedule evaluation.`,
          affectedField: 'metadata.targetDateTime',
          severity: 'WARNING'
        });
      } else if (intent.timezoneImplicitClock) {
        warnings.push({
          code: 'IMPLICIT_TIMESTAMP_TIMEZONE',
          message: `Target timestamp lacked explicit UTC/offset suffix; interpreted using destination timezone '${intent.destinationTimezone}'.`,
          affectedField: 'metadata.targetDateTime',
          severity: 'INFO'
        });
      }
      if (intent.clarificationRequired && !intent.dietaryConflictDetected && !intent.weekdayOutsideRange && !intent.ambiguousNegationDetected) {
        warnings.push({
          code: 'CLARIFICATION_REQUIRED',
          message: intent.clarificationQuestion ?? 'Destination or category clarification required.',
          affectedField: 'relevantTripContext.destination',
          severity: 'INFO'
        });
      }
      if (intent.openNowRequested) {
        warnings.push({
          code: 'UNVERIFIED_LIVE_HOURS',
          message:
            'Open-now filtering excludes unknown/unavailable/stale hours and notes when remaining venues use static schedules.',
          affectedField: 'curatedPlaces.openingHoursToday',
          severity: 'INFO'
        });
      }

      return {
        intent,
        warnings
      };
    })
  );

  // Node 4: Discover Places (Provider + Quarantine Validation + Physical Deduplication + Repo Fallback)
  graph.addNode(
    'discoverPlaces',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('discoverPlaces', async (state) => {
      if (state.error || !state.intent) return {};
      if (state.intent.clarificationRequired) {
        return {
          rawCandidates: [],
          quarantinedCount: 0,
          providerFailed: false,
          usedStaleData: false
        };
      }

      const intent = state.intent;
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];
      const authOpts = { authContext: state.request.authenticatedUserContext };

      let providerFailed = false;
      let usedStaleData = false;
      let quarantinedCount = 0;
      const quarantineReasons: string[] = [];
      const sanitizedPool: DiscoveredPlaceCandidate[] = [];

      // 1. Primary Provider Invocation + Per-Record Quarantine (F-DISC-03)
      try {
        const providerResp = await deps.placeDiscoveryProvider.searchPlaces({
          destinationId: intent.destinationId,
          destinationName: intent.destinationName,
          keywords: intent.keywords,
          limit: 100
        });

        sources.push({
          provider: providerResp.provider,
          sourceType: providerResp.sourceType,
          retrievedAt: providerResp.retrievedAt,
          confidence: providerResp.success ? (providerResp.isStale ? 0.65 : 0.9) : 0.0
        });

        if (!providerResp.success) {
          providerFailed = true;
          warnings.push({
            code: providerResp.errorCode === 'TIMEOUT' ? 'PROVIDER_TIMEOUT' : 'DISCOVERY_PROVIDER_UNAVAILABLE',
            message: providerResp.error ?? 'Primary place discovery provider failed; attempting local repository fallback.',
            severity: 'CRITICAL'
          });
        } else if (!Array.isArray(providerResp.data)) {
          providerFailed = true;
          warnings.push({
            code: 'MALFORMED_PROVIDER_RESPONSE',
            message: `Provider '${providerResp.provider}' returned non-array data payload.`,
            severity: 'CRITICAL'
          });
        } else {
          if (providerResp.isStale) {
            usedStaleData = true;
            warnings.push({
              code: 'STALE_PLACE_DATA',
              message: `Place catalog data from '${providerResp.provider}' is stale (retrieved at ${providerResp.retrievedAt}). Verify opening hours and venue status.`,
              severity: 'WARNING'
            });
          }

          for (const rawItem of providerResp.data) {
            const checked = validateDiscoveredCandidate(rawItem);
            if (!checked.valid) {
              quarantinedCount++;
              quarantineReasons.push(checked.reason);
              continue;
            }
            if (checked.candidate.isStale) usedStaleData = true;
            sanitizedPool.push(checked.candidate);
          }

          if (quarantinedCount > 0) {
            const isAllInvalid = sanitizedPool.length === 0;
            warnings.push({
              code: isAllInvalid ? 'ALL_PROVIDER_RECORDS_MALFORMED' : 'MALFORMED_PROVIDER_RECORDS_QUARANTINED',
              message: `Quarantined ${quarantinedCount} malformed provider record(s): ${quarantineReasons.slice(0, 3).join('; ')}.`,
              severity: isAllInvalid ? 'CRITICAL' : 'WARNING'
            });
          }
        }
      } catch (err) {
        providerFailed = true;
        warnings.push({
          code: 'DISCOVERY_PROVIDER_ERROR',
          message: `Discovery provider exception: ${(err as Error).message}`,
          severity: 'CRITICAL'
        });
      }

      // 2. Local Repository Catalog Enrichment / Fallback
      try {
        const repoPlaces = await repositoryContainer.placeRepository.search(
          { destinationId: intent.destinationId },
          authOpts
        );

        const retrievedAt = new Date().toISOString();
        if (repoPlaces.length > 0) {
          sources.push({
            provider: 'JsonPlaceRepository',
            sourceType: 'DATABASE_CACHE',
            retrievedAt,
            confidence: 0.92
          });
        }

        for (const place of repoPlaces) {
          const converted = convertRepoPlaceToCandidate(place, state.destinationsCatalog, retrievedAt);
          const checked = validateDiscoveredCandidate(converted);
          if (checked.valid) {
            sanitizedPool.push(checked.candidate);
          } else {
            quarantinedCount++;
          }
        }
      } catch (err) {
        logger.warn({ err }, 'Place repository fallback lookup failed');
      }

      // 3. Central Mandatory Destination Isolation before enrichment, dedupe, or scoring (F-3RD-02)
      const destIsolation = filterCandidatesByDestination(sanitizedPool, intent.destinationId);
      const validPool = destIsolation.matched;
      if (destIsolation.excludedCount > 0) {
        warnings.push({
          code: 'CROSS_DESTINATION_CANDIDATES_EXCLUDED',
          message: `Excluded ${destIsolation.excludedCount} candidate(s) whose destinationId did not match requested destination '${intent.destinationId}'.`,
          affectedField: 'curatedPlaces',
          severity: 'WARNING'
        });
      }

      // 4. Physical Venue Deduplication across Provider & Repository (F-DISC-06, F-NEW-5, F-3RD-04)
      const { deduplicated, consolidations } = deduplicatePhysicalVenues(validPool);
      if (consolidations.length > 0) {
        warnings.push({
          code: 'DUPLICATE_VENUES_CONSOLIDATED',
          message: consolidations.join(' '),
          severity: 'INFO'
        });
      }

      return {
        rawCandidates: deduplicated,
        quarantinedCount,
        crossDestinationExcludedCount: destIsolation.excludedCount,
        hardExclusionsApplied: destIsolation.excludedReasons,
        providerFailed,
        usedStaleData,
        warnings,
        sources
      };
    })
  );

  // Node 5: Enrich Place Details & Opening Hours Verification
  graph.addNode(
    'enrichPlaceDetails',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('enrichPlaceDetails', async (state) => {
      if (state.error || !state.intent || state.intent.clarificationRequired) {
        return { enrichedCandidates: [] };
      }

      const warnings: AgentWarning[] = [];
      let staleDetected = state.usedStaleData;
      const enriched: DiscoveredPlaceCandidate[] = [];

      for (const cand of state.rawCandidates) {
        let updated = cand;
        if (!state.providerFailed && cand.sourceType !== 'DATABASE_CACHE') {
          try {
            const [detailRes, hoursRes] = await Promise.all([
              deps.placeDiscoveryProvider.getPlaceDetails(cand.placeId),
              deps.placeDiscoveryProvider.getOpeningHours(cand.placeId, state.intent.targetDateTimeIso)
            ]);
            if (detailRes.success && detailRes.data) {
              const sanitizedDetail = validateDiscoveredCandidate(detailRes.data);
              const detailDestCheck = sanitizedDetail.valid
                ? filterCandidatesByDestination([sanitizedDetail.candidate], state.intent.destinationId)
                : null;
              if (sanitizedDetail.valid && detailDestCheck && detailDestCheck.matched.length > 0) {
                const detail = sanitizedDetail.candidate;
                const hadDupReconciliation =
                  (cand.supplementalNotes?.length ?? 0) > 0 || (cand.attributeConflicts?.length ?? 0) > 0;
                updated = hadDupReconciliation
                  ? {
                      ...detail,
                      rating: cand.rating ?? detail.rating,
                      reviewCount: detail.reviewCount ?? cand.reviewCount,
                      familyFriendly: cand.attributeConflicts?.some((c) => c.includes('family suitability'))
                        ? undefined
                        : cand.familyFriendly ?? detail.familyFriendly,
                      accessibilityFeatures: cand.accessibilityFeatures,
                      dietaryCompatibility:
                        cand.dietaryCompatibility.length >= detail.dietaryCompatibility.length
                          ? cand.dietaryCompatibility
                          : Array.from(new Set([...detail.dietaryCompatibility, ...cand.dietaryCompatibility])),
                      priceBand: cand.priceBand ?? detail.priceBand,
                      priceStatus:
                        cand.priceStatus === 'CONFIRMED' || (cand.priceStatus === 'ESTIMATED' && detail.priceStatus === 'UNKNOWN')
                          ? cand.priceStatus
                          : detail.priceStatus,
                      openingHours:
                        cand.supplementalNotes?.some((n) => n.startsWith('Opening hours supplemented')) &&
                        (!detail.openingHours || detail.openingHours.hoursStatus === 'UNKNOWN' || detail.openingHours.hoursStatus === 'UNAVAILABLE')
                          ? cand.openingHours
                          : detail.openingHours,
                      cuisineTypes: Array.from(new Set([...detail.cuisineTypes, ...cand.cuisineTypes])),
                      craftTypes: Array.from(new Set([...detail.craftTypes, ...cand.craftTypes])),
                      tags: Array.from(new Set([...detail.tags, ...cand.tags])),
                      attributeConflicts: cand.attributeConflicts ? [...cand.attributeConflicts] : undefined,
                      supplementalNotes: cand.supplementalNotes ? [...cand.supplementalNotes] : undefined,
                      attributeProvenance: cand.attributeProvenance ? { ...cand.attributeProvenance } : undefined
                    }
                  : detail;
              }
            }
            const hoursWasSupplemented = updated.supplementalNotes?.some((n) => n.startsWith('Opening hours supplemented')) ?? false;
            if (hoursRes.success && hoursRes.data) {
              if (!hoursWasSupplemented || (hoursRes.data.hoursStatus !== 'UNKNOWN' && hoursRes.data.hoursStatus !== 'UNAVAILABLE')) {
                updated = { ...updated, openingHours: hoursRes.data };
              }
            } else if (!hoursRes.success && !hoursWasSupplemented) {
              updated = {
                ...updated,
                openingHours: { hoursStatus: 'UNAVAILABLE', isLiveVerified: false }
              };
            }
          } catch {
            updated = {
              ...updated,
              openingHours: cand.openingHours ?? { hoursStatus: 'UNAVAILABLE', isLiveVerified: false }
            };
          }
        }

        if (updated.isStale) {
          staleDetected = true;
        }
        enriched.push(updated);
      }

      if (enriched.some((c) => c.priceStatus === 'UNKNOWN' || c.priceStatus === 'UNAVAILABLE')) {
        warnings.push({
          code: 'UNKNOWN_PRICE_DISCLOSURE',
          message: 'One or more venues have UNKNOWN or UNAVAILABLE price metadata; priceBand is preserved as null without fabricating pricing.',
          severity: 'INFO'
        });
      }
      if (
        enriched.some(
          (c) =>
            !c.openingHours ||
            c.openingHours.hoursStatus === 'UNKNOWN' ||
            c.openingHours.hoursStatus === 'UNAVAILABLE' ||
            c.openingHours.hoursStatus === 'STALE'
        )
      ) {
        warnings.push({
          code: 'UNKNOWN_HOURS_DISCLOSURE',
          message: 'One or more venues have unknown, unavailable, or stale opening hours; local confirmation is recommended.',
          severity: 'INFO'
        });
      }

      return {
        enrichedCandidates: enriched,
        usedStaleData: staleDetected,
        warnings
      };
    })
  );

  // Node 6: Apply Deterministic Hard Constraints (F-DISC-01 stateless — zero validator mutation here!)
  graph.addNode(
    'applyHardConstraints',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('applyHardConstraints', async (state) => {
      if (state.error || !state.intent) return {};
      if (state.intent.clarificationRequired) {
        return {
          filteredCandidates: [],
          hardExclusionsApplied: []
        };
      }

      const prefs = state.resolvedPreferences!;
      const { passed, excludedReasons } = applyDiscoveryHardConstraints(
        state.enrichedCandidates,
        state.intent,
        prefs
      );

      const warnings: AgentWarning[] = [];
      if (passed.length === 0 && state.enrichedCandidates.length > 0) {
        warnings.push({
          code: 'NO_PLACES_MATCHED_HARD_CONSTRAINTS',
          message: `All ${state.enrichedCandidates.length} candidate places in ${state.intent.destinationName} were excluded by strict dietary, accessibility, radius, budget, hours, or suitability constraints.`,
          severity: 'WARNING'
        });
      }

      return {
        filteredCandidates: passed,
        hardExclusionsApplied: excludedReasons,
        warnings
      };
    })
  );

  // Node 7: Score and Rank (F-DISC-12: computes preliminary scores consumed directly by Node 8)
  graph.addNode(
    'scoreAndRank',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('scoreAndRank', async (state) => {
      if (state.error || !state.intent) return {};
      if (state.intent.clarificationRequired) {
        return { preliminaryScored: [] };
      }

      const prefs = state.resolvedPreferences!;
      const preliminaryScored = computePreliminaryScores(state.filteredCandidates, state.intent, prefs);
      return { preliminaryScored };
    })
  );

  // Node 8: Diversify Recommendations (F-DISC-12: consumes Node 7's preliminaryScored directly)
  graph.addNode(
    'diversifyRecommendations',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('diversifyRecommendations', async (state) => {
      if (state.error || !state.intent) return {};

      let domainResult: DiscoveryAgentResult;

      if (state.intent.clarificationRequired) {
        domainResult = buildDiscoveryAgentResult({
          intent: state.intent,
          places: [],
          hardExclusionsApplied: [],
          totalEvaluated: 0,
          diversityMode: 'EMPTY'
        });
      } else {
        const { places, diversityMode, scored } = selectDiversifiedFromPreliminary(
          state.preliminaryScored,
          state.intent
        );

        domainResult = buildDiscoveryAgentResult({
          intent: state.intent,
          places,
          hardExclusionsApplied: state.hardExclusionsApplied,
          totalEvaluated: state.enrichedCandidates.length,
          diversityMode
        });

        if (deps.candidatePostProcessor) {
          domainResult = deps.candidatePostProcessor(domainResult, state.iterationCount, state);
        }

        return {
          scoredCandidates: scored,
          selectedPlaces: domainResult.curatedPlaces,
          discoveryResult: domainResult,
          candidateResult: domainResult as unknown as Record<string, unknown>
        };
      }

      if (deps.candidatePostProcessor) {
        domainResult = deps.candidatePostProcessor(domainResult, state.iterationCount, state);
      }

      return {
        selectedPlaces: domainResult.curatedPlaces,
        discoveryResult: domainResult,
        candidateResult: domainResult as unknown as Record<string, unknown>
      };
    })
  );

  // Node 9: Request-Scoped Stateless RSI Evaluation (F-DISC-01, F-DISC-07, F-NEW-6)
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('rsiEvaluation', async (state) => {
      if (state.error) {
        return {
          rsiDecision: 'TERMINATE_SUCCESS',
          isTerminated: true
        };
      }

      const requestValidator = new DiscoveryDomainValidator(buildDiscoveryValidationContext(state));

      const decisionResult = await rsiController.evaluateIteration<DiscoveryAgentResult>(
        'discovery_agent',
        state,
        [requestValidator, ...(deps.domainValidators ?? [])]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision
      };
    })
  );

  // Node 10: RSI Deterministic Catalog-Grounded Refinement (F-DISC-07 & F-NEW-6)
  graph.addNode(
    'refineRecommendations',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('refineRecommendations', async (state) => {
      const prev = state.candidateResult as unknown as DiscoveryAgentResult;
      if (!prev || !state.intent || !state.resolvedPreferences) return {};

      logger.info(
        { iteration: state.iterationCount, directives: state.refinementDirectives },
        'Applying catalog-grounded deterministic RSI refinement to discovery results'
      );

      let refined = restoreCatalogGroundedResult(prev, state);

      if (deps.candidatePostProcessor) {
        refined = deps.candidatePostProcessor(refined, state.iterationCount, state);
      }

      return {
        selectedPlaces: refined.curatedPlaces,
        discoveryResult: refined,
        candidateResult: refined as unknown as Record<string, unknown>
      };
    })
  );

  // Node 11: Format Response + Final Grounding Gate + Post-RSI LLM Grounding Check (F-NEW-6 & F-NEW-9)
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<DiscoveryAgentState>('formatResponse', async (state) => {
      const request = state.request;
      const now = new Date().toISOString();
      const elapsedMs = Math.max(0, Date.now() - (state.startedAtMs || Date.now()));
      const extraWarnings: AgentWarning[] = [];

      if (state.error) {
        const emptyResult: DiscoveryAgentResult = {
          destinationId: 'dst_denied',
          searchRadiusMeters: 10000,
          curatedPlaces: [],
          appliedDietaryFilters: [],
          appliedAccessibilityFilters: [],
          clarificationRequired: false,
          hardExclusionsApplied: [],
          querySummary: `Execution halted: ${state.error.message}`
        };

        const failedResp: AgentResponse<DiscoveryAgentResult> = {
          requestId: request.requestId,
          agent: 'discovery_agent',
          agentVersion: '1.0.0',
          status: 'failed',
          structuredResult: emptyResult,
          naturalLanguageResponse: `Place discovery halted: ${state.error.message}`,
          warnings: state.warnings,
          sources: state.sources,
          timestamps: { receivedAt: now, processedAt: now, completedAt: now },
          schemaVersion: '2.0',
          trace: {
            traceId: request.requestId,
            spanId: crypto.randomUUID(),
            executionDurationMs: elapsedMs,
            rsiIterations: state.iterationCount
          }
        };

        return { finalResponse: failedResp, naturalLanguageResponse: failedResp.naturalLanguageResponse };
      }

      const hasBest =
        state.bestCandidateResult !== undefined &&
        state.bestCandidateResult !== null &&
        Object.keys(state.bestCandidateResult).length > 0 &&
        typeof (state.bestCandidateResult as DiscoveryAgentResult).destinationId === 'string';

      let finalDomainResult = hasBest
        ? (state.bestCandidateResult as DiscoveryAgentResult)
        : (state.candidateResult as DiscoveryAgentResult);

      // Final deterministic validation & canonical catalog safety net (prevents tampered candidates ever exiting formatResponse)
      if (state.intent && state.resolvedPreferences) {
        const finalValidator = new DiscoveryDomainValidator(buildDiscoveryValidationContext(state));
        const finalDeficiencies = await finalValidator.validate(finalDomainResult, request);
        if (finalDeficiencies.some((d) => d.severity === 'BLOCKING')) {
          finalDomainResult = restoreCatalogGroundedResult(finalDomainResult, state);
          extraWarnings.push({
            code: 'CATALOG_GROUNDING_RESTORED',
            message: 'Restored canonical catalog attributes and hard constraints on final output after detecting ungrounded refinement mutations.',
            severity: 'WARNING'
          });
        }
      }

      const allMalformedAndEmpty =
        state.quarantinedCount > 0 &&
        state.enrichedCandidates.length === 0 &&
        finalDomainResult.curatedPlaces.length === 0 &&
        !finalDomainResult.clarificationRequired;
      const allCrossDestAndEmpty =
        state.crossDestinationExcludedCount > 0 &&
        state.enrichedCandidates.length === 0 &&
        finalDomainResult.curatedPlaces.length === 0 &&
        !finalDomainResult.clarificationRequired;

      let status: ExecutionStatus = 'success';
      if ((state.providerFailed || allMalformedAndEmpty) && finalDomainResult.curatedPlaces.length === 0) {
        status = 'failed';
      } else if (
        finalDomainResult.clarificationRequired ||
        allCrossDestAndEmpty ||
        state.providerFailed ||
        state.usedStaleData ||
        state.quarantinedCount > 0 ||
        state.crossDestinationExcludedCount > 0 ||
        state.rslUnavailable ||
        state.warnings.some((w) => w.severity === 'CRITICAL')
      ) {
        status = 'partial';
      }

      const deterministicSummary = buildDeterministicNaturalLanguageSummary(finalDomainResult, status);
      let naturalLanguageResponse = deterministicSummary;

      if (process.env.GEMINI_API_KEY || deps.personalizationService) {
        const catalogMap = new Map(state.enrichedCandidates.map((c) => [c.placeId, c]));
        const excludedNames: string[] = [];
        for (const eid of state.intent?.excludedPlaceIds ?? []) {
          const cat = catalogMap.get(eid);
          if (cat) excludedNames.push(cat.name);
        }
        for (const reason of state.hardExclusionsApplied ?? []) {
          const m = reason.match(/^Excluded '([^']+)'/);
          if (m && m[1]) excludedNames.push(m[1]);
        }

        try {
          const llmText = await personalization.generatePersonalizedResponse(
            'discovery_agent',
            request.userMessage,
            finalDomainResult as unknown as Record<string, unknown>,
            {
              preferredLanguage: state.traveler?.profile.preferredLanguage ?? 'English',
              verbosity: 'CONCISE',
              tone: 'WARM_AND_SUPPORTIVE',
              includeUncertaintyDisclosures: true
            }
          );
          const grounding = verifyPersonalizedSummaryGrounding(
            llmText,
            finalDomainResult,
            state.intent?.excludedPlaceIds ?? [],
            deterministicSummary,
            excludedNames,
            catalogMap
          );
          naturalLanguageResponse = grounding.text;
          if (!grounding.grounded) {
            extraWarnings.push({
              code: 'LLM_SUMMARY_UNGROUNDED_FALLBACK',
              message: grounding.reason ?? 'LLM natural language summary contradicted validated result; deterministic summary used.',
              severity: 'WARNING'
            });
          }
        } catch {
          naturalLanguageResponse = deterministicSummary;
        }
      }

      const combinedWarnings = [...state.warnings, ...extraWarnings];

      const response: AgentResponse<DiscoveryAgentResult> = {
        requestId: request.requestId,
        agent: 'discovery_agent',
        agentVersion: '1.0.0',
        status,
        structuredResult: finalDomainResult,
        naturalLanguageResponse,
        warnings: combinedWarnings,
        sources: state.sources,
        evaluationMetadata: {
          qualityScore: state.qualityScore,
          iterations: Math.max(1, state.iterationCount),
          deficiencies: state.deficiencies,
          refinementDirectives: state.refinementDirectives
        },
        timestamps: { receivedAt: now, processedAt: now, completedAt: now },
        schemaVersion: '2.0',
        trace: {
          traceId: request.requestId,
          spanId: crypto.randomUUID(),
          executionDurationMs: elapsedMs,
          rsiIterations: Math.max(1, state.iterationCount),
          rsiFinalScore: state.qualityScore
        }
      };

      return {
        finalResponse: response,
        naturalLanguageResponse
      };
    })
  );

  // Wire Graph Edges
  (graph as any).addEdge(START, 'retrieveContext');
  (graph as any).addEdge('retrieveContext', 'retrievePreferences');
  (graph as any).addEdge('retrievePreferences', 'understandIntent');
  (graph as any).addEdge('understandIntent', 'discoverPlaces');
  (graph as any).addEdge('discoverPlaces', 'enrichPlaceDetails');
  (graph as any).addEdge('enrichPlaceDetails', 'applyHardConstraints');
  (graph as any).addEdge('applyHardConstraints', 'scoreAndRank');
  (graph as any).addEdge('scoreAndRank', 'diversifyRecommendations');
  (graph as any).addEdge('diversifyRecommendations', 'rsiEvaluation');

  (graph as any).addConditionalEdges('rsiEvaluation', (state: DiscoveryAgentState) => {
    if (state.rsiDecision === 'REFINE' && state.iterationCount < state.maxIterations) {
      return 'refineRecommendations';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineRecommendations', 'rsiEvaluation');
  (graph as any).addEdge('formatResponse', END);

  return SharedGraphBuilder.compileGraph<DiscoveryAgentState>(graph as any, {
    checkpointer: new MemorySaver()
  });
}

function buildDeterministicNaturalLanguageSummary(
  result: DiscoveryAgentResult,
  status: ExecutionStatus
): string {
  if (result.clarificationRequired) {
    return result.clarificationQuestion ?? 'Could you clarify which destination you would like recommendations for?';
  }

  if (result.curatedPlaces.length === 0) {
    const exclusions = result.hardExclusionsApplied?.slice(0, 3).join('; ') ?? 'no matching venues found';
    return `No curated venues matched all constraints in ${result.destinationId} (status: ${status}). Details: ${exclusions}.`;
  }

  const verifiedLines: string[] = [];
  for (let idx = 0; idx < Math.min(5, result.curatedPlaces.length); idx++) {
    const p = result.curatedPlaces[idx]!;
    if (!p.name || !p.address) continue;
    const scorePct =
      typeof p.relevanceScore === 'number' && Number.isFinite(p.relevanceScore)
        ? ` | Fit: ${(p.relevanceScore * 100).toFixed(0)}%`
        : '';
    const distPart =
      typeof p.distanceMeters === 'number' && Number.isFinite(p.distanceMeters) && p.distanceMeters >= 0
        ? ` (${p.distanceMeters}m)`
        : '';
    const priceTxt = p.priceBand === null ? `Price: ${p.priceStatus ?? 'UNKNOWN'}` : `Price: ${p.priceBand}`;
    const hoursTxt = p.openingHoursToday.hoursStatus ?? (p.openingHoursToday.isOpen ? 'OPEN' : 'CLOSED');
    verifiedLines.push(
      `${idx + 1}. **${p.name}** (${p.category}${p.subCategory ? ` / ${p.subCategory}` : ''}${scorePct})\n` +
        `   - ${p.address}${distPart} | ${priceTxt} | Hours: ${hoursTxt}\n` +
        `   - Rationale: ${p.evidenceRationale}`
    );
  }

  if (verifiedLines.length === 0) {
    return `Place discovery status for ${result.destinationId}: ${status} (summary omitted: insufficient verified venue details).`;
  }

  const header = `### Curated Place Recommendations (${result.destinationId})\n${result.querySummary ?? ''}`;
  return `${header}\n\n${verifiedLines.join('\n\n')}`;
}

function buildDiscoveryValidationContext(state: DiscoveryAgentState): DiscoveryValidationContext {
  const intent = state.intent;
  const catalogMap = new Map(state.enrichedCandidates.map((c) => [c.placeId, c]));
  return {
    expectedDestinationId: intent?.destinationId,
    expectedDestinationCoordinates: intent?.destinationCoordinates,
    expectedIntent: intent ?? undefined,
    expectedPreferences: state.resolvedPreferences ?? undefined,
    excludedPlaceIds: intent?.excludedPlaceIds ?? [],
    excludedCategories: intent?.excludedCategories ?? [],
    excludedSubCategories: intent?.excludedSubCategories ?? [],
    excludedTags: intent?.excludedTags ?? [],
    maxBudgetBand: intent?.maxBudgetBand,
    strictBudgetFilter: intent?.strictBudgetFilter,
    openNowRequested: intent?.openNowRequested,
    familySuitabilityRequired: intent?.partyContext === 'FAMILY_WITH_KIDS',
    strictFamilySuitability: intent?.strictFamilySuitability,
    knownCatalogIds: new Set(state.filteredCandidates.map((p) => p.placeId)),
    catalogByPlaceId: intent?.clarificationRequired ? undefined : catalogMap
  };
}

function restoreCatalogGroundedResult(
  prev: DiscoveryAgentResult,
  state: DiscoveryAgentState
): DiscoveryAgentResult {
  const intent = state.intent!;
  const prefs = state.resolvedPreferences!;

  if (intent.clarificationRequired) {
    return buildDiscoveryAgentResult({
      intent,
      places: [],
      hardExclusionsApplied: state.hardExclusionsApplied,
      totalEvaluated: state.enrichedCandidates.length,
      diversityMode: 'EMPTY'
    });
  }

  const catalogMap = new Map(state.enrichedCandidates.map((c) => [c.placeId, c]));
  const seenIds = new Set<string>();
  const restoredPool: DiscoveredPlaceCandidate[] = [];

  for (const place of prev.curatedPlaces ?? []) {
    if (seenIds.has(place.placeId)) continue;
    const catalogItem = catalogMap.get(place.placeId);
    if (!catalogItem) continue;
    if (restoredPool.some((existing) => areLikelyPhysicalDuplicates(existing, catalogItem))) continue;

    restoredPool.push(catalogItem);
    seenIds.add(place.placeId);
  }

  // Always enforce destination isolation and hard constraints before canonical re-scoring
  let { passed: verifiedCandidates } = applyDiscoveryHardConstraints(restoredPool, intent, prefs);
  if (verifiedCandidates.length === 0 && state.filteredCandidates.length > 0) {
    verifiedCandidates = applyDiscoveryHardConstraints(state.filteredCandidates, intent, prefs).passed;
  }

  const scoredPre = computePreliminaryScores(verifiedCandidates, intent, prefs);
  // Canonical greedy MMR output guarantees 100% trustworthy derived scores, breakdown totals, and optional provenance fields
  const { places: canonicalPlaces, diversityMode } = selectDiversifiedFromPreliminary(scoredPre, intent);

  return buildDiscoveryAgentResult({
    intent,
    places: canonicalPlaces,
    hardExclusionsApplied: state.hardExclusionsApplied,
    totalEvaluated: state.enrichedCandidates.length,
    diversityMode:
      canonicalPlaces.length === 0
        ? 'EMPTY'
        : prev.diversitySummary?.diversityMode === 'SINGLE_CATEGORY_FOCUSED'
          ? 'SINGLE_CATEGORY_FOCUSED'
          : diversityMode
  });
}
