import { StateGraph, START, END, MemorySaver } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  LocalGuideAgentStateAnnotation,
  LocalGuideAgentState
} from './local-guide.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { PersonalizationService } from '../../runtime/personalization/personalization.service.js';
import { RsiEvaluator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { memoryService } from '../../runtime/memory/memory.service.js';
import { repositoryContainer } from '../../data/container/container.js';
import {
  ILocalGuideProvider,
  LocalGuideProviderResult,
  ISafetyHandoffClient
} from './providers/local-guide-provider.interface.js';
import { MockLocalGuideProvider } from './providers/mock-local-guide.provider.js';
import { LocalGuideDomainValidator } from './local-guide.evaluator.js';
import {
  parseLocalGuideIntent,
  resolveDestinationTarget,
  resolveConstraintsAndPreferences,
  sanitizeProviderSourceReference,
  mergeAndValidateLocalGuideSources,
  buildFilteredLocalGuideCandidate,
  sortEtiquetteRules,
  isValidCurrencyCode,
  doesPassViolateAvoidModes,
  isSafeProviderString,
  hasPromptInjection,
  findCrossSectionInjectionUnitIds,
  buildResultCrossSectionUnits,
  containsRawPii,
  sanitizeUntrustedText,
  sanitizeDisplayText,
  sanitizeUntrustedDisplayParam,
  normalizeIsoTimestampToUtc,
  verifyPersonalizedSummaryGrounded,
  buildDeterministicLocalGuideSummary,
  normalizeTransitMode,
  isApprovedOfficialRule,
  isApprovedOfficialSectionSource,
  buildOfficialPolicyFromKnowledge,
  SAFETY_GUARANTEE_REGEX,
  UNAVAILABLE_TIPPING_NOTICE,
  UNAVAILABLE_TRANSIT_NOTICE,
  MAX_GUIDE_LABEL_LENGTH,
  MAX_GUIDE_TEXT_LENGTH
} from './local-guide.helpers.js';
import {
  LocalGuideAgentResult,
  EtiquetteItem,
  SafetyAgentAdvisoryContext,
  SafetyAgentAdvisoryContextSchema,
  DEFAULT_SAFETY_ADVISORY_FRESHNESS_HOURS
} from '../../shared/contracts/domain-payloads.schema.js';
import {
  AgentResponse,
  AgentWarning,
  ExecutionStatus,
  SourceReference,
  SourceReferenceSchema
} from '../../shared/contracts/agent-response.schema.js';
import { IDestination } from '../../data/models/destination.types.js';
import { ILocalGuide } from '../../data/models/local-guide.types.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import { IFeedback } from '../../data/models/feedback.types.js';
import { OwnershipError } from '../../shared/errors/agent.error.js';
import { logger } from '../../shared/logger/logger.js';

export interface LocalGuideGraphDependencies {
  localGuideProvider?: ILocalGuideProvider;
  safetyClient?: ISafetyHandoffClient;
  aiProvider?: GeminiProvider;
  personalization?: PersonalizationService;
  enablePersonalization?: boolean;
  rsiQualityThreshold?: number;
  maxIterations?: number;
  nowProvider?: () => Date;
  useCheckpointer?: boolean;
}

function buildEmptyUnavailableResult(
  destinationId: string,
  translationHandoff?: LocalGuideAgentResult['translationAgentHandoff']
): LocalGuideAgentResult {
  return {
    destinationId,
    etiquetteAndRules: [],
    tippingNorms: {
      restaurants: UNAVAILABLE_TIPPING_NOTICE,
      taxisAndRides: UNAVAILABLE_TIPPING_NOTICE,
      hotelStaff: UNAVAILABLE_TIPPING_NOTICE
    },
    transitGuidance: {
      passOptions: [],
      generalAdvice: UNAVAILABLE_TRANSIT_NOTICE
    },
    scenarioPhrases: [],
    translationAgentHandoff: translationHandoff ?? { handoffRequired: false }
  };
}

function getEffectiveTripId(state: LocalGuideAgentState): string | undefined {
  return state.request.tripId ?? state.request.relevantTripContext?.tripId ?? undefined;
}

/**
 * Builds the LangGraph workflow for `local_guide_agent` (SRS-07) with strict
 * destination isolation, metadata quarantine, full-mode transit/mobility constraints,
 * Safety/Translation handoffs, RSI hardening, and structured summary grounding.
 */
export function buildLocalGuideAgentGraph(deps?: LocalGuideGraphDependencies) {
  const provider = deps?.localGuideProvider ?? new MockLocalGuideProvider({ nowProvider: deps?.nowProvider });
  const safetyClient = deps?.safetyClient;
  const ai = deps?.aiProvider ?? geminiProvider;
  const personalization = deps?.personalization ?? new PersonalizationService(ai);
  const nowProvider = deps?.nowProvider ?? (() => new Date());
  const rsiThreshold = deps?.rsiQualityThreshold ?? 0.85;
  const shouldAttemptAiPersonalization =
    deps?.enablePersonalization === true ||
    deps?.personalization !== undefined ||
    deps?.aiProvider !== undefined ||
    (Boolean(process.env.GROQ_API_KEY) && process.env.NODE_ENV !== 'test' && process.env.VITEST !== 'true');

  const evaluator = new RsiEvaluator(ai, rsiThreshold);
  const rsiController = new RsiLoopController(evaluator);

  const graph = new StateGraph(LocalGuideAgentStateAnnotation);

  // Node 1: Retrieve Trip & Traveler Context with Fail-Closed Ownership & Congruence Checks
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const userId = request.userId;
      const authOpts = { authContext: request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];

      if (
        typeof request.metadata?.userId === 'string' &&
        request.metadata.userId.trim() !== '' &&
        request.metadata.userId !== userId
      ) {
        const msg = `Ownership violation: metadata userId '${sanitizeUntrustedDisplayParam(request.metadata.userId, 60)}' does not match authenticated user '${sanitizeUntrustedDisplayParam(userId, 60)}'.`;
        warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: msg, severity: 'CRITICAL' });
        return {
          userId,
          accessDenied: true,
          error: { code: 'OWNERSHIP_ACCESS_DENIED', message: msg },
          warnings
        };
      }

      if (
        request.tripId &&
        request.relevantTripContext?.tripId &&
        request.tripId !== request.relevantTripContext.tripId
      ) {
        const msg = `Request tripId '${sanitizeUntrustedDisplayParam(request.tripId, 60)}' conflicts with relevantTripContext.tripId '${sanitizeUntrustedDisplayParam(request.relevantTripContext.tripId, 60)}'.`;
        warnings.push({ code: 'TRIP_CONTEXT_MISMATCH', message: msg, affectedField: 'tripId', severity: 'CRITICAL' });
        return {
          userId,
          error: { code: 'TRIP_CONTEXT_MISMATCH', message: msg },
          warnings
        };
      }

      const tripId = getEffectiveTripId(state);

      let trip: ITrip | null = null;
      if (tripId) {
        try {
          trip = await repositoryContainer.tripRepository.getById(tripId, authOpts);
        } catch (err) {
          if (err instanceof OwnershipError) {
            const safeErrMsg = sanitizeDisplayText(err.message);
            warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeErrMsg, severity: 'CRITICAL' });
            return {
              userId,
              tripId,
              accessDenied: true,
              error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeErrMsg },
              warnings
            };
          }
          logger.debug({ tripId, err }, 'Trip lookup non-fatal failure');
        }

        if (
          trip &&
          trip.userId !== userId &&
          !(trip.participantUserIds ?? []).includes(userId) &&
          request.authenticatedUserContext.role !== 'ADMIN'
        ) {
          const msg = `User '${sanitizeUntrustedDisplayParam(userId, 60)}' is not authorized to access trip '${sanitizeUntrustedDisplayParam(tripId, 60)}'.`;
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: msg, severity: 'CRITICAL' });
          return {
            userId,
            tripId,
            accessDenied: true,
            error: { code: 'OWNERSHIP_ACCESS_DENIED', message: msg },
            warnings
          };
        }
      }

      let traveler: ITraveler | null = null;
      try {
        traveler = await repositoryContainer.travelerRepository.getById(userId, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          const safeErrMsg = sanitizeDisplayText(err.message);
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeErrMsg, severity: 'CRITICAL' });
          return {
            userId,
            tripId,
            accessDenied: true,
            error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeErrMsg },
            warnings
          };
        }
        logger.debug({ userId, err }, 'Traveler lookup skipped');
      }

      return {
        userId,
        tripId,
        trip,
        traveler,
        startedAtMs: Date.now(),
        warnings
      };
    })
  );

  // Node 2: Retrieve Preferences, RSL Active Learning Rules, Feedback & Scoped Memory
  graph.addNode(
    'retrievePreferencesAndMemory',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('retrievePreferencesAndMemory', async (state) => {
      if (state.accessDenied || state.error) return {};

      const request = state.request;
      const userId = state.userId;
      const authOpts = { authContext: request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];

      let userPreferences: IPreference[] = [];
      let learnedPatterns: ILearningRecord[] = [];
      let recentFeedback: IFeedback[] = [];
      let recentMemories: IMemoryRecord[] = [];

      try {
        userPreferences = await repositoryContainer.preferenceRepository.getUserPreferences(
          userId,
          undefined,
          authOpts
        );
      } catch (err) {
        if (err instanceof OwnershipError) {
          const safeMsg = sanitizeDisplayText(err.message);
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg, severity: 'CRITICAL' });
          return { accessDenied: true, error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg }, warnings };
        }
      }

      try {
        learnedPatterns = await repositoryContainer.learningRepository.getActiveRecordsForUser(
          userId,
          'local_guide_agent',
          authOpts
        );
      } catch (err) {
        if (err instanceof OwnershipError) {
          const safeMsg = sanitizeDisplayText(err.message);
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg, severity: 'CRITICAL' });
          return { accessDenied: true, error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg }, warnings };
        }
      }

      try {
        recentFeedback = await repositoryContainer.feedbackRepository.listByUserId(userId, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          const safeMsg = sanitizeDisplayText(err.message);
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg, severity: 'CRITICAL' });
          return { accessDenied: true, error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg }, warnings };
        }
      }

      try {
        const allUserMemories = await memoryService.retrieveMemories({
          userId,
          limit: 20
        });
        recentMemories = allUserMemories.filter(
          (m) => m.userId === userId && (!state.tripId || !m.tripId || m.tripId === state.tripId)
        );
      } catch (err) {
        if (err instanceof OwnershipError) {
          const safeMsg = sanitizeDisplayText(err.message);
          warnings.push({ code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg, severity: 'CRITICAL' });
          return { accessDenied: true, error: { code: 'OWNERSHIP_ACCESS_DENIED', message: safeMsg }, warnings };
        }
      }

      userPreferences = userPreferences.filter((p) => p.userId === userId);
      learnedPatterns = learnedPatterns.filter(
        (r) => r.status === 'ACTIVE' && (r.scope === 'COLLECTIVE_ANONYMIZED' || r.userId === userId)
      );

      return {
        userPreferences,
        learnedPatterns,
        recentFeedback: recentFeedback.filter((f) => f.userId === userId),
        recentMemories,
        warnings
      };
    })
  );

  // Node 3: Understand NL Intent, Safety/Translation Boundaries & Resolve Target Destination
  graph.addNode(
    'understandIntent',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('understandIntent', async (state) => {
      if (state.accessDenied || state.error) return {};

      const request = state.request;
      const warnings: AgentWarning[] = [];

      let knownDestinations: IDestination[] = [];
      try {
        knownDestinations = await repositoryContainer.destinationRepository.search({});
      } catch (err) {
        logger.warn({ err }, 'Destination repository search failed during intent understanding');
      }

      const hintDestId =
        request.relevantTripContext?.destination?.destinationId ?? state.trip?.destination?.destinationId;
      const parsedIntent = parseLocalGuideIntent(request, knownDestinations, hintDestId);

      if (parsedIntent.injectionDetected) {
        warnings.push({
          code: 'PROMPT_INJECTION_SANITIZED',
          message: 'Untrusted prompt-injection directives in input were neutralized prior to processing.',
          severity: 'WARNING'
        });
      }

      const destResolution = resolveDestinationTarget({
        request,
        parsedIntent,
        trip: state.trip,
        knownDestinations
      });

      if (destResolution.mismatchWarning) {
        warnings.push(destResolution.mismatchWarning);
      }

      const refinedHandoff = parsedIntent.translationHandoff.handoffRequired
        ? parsedIntent.translationHandoff
        : parseLocalGuideIntent(request, knownDestinations, destResolution.destinationId).translationHandoff;
      parsedIntent.translationHandoff = refinedHandoff;

      if (parsedIntent.translationHandoff.handoffRequired) {
        warnings.push({
          code: 'TRANSLATION_AGENT_HANDOFF',
          message:
            parsedIntent.translationHandoff.reason ??
            'Dynamic/document/unsupported-language translation delegated to translator_agent.',
          affectedField: 'translationAgentHandoff',
          severity: 'INFO'
        });
      }

      const resolvedPrefs = resolveConstraintsAndPreferences({
        request,
        trip: state.trip,
        traveler: state.traveler,
        preferences: state.userPreferences,
        learnedPatterns: state.learnedPatterns,
        parsedIntent
      });
      warnings.push(...resolvedPrefs.warnings);

      // Safety Agent boundary handling (SRS-08) for explicit safety/scam queries or elevated advisory destinations
      let safetyAdvisory: SafetyAgentAdvisoryContext | null = null;
      let safetyHandoffStatus: LocalGuideAgentState['safetyHandoffStatus'] = 'NOT_NEEDED';
      const safetySources: SourceReference[] = [];

      const elevatedCatalogAdvisory =
        destResolution.destination &&
        (destResolution.destination.advisoryLevel === 'LEVEL_3_RECONSIDER' ||
          destResolution.destination.advisoryLevel === 'LEVEL_4_DO_NOT_TRAVEL');

      if (parsedIntent.safetyQueryRequested || elevatedCatalogAdvisory) {
        if (safetyClient && destResolution.resolved) {
          const nowDate = nowProvider();
          try {
            const safetyFetch = await safetyClient.getAdvisoryForDestination(
              destResolution.destinationId,
              destResolution.countryCode || 'IN'
            );
            const rawAdvisory =
              safetyFetch && safetyFetch.success && safetyFetch.advisory && typeof safetyFetch.advisory === 'object' && !Array.isArray(safetyFetch.advisory)
                ? safetyFetch.advisory
                : null;
            const parsedSafety = rawAdvisory
              ? SafetyAgentAdvisoryContextSchema.safeParse(rawAdvisory)
              : null;
            const safetyTsCheck = safetyFetch?.retrievedAt
              ? normalizeIsoTimestampToUtc(safetyFetch.retrievedAt)
              : { valid: false as const };
            const safetyFutureTs =
              safetyTsCheck.valid &&
              safetyTsCheck.ms !== undefined &&
              safetyTsCheck.ms > nowDate.getTime() + 60_000;
            const advisoryTsCheck =
              parsedSafety && parsedSafety.success
                ? normalizeIsoTimestampToUtc(parsedSafety.data.retrievedAt)
                : { valid: false as const };
            const advisoryFutureTs =
              advisoryTsCheck.valid &&
              advisoryTsCheck.ms !== undefined &&
              advisoryTsCheck.ms > nowDate.getTime() + 60_000;
            const safeDestDisplay = sanitizeUntrustedDisplayParam(destResolution.destinationName, 60);

            if (!safetyFetch?.success) {
              safetyHandoffStatus = 'FAILED';
              warnings.push({
                code: 'SAFETY_AGENT_HANDOFF_FAILED',
                message: `Safety Agent (${safeDestDisplay}) unavailable/failed (${sanitizeUntrustedDisplayParam(safetyFetch?.error ?? 'no advisory', 120)}); local_guide_agent will not fabricate safety or scam scores.`,
                severity: 'WARNING'
              });
            } else if (
              !parsedSafety ||
              !parsedSafety.success ||
              !safetyTsCheck.valid ||
              safetyFutureTs ||
              !advisoryTsCheck.valid ||
              advisoryFutureTs
            ) {
              safetyHandoffStatus = 'FAILED';
              warnings.push({
                code: 'SAFETY_AGENT_HANDOFF_FAILED',
                message: `Safety Agent response for '${safeDestDisplay}' failed strict contract/timestamp validation; refusing unverified safety guidance.`,
                severity: 'WARNING'
              });
            } else if (parsedSafety.data.status === 'UNAVAILABLE') {
              safetyHandoffStatus = 'PENDING_UNAVAILABLE';
              warnings.push({
                code: 'SAFETY_AGENT_DELEGATION',
                message: `Safety Agent reported status UNAVAILABLE for '${safeDestDisplay}'; safety handoff remains pending.`,
                severity: 'WARNING'
              });
            } else if (parsedSafety.data.status === 'SERVICE_FAILURE') {
              safetyHandoffStatus = 'FAILED';
              warnings.push({
                code: 'SAFETY_AGENT_HANDOFF_FAILED',
                message: `Safety Agent reported SERVICE_FAILURE for '${safeDestDisplay}'; refusing to fabricate safety or scam scores.`,
                severity: 'WARNING'
              });
            } else if (
              destResolution.countryCode &&
              parsedSafety.data.countryCode.trim().toUpperCase() !== destResolution.countryCode.trim().toUpperCase()
            ) {
              safetyHandoffStatus = 'FAILED';
              warnings.push({
                code: 'SAFETY_AGENT_HANDOFF_FAILED',
                message: `Safety Agent advisory country mismatch ('${sanitizeUntrustedDisplayParam(parsedSafety.data.countryCode, 10)}' != '${destResolution.countryCode}'); rejected cross-destination safety payload.`,
                severity: 'WARNING'
              });
            } else if (
              hasPromptInjection(parsedSafety.data.advisorySummary) ||
              hasPromptInjection(parsedSafety.data.officialSource) ||
              containsRawPii(parsedSafety.data.advisorySummary, state.traveler, request)
            ) {
              safetyHandoffStatus = 'FAILED';
              warnings.push({
                code: 'SAFETY_AGENT_HANDOFF_FAILED',
                message: `Safety Agent advisory for '${safeDestDisplay}' contained unsafe injection or PII content and was quarantined.`,
                severity: 'WARNING'
              });
            } else {
              const overclaimRegex = new RegExp(
                `(?<!\\bnot\\s+|\\bnever\\s+)${SAFETY_GUARANTEE_REGEX.source}`,
                'gi'
              );
              let safeSummary = sanitizeUntrustedText(parsedSafety.data.advisorySummary, 600).sanitized;
              let safeOfficialSource = sanitizeUntrustedText(parsedSafety.data.officialSource, 200).sanitized;
              const hadOverclaim = overclaimRegex.test(safeSummary);
              if (hadOverclaim) {
                safeSummary = safeSummary.replace(overclaimRegex, '[official caution on file]');
                warnings.push({
                  code: 'SAFETY_AGENT_DELEGATION',
                  message: `Stripped unsupported absolute-safety overclaim from Safety Agent advisory summary for '${safeDestDisplay}'.`,
                  severity: 'WARNING'
                });
              }
              safeSummary = sanitizeDisplayText(safeSummary);
              safeOfficialSource = sanitizeDisplayText(safeOfficialSource);

              const advisoryAgeHours =
                advisoryTsCheck.ms !== undefined
                  ? (nowDate.getTime() - advisoryTsCheck.ms) / 3_600_000
                  : 0;
              const fetchAgeHours =
                safetyTsCheck.ms !== undefined
                  ? (nowDate.getTime() - safetyTsCheck.ms) / 3_600_000
                  : 0;
              const effectiveIsStale =
                parsedSafety.data.status === 'STALE' ||
                parsedSafety.data.isStale ||
                Math.max(advisoryAgeHours, fetchAgeHours) > DEFAULT_SAFETY_ADVISORY_FRESHNESS_HOURS;

              safetyAdvisory = {
                ...parsedSafety.data,
                status: effectiveIsStale ? 'STALE' : parsedSafety.data.status,
                isStale: effectiveIsStale,
                advisorySummary: safeSummary || `${parsedSafety.data.advisoryLevel ?? parsedSafety.data.status} advisory retrieved.`,
                officialSource: safeOfficialSource || 'Safety Agent Feed'
              };
              safetyHandoffStatus = 'COMPLETED';

              if (effectiveIsStale) {
                warnings.push({
                  code: 'SAFETY_AGENT_ADVISORY_STALE',
                  message: `Safety advisory for '${safeDestDisplay}' from safety_agent exceeds the ${DEFAULT_SAFETY_ADVISORY_FRESHNESS_HOURS}h freshness window or is marked stale; verify current official travel advisories.`,
                  severity: 'WARNING'
                });
              } else {
                warnings.push({
                  code: 'SAFETY_AGENT_DELEGATION',
                  message: `Safety advisory for '${safeDestDisplay}' retrieved from teammate-owned safety_agent (${parsedSafety.data.advisoryLevel ?? parsedSafety.data.status}).`,
                  severity: 'INFO'
                });
              }

              const parsedSrc = SourceReferenceSchema.safeParse({
                provider: isSafeProviderString(safetyFetch.provider, 1, 150) ? safetyFetch.provider.trim() : 'SafetyAgent',
                sourceType: safetyFetch.sourceType,
                retrievedAt: advisoryTsCheck.utcIso ?? safetyTsCheck.utcIso,
                confidence: effectiveIsStale ? 0.65 : 0.95
              });
              if (parsedSrc.success) safetySources.push(parsedSrc.data);
            }
          } catch (err) {
            safetyHandoffStatus = 'FAILED';
            warnings.push({
              code: 'SAFETY_AGENT_HANDOFF_FAILED',
              message: `Safety Agent invocation failed: ${sanitizeUntrustedDisplayParam((err as Error).message, 120)}; refusing to fabricate safety scores.`,
              severity: 'WARNING'
            });
          }
        } else {
          const safeDestDisplay = sanitizeUntrustedDisplayParam(destResolution.destinationName, 60);
          safetyHandoffStatus = 'PENDING_UNAVAILABLE';
          warnings.push({
            code: 'SAFETY_AGENT_DELEGATION',
            message: elevatedCatalogAdvisory
              ? `Catalog notes ${destResolution.destination!.advisoryLevel} for ${safeDestDisplay}; local_guide_agent does not compute safety scores and defers authoritative advisories to safety_agent (handoff pending).`
              : `Safety, crime, and scam assessments are owned by safety_agent (SRS-08), which is currently unavailable in standalone Local Guide mode; handoff is pending.`,
            severity: 'WARNING'
          });
        }
      }

      return {
        parsedIntent,
        destinationResolved: destResolution.resolved,
        destination: destResolution.destination,
        destinationId: destResolution.destinationId,
        destinationName: destResolution.destinationName,
        countryCode: destResolution.countryCode,
        safetyAdvisory,
        safetyHandoffStatus,
        effectiveAvoidTransitModes: resolvedPrefs.avoidTransitModes,
        effectivePreferredTransitModes: resolvedPrefs.preferredTransitModes,
        effectiveMobilityNeeds: resolvedPrefs.mobilityNeeds,
        effectiveDietaryRestrictions: resolvedPrefs.dietaryRestrictions,
        effectivePreferredLanguage: resolvedPrefs.preferredLanguage,
        activeRslVersion: resolvedPrefs.activeRslVersion,
        warnings,
        sources: safetySources
      };
    })
  );

  // Node 4: Retrieve Repository + Provider Knowledge, Sanitize Metadata, Quarantine & Detect Staleness
  graph.addNode(
    'retrieveLocalGuideKnowledge',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('retrieveLocalGuideKnowledge', async (state) => {
      if (state.accessDenied || state.error) return {};

      const nowDate = nowProvider();
      const nowIso = nowDate.toISOString();
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];

      if (!state.destinationResolved || state.destinationId.startsWith('unresolved')) {
        const safeDestDisplay = sanitizeUntrustedDisplayParam(state.destinationName || state.destinationId, 60);
        return {
          repoGuide: null,
          providerResult: null,
          mergedKnowledge: null,
          isDataUnavailable: true,
          unavailableReason: `Target destination '${safeDestDisplay}' is unresolved in verified destination catalog.`,
          isStaleData: false,
          hasFutureTimestamp: false,
          isSimulatedOnly: false,
          warnings: [
            {
              code: 'LOCAL_GUIDE_DATA_UNAVAILABLE',
              message: `No curated repository or upstream guide records available for unresolved destination '${safeDestDisplay}'.`,
              severity: 'CRITICAL'
            }
          ]
        };
      }

      let repoGuide: ILocalGuide | null = null;
      let hadInvalidRepoTimestamp = false;
      let hadFutureRepoTimestamp = false;
      let repoTopLevelValidIso: string | undefined;

      try {
        repoGuide = await repositoryContainer.localGuideRepository.getByDestinationId(state.destinationId);
        if (repoGuide) {
          const rawRepoTs = repoGuide.updatedAt ?? repoGuide.createdAt;
          if (rawRepoTs !== undefined) {
            const normRepoTs = normalizeIsoTimestampToUtc(rawRepoTs);
            if (!normRepoTs.valid || !normRepoTs.utcIso || normRepoTs.ms === undefined) {
              hadInvalidRepoTimestamp = true;
              warnings.push({
                code: 'INVALID_SOURCE_METADATA',
                message: `Local guide repository cache record for '${state.destinationId}' has invalid top-level timestamp '${sanitizeUntrustedDisplayParam(rawRepoTs, 40)}'; treated as unverified.`,
                affectedField: 'repository.updatedAt',
                severity: 'WARNING'
              });
            } else if (normRepoTs.ms > nowDate.getTime() + 60_000) {
              hadFutureRepoTimestamp = true;
              warnings.push({
                code: 'FUTURE_TIMESTAMP_DETECTED',
                message: `Local guide repository cache record for '${state.destinationId}' supplied future timestamp '${sanitizeUntrustedDisplayParam(rawRepoTs, 40)}'; treated as unverified.`,
                affectedField: 'repository.updatedAt',
                severity: 'WARNING'
              });
            } else {
              repoTopLevelValidIso = normRepoTs.utcIso;
            }
          }
        }
      } catch (err) {
        logger.warn({ destinationId: state.destinationId, err }, 'LocalGuideRepository lookup failed');
        warnings.push({
          code: 'LOCAL_GUIDE_REPOSITORY_ERROR',
          message: `Failed reading local guide repository for '${state.destinationId}': ${sanitizeUntrustedDisplayParam((err as Error).message, 120)}`,
          severity: 'WARNING'
        });
      }

      let rawProviderResult: unknown = null;
      try {
        rawProviderResult = await provider.fetchLocalGuide({
          destinationId: state.destinationId,
          destinationName: state.destinationName,
          countryCode: state.countryCode,
          preferredLanguage: state.effectivePreferredLanguage,
          nowIso
        });
      } catch (err) {
        rawProviderResult = {
          success: false,
          providerName: provider.providerName,
          sourceType: 'SIMULATED_MOCK' as const,
          retrievedAt: nowIso,
          errorCode: 'UPSTREAM_ERROR' as const,
          errorMessage: `Provider exception: ${sanitizeUntrustedDisplayParam((err as Error).message, 120)}`
        };
      }

      // Safely normalize null/undefined/primitive/wrong-shape provider responses instead of crashing
      let providerResult: LocalGuideProviderResult;
      if (!rawProviderResult || typeof rawProviderResult !== 'object' || Array.isArray(rawProviderResult)) {
        providerResult = {
          success: false,
          providerName: provider.providerName,
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: nowIso,
          errorCode: 'MALFORMED_RESPONSE',
          errorMessage: `Upstream provider '${sanitizeDisplayText(provider.providerName)}' returned null or non-object response.`
        };
      } else {
        providerResult = rawProviderResult as LocalGuideProviderResult;
      }

      const sanitizedRef = sanitizeProviderSourceReference({
        providerResult,
        nowDate
      });
      warnings.push(...sanitizedRef.warnings);

      if (providerResult.success && (providerResult.guide || providerResult.rawGuidePayload)) {
        sources.push(sanitizedRef.sourceRef);
      } else if (!providerResult.success) {
        sources.push(sanitizedRef.sourceRef);
      }

      const merged = mergeAndValidateLocalGuideSources({
        destinationId: state.destinationId,
        countryCode: state.countryCode,
        repoGuide,
        providerResult,
        sanitizedProviderRef: sanitizedRef.sourceRef,
        hadInvalidProviderTimestamp: sanitizedRef.hadInvalidTimestamp,
        hadFutureProviderTimestamp: sanitizedRef.hadFutureTimestamp,
        hadInvalidRepoTimestamp,
        hadFutureRepoTimestamp,
        nowDate
      });
      warnings.push(...merged.warnings);

      if (repoGuide && merged.knowledge?.hadCacheHit) {
        const effectiveRepoTs = repoTopLevelValidIso ?? merged.knowledge?.newestVerificationIso;
        const hasValidRepoTs = Boolean(effectiveRepoTs);
        if (hasValidRepoTs && effectiveRepoTs) {
          const repoConfidence =
            hadInvalidRepoTimestamp ||
            hadFutureRepoTimestamp ||
            merged.knowledge?.hasFutureTimestamp ||
            merged.knowledge?.hasInvalidTimestamp
              ? 0.5
              : merged.knowledge?.isStale
                ? 0.65
                : 0.9;
          const repoSrcParsed = SourceReferenceSchema.safeParse({
            provider: 'LocalGuideRepository (JSON Cache)',
            sourceType: 'DATABASE_CACHE',
            retrievedAt: effectiveRepoTs,
            confidence: repoConfidence
          });
          if (repoSrcParsed.success) sources.unshift(repoSrcParsed.data);
        }
      }

      // Deduplicate singleton metadata warnings (e.g. FUTURE_TIMESTAMP_DETECTED emitted at sanitize + merge)
      const dedupWarnings: AgentWarning[] = [];
      const seenSingletonCodes = new Set<string>();
      const singletonCodes = new Set([
        'FUTURE_TIMESTAMP_DETECTED',
        'UNVERIFIED_TIMESTAMP_DATA',
        'SIMULATED_LOCAL_GUIDE_DATA',
        'LOCAL_GUIDE_DATA_UNAVAILABLE'
      ]);
      for (const w of warnings) {
        const dedupKey = singletonCodes.has(w.code) ? w.code : `${w.code}:${w.affectedField ?? ''}:${w.message}`;
        if (!seenSingletonCodes.has(dedupKey)) {
          seenSingletonCodes.add(dedupKey);
          dedupWarnings.push({ ...w, message: sanitizeDisplayText(w.message) });
        }
      }

      if (!merged.knowledge) {
        const isNotFound = providerResult.success && providerResult.errorCode === 'NOT_FOUND';
        const reason = !providerResult.success
          ? sanitizeDisplayText(providerResult.errorMessage ?? 'Upstream guide provider unavailable.')
          : isNotFound
            ? `No verified repository or provider records exist for '${state.destinationId}'.`
            : `All upstream records for '${state.destinationId}' failed integrity/destination quarantine.`;

        dedupWarnings.push({
          code: 'LOCAL_GUIDE_DATA_UNAVAILABLE',
          message: reason,
          severity: isNotFound ? 'WARNING' : 'CRITICAL'
        });

        return {
          repoGuide,
          providerResult,
          mergedKnowledge: null,
          isDataUnavailable: true,
          unavailableReason: reason,
          isStaleData: false,
          hasInvalidTimestamp: sanitizedRef.hadInvalidTimestamp || hadInvalidRepoTimestamp,
          hasFutureTimestamp: sanitizedRef.hadFutureTimestamp || hadFutureRepoTimestamp,
          isSimulatedOnly: false,
          warnings: dedupWarnings,
          sources
        };
      }

      return {
        repoGuide,
        providerResult,
        mergedKnowledge: merged.knowledge,
        isDataUnavailable: false,
        unavailableReason: null,
        isStaleData: merged.knowledge.isStale,
        hasInvalidTimestamp: merged.knowledge.hasInvalidTimestamp,
        hasFutureTimestamp: merged.knowledge.hasFutureTimestamp,
        isSimulatedOnly: merged.knowledge.isSimulatedOnly,
        warnings: dedupWarnings,
        sources
      };
    })
  );

  // Node 5: Build Constraint-Filtered Candidate & Persist Sanitized Working Memory
  graph.addNode(
    'applyConstraintsAndBuildCandidate',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('applyConstraintsAndBuildCandidate', async (state) => {
      if (state.accessDenied || state.error) return {};

      const parsedIntent = state.parsedIntent ?? parseLocalGuideIntent(state.request, [], state.destinationId);

      const { result, accessibilityStance, warnings } = buildFilteredLocalGuideCandidate({
        destinationId: state.destinationId,
        knowledge: state.mergedKnowledge,
        parsedIntent,
        request: state.request,
        avoidTransitModes: state.effectiveAvoidTransitModes,
        preferredTransitModes: state.effectivePreferredTransitModes,
        mobilityNeeds: state.effectiveMobilityNeeds,
        dietaryRestrictions: state.effectiveDietaryRestrictions,
        nowDate: nowProvider()
      });

      // Persist strictly sanitized, verified, PII-free working memory (never store untrusted raw destinationName or PII)
      if (!state.isDataUnavailable && state.destinationResolved) {
        try {
          const verifiedLabel = state.destination?.name ?? state.destinationId;
          const sanitizedDestLabel = sanitizeUntrustedText(verifiedLabel, 80).sanitized;
          const safeDestText =
            hasPromptInjection(verifiedLabel) ||
            containsRawPii(verifiedLabel, state.traveler, state.request)
              ? state.destinationId
              : sanitizedDestLabel;

          if (!hasPromptInjection(safeDestText) && !containsRawPii(safeDestText, state.traveler, state.request)) {
            await memoryService.saveWorkingMemory(
              state.userId,
              `local_guide_${state.destinationId}`,
              `Retrieved local guide for ${safeDestText} (${result.etiquetteAndRules.length} rules, ${result.transitGuidance.passOptions.length} transit passes).`,
              120
            );
          }
        } catch (err) {
          logger.debug({ userId: state.userId, err }, 'Non-fatal working memory write skipped');
        }
      }

      return {
        localGuideResult: result,
        candidateResult: result as unknown as Record<string, unknown>,
        accessibilityStance,
        warnings
      };
    })
  );

  // Node 6: RSI Evaluation Node
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('rsiEvaluation', async (state) => {
      if (state.accessDenied || state.error) {
        return {
          rsiDecision: 'TERMINATE_SUCCESS',
          isTerminated: true
        };
      }

      const canonicalRuleTypesByTopic: Record<string, EtiquetteItem['ruleType']> = {};
      for (const r of state.mergedKnowledge?.guide.etiquetteAndRules ?? []) {
        canonicalRuleTypesByTopic[r.topic] = r.ruleType;
      }

      const domainValidator = new LocalGuideDomainValidator({
        expectedDestinationId: state.destinationId,
        avoidTransitModes: state.effectiveAvoidTransitModes,
        mobilityNeeds: state.effectiveMobilityNeeds,
        translationRequired: state.parsedIntent?.translationHandoff.handoffRequired ?? false,
        isDataUnavailable: state.isDataUnavailable,
        isSimulatedOnly: state.isSimulatedOnly,
        officialSourcesOnlyRequested: state.parsedIntent?.officialSourcesOnlyRequested,
        statutoryOnlyRequested: state.parsedIntent?.statutoryOnlyRequested,
        customaryOnlyRequested: state.parsedIntent?.customaryOnlyRequested,
        canonicalRuleTypesByTopic,
        ruleSourcesByTopic: state.mergedKnowledge?.ruleSourcesByTopic,
        passSourcesByName: state.mergedKnowledge?.passSourcesByName,
        tippingSourceType: state.mergedKnowledge?.tippingSourceType,
        tippingSourceTypes: state.mergedKnowledge?.tippingSourceTypes,
        phrasesSourceType: state.mergedKnowledge?.phrasesSourceType,
        cacheEligibleAsOfficial: state.mergedKnowledge?.cacheEligibleAsOfficial,
        repoTopLevelInvalidOrFuture: state.mergedKnowledge?.repoTopLevelInvalidOrFuture,
        repoTopLevelStale: state.mergedKnowledge?.repoTopLevelStale,
        govFeedInvalidOrFuture: state.mergedKnowledge?.govFeedInvalidOrFuture,
        govSectionEligibleAsOfficial: state.mergedKnowledge?.govSectionEligibleAsOfficial,
        isStaleOrFuture: Boolean(state.isStaleData || state.hasFutureTimestamp),
        traveler: state.traveler,
        referenceNowIso: nowProvider().toISOString()
      });

      const decisionResult = await rsiController.evaluateIteration<LocalGuideAgentResult>(
        'local_guide_agent',
        state,
        [domainValidator]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision
      };
    })
  );

  // Node 7: Deterministic Refinement Node (Enforces hard constraints, official-only policy, quarantine & destination invariants)
  graph.addNode(
    'refineCandidate',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('refineCandidate', async (state) => {
      const prev = structuredClone(state.candidateResult as LocalGuideAgentResult);
      const nowDate = nowProvider();
      const avoidSet = new Set(state.effectiveAvoidTransitModes.map(normalizeTransitMode));
      const requiresStepFree =
        Boolean(state.parsedIntent?.stairsRestricted || state.parsedIntent?.mobilityFocused) ||
        state.effectiveMobilityNeeds.some((m) => /wheelchair|stair|step|mobility|elderly/i.test(m));
      const officialOnly = Boolean(state.parsedIntent?.officialSourcesOnlyRequested);
      const officialPolicy = state.mergedKnowledge
        ? buildOfficialPolicyFromKnowledge(state.mergedKnowledge)
        : {
            cacheEligibleAsOfficial: false,
            repoTopLevelInvalidOrFuture: true,
            repoTopLevelStale: true,
            govFeedInvalidOrFuture: true,
            govSectionEligibleAsOfficial: false
          };

      // Enforce destination identity invariant
      prev.destinationId = state.destinationId;

      const canonicalRuleTypes = new Map<string, EtiquetteItem['ruleType']>();
      for (const r of state.mergedKnowledge?.guide.etiquetteAndRules ?? []) {
        canonicalRuleTypes.set(r.topic, r.ruleType);
      }

      const repairedRules: EtiquetteItem[] = [];
      for (const rule of prev.etiquetteAndRules ?? []) {
        if (
          !isSafeProviderString(rule.topic, 2, MAX_GUIDE_LABEL_LENGTH) ||
          !isSafeProviderString(rule.guidanceText, 5, MAX_GUIDE_TEXT_LENGTH) ||
          !isSafeProviderString(rule.sourceCitation, 2, MAX_GUIDE_LABEL_LENGTH)
        ) {
          continue;
        }
        const normTs = normalizeIsoTimestampToUtc(rule.lastVerifiedAt);
        if (!normTs.valid || !normTs.utcIso) continue;

        if (officialOnly) {
          const ruleSrc = state.mergedKnowledge?.ruleSourcesByTopic?.[rule.topic];
          if (!isApprovedOfficialRule(rule, ruleSrc, nowDate, officialPolicy)) continue;
        }

        let ruleType = canonicalRuleTypes.get(rule.topic) ?? rule.ruleType;
        const hasPenalty = Boolean(rule.officialPenaltyIfApplicable?.trim());
        const penaltyText =
          /\b(?:statutory\s+law|statutory\s+fine|fine\s+up\s+to|prosecuted|imprisonment|mandatory\s+inspection\s+fine|violation\s+of\s+law)\b/i.test(
            rule.guidanceText
          );
        if ((ruleType === 'COURTESY_ADVICE' || ruleType === 'CUSTOMARY_NORM') && (hasPenalty || penaltyText)) {
          ruleType = 'MANDATORY_REGULATION';
        }
        if (state.parsedIntent?.customaryOnlyRequested && (ruleType === 'STATUTORY_LAW' || ruleType === 'MANDATORY_REGULATION')) {
          continue;
        }
        if (state.parsedIntent?.statutoryOnlyRequested && (ruleType === 'CUSTOMARY_NORM' || ruleType === 'COURTESY_ADVICE')) {
          continue;
        }
        repairedRules.push({ ...rule, ruleType, lastVerifiedAt: normTs.utcIso });
      }
      prev.etiquetteAndRules = sortEtiquetteRules(repairedRules, state.request, requiresStepFree);

      // Re-enforce official-sources-only, full-mode avoidance, valid ISO currency, non-empty whereToBuy & wheelchair limits
      prev.transitGuidance.passOptions = (prev.transitGuidance?.passOptions ?? []).filter((pass) => {
        if (officialOnly) {
          const passSrc = state.mergedKnowledge?.passSourcesByName?.[pass.passName];
          if (!isApprovedOfficialSectionSource(passSrc, officialPolicy)) {
            return false;
          }
        }
        if (!isValidCurrencyCode(pass.currency)) return false;
        if (!Number.isFinite(pass.fareAmount) || pass.fareAmount < 0) return false;
        if (!isSafeProviderString(pass.whereToBuy, 2, MAX_GUIDE_LABEL_LENGTH)) return false;
        if (!isSafeProviderString(pass.validityDuration, 1, MAX_GUIDE_LABEL_LENGTH)) return false;
        if (!isSafeProviderString(pass.validationRequirement, 5, MAX_GUIDE_TEXT_LENGTH)) return false;
        if (doesPassViolateAvoidModes(pass, avoidSet)) return false;
        if (
          requiresStepFree &&
          pass.transportModesCovered.map(normalizeTransitMode).includes('METRO') &&
          /\b(?:stairs\s+without\s+lifts|no\s+lifts)\b/i.test(prev.transitGuidance.generalAdvice)
        ) {
          return false;
        }
        return true;
      });

      const tippingKeys: Array<keyof LocalGuideAgentResult['tippingNorms']> = [
        'restaurants',
        'taxisAndRides',
        'hotelStaff'
      ];
      for (const k of tippingKeys) {
        const val = prev.tippingNorms[k];
        if (!val.startsWith('Unavailable') && !val.startsWith('Omitted') && !isSafeProviderString(val, 2, MAX_GUIDE_TEXT_LENGTH)) {
          prev.tippingNorms[k] = UNAVAILABLE_TIPPING_NOTICE;
        }
      }
      if (!isSafeProviderString(prev.transitGuidance.generalAdvice, 2, MAX_GUIDE_TEXT_LENGTH)) {
        prev.transitGuidance.generalAdvice = UNAVAILABLE_TRANSIT_NOTICE;
      }
      prev.scenarioPhrases = (prev.scenarioPhrases ?? []).filter(
        (sp) =>
          isSafeProviderString(sp.scenario, 2, MAX_GUIDE_LABEL_LENGTH) &&
          isSafeProviderString(sp.phraseOriginal, 1, MAX_GUIDE_LABEL_LENGTH) &&
          isSafeProviderString(sp.phoneticTransliteration, 1, MAX_GUIDE_LABEL_LENGTH) &&
          isSafeProviderString(sp.englishMeaning, 1, MAX_GUIDE_LABEL_LENGTH)
      );

      if (officialOnly) {
        for (const k of tippingKeys) {
          const tSrc =
            state.mergedKnowledge?.tippingSourceTypes?.[k] ?? state.mergedKnowledge?.tippingSourceType;
          if (!isApprovedOfficialSectionSource(tSrc, officialPolicy)) {
            prev.tippingNorms[k] = UNAVAILABLE_TIPPING_NOTICE;
          }
        }
        if (!isApprovedOfficialSectionSource(state.mergedKnowledge?.phrasesSourceType, officialPolicy)) {
          prev.scenarioPhrases = [];
        }
      }

      const splitFlagged = findCrossSectionInjectionUnitIds(buildResultCrossSectionUnits(prev));
      if (splitFlagged.size > 0) {
        prev.etiquetteAndRules = prev.etiquetteAndRules.filter((_, idx) => !splitFlagged.has(`rule:${idx}`));
        prev.transitGuidance.passOptions = prev.transitGuidance.passOptions.filter(
          (_, idx) => !splitFlagged.has(`pass:${idx}`)
        );
        prev.scenarioPhrases = prev.scenarioPhrases.filter((_, idx) => !splitFlagged.has(`phrase:${idx}`));
        if (splitFlagged.has('generalAdvice')) {
          prev.transitGuidance.generalAdvice = UNAVAILABLE_TRANSIT_NOTICE;
        }
        for (const k of tippingKeys) {
          if (splitFlagged.has(`tip:${k}`)) {
            prev.tippingNorms[k] = UNAVAILABLE_TIPPING_NOTICE;
          }
        }
      }

      const safeAdviceRegex = new RegExp(
        `(?<!\\bnot\\s+|\\bnever\\s+)${SAFETY_GUARANTEE_REGEX.source}`,
        'gi'
      );
      if (safeAdviceRegex.test(prev.transitGuidance.generalAdvice)) {
        prev.transitGuidance.generalAdvice = prev.transitGuidance.generalAdvice.replace(
          safeAdviceRegex,
          '[official caution on file]'
        );
      }

      if (
        (state.mergedKnowledge?.hasMissingTimestamps || (state.hasInvalidTimestamp && !state.mergedKnowledge?.newestVerificationIso)) &&
        !/UNVERIFIED_TIMESTAMP/i.test(prev.transitGuidance.generalAdvice)
      ) {
        prev.transitGuidance.generalAdvice = `${prev.transitGuidance.generalAdvice} [UNVERIFIED_TIMESTAMP — source timestamp invalid or missing; verify locally.]`;
      } else if (
        state.isStaleData &&
        !/stale|verified|verify|outdated|UNVERIFIED_TIMESTAMP/i.test(prev.transitGuidance.generalAdvice)
      ) {
        prev.transitGuidance.generalAdvice = `${prev.transitGuidance.generalAdvice} [Note: Verify local fares and regulations directly — source timestamps exceed 30-day freshness window.]`;
      }

      if (
        state.isSimulatedOnly &&
        prev.transitGuidance.passOptions.length > 0 &&
        !/simulated|mock|verify/i.test(prev.transitGuidance.generalAdvice)
      ) {
        prev.transitGuidance.generalAdvice = `${prev.transitGuidance.generalAdvice} [SIMULATED_MOCK — verify local fares.]`;
      }

      if (state.parsedIntent?.translationHandoff.handoffRequired) {
        prev.translationAgentHandoff = {
          handoffRequired: true,
          targetLanguage:
            prev.translationAgentHandoff?.targetLanguage ?? state.parsedIntent.translationHandoff.targetLanguage,
          untranslatedText:
            prev.translationAgentHandoff?.untranslatedText ?? state.parsedIntent.translationHandoff.untranslatedText
        };
      }

      return {
        localGuideResult: prev,
        candidateResult: prev as unknown as Record<string, unknown>
      };
    })
  );

  // Node 8: Format Validated AgentResponse
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<LocalGuideAgentState>('formatResponse', async (state) => {
      const request = state.request;
      const nowIso = nowProvider().toISOString();
      const elapsedMs = Math.max(0, Date.now() - (state.startedAtMs || Date.now()));

      if (state.accessDenied || state.error) {
        const failResult = buildEmptyUnavailableResult(
          state.destinationId && state.destinationId !== 'unresolved' ? state.destinationId : 'access_denied',
          state.parsedIntent?.translationHandoff.handoffRequired
            ? {
                handoffRequired: true,
                targetLanguage: state.parsedIntent.translationHandoff.targetLanguage,
                untranslatedText: state.parsedIntent.translationHandoff.untranslatedText
              }
            : undefined
        );

        const safeErrorMsg = sanitizeDisplayText(
          state.error?.message ?? 'Authorization or validation failure.'
        );
        const sanitizedWarnings = state.warnings.map((w) => ({
          ...w,
          message: sanitizeDisplayText(w.message)
        }));

        const failedResponse: AgentResponse<LocalGuideAgentResult> = {
          requestId: request.requestId,
          agent: 'local_guide_agent',
          agentVersion: '1.0.0',
          status: 'failed',
          structuredResult: failResult,
          naturalLanguageResponse: `Local guide request halted: ${safeErrorMsg}`,
          warnings: sanitizedWarnings,
          sources: state.sources,
          timestamps: {
            receivedAt: nowIso,
            processedAt: nowIso,
            completedAt: nowIso
          },
          schemaVersion: '2.0',
          trace: {
            traceId: request.requestId,
            spanId: crypto.randomUUID(),
            executionDurationMs: elapsedMs,
            rsiIterations: state.iterationCount,
            rslAppliedVersion: state.activeRslVersion
          }
        };

        return {
          finalResponse: failedResponse,
          naturalLanguageResponse: failedResponse.naturalLanguageResponse
        };
      }

      const bestCand = state.bestCandidateResult as LocalGuideAgentResult | undefined;
      const hasBest =
        bestCand !== undefined &&
        bestCand !== null &&
        typeof bestCand.destinationId === 'string' &&
        bestCand.destinationId === state.destinationId &&
        Array.isArray(bestCand.etiquetteAndRules);

      const finalStructured = hasBest
        ? bestCand
        : (state.candidateResult as LocalGuideAgentResult);

      // Revalidate destination identity invariance post-refinement
      if (finalStructured.destinationId !== state.destinationId) {
        finalStructured.destinationId = state.destinationId;
      }

      // Inspect provenance of surviving items actually present in finalStructured
      let returnedHasSim = false;
      let returnedHasNonSim = false;
      const ruleSrcMap = state.mergedKnowledge?.ruleSourcesByTopic ?? {};
      const passSrcMap = state.mergedKnowledge?.passSourcesByName ?? {};
      const tippingSrcMap = state.mergedKnowledge?.tippingSourceTypes ?? {};
      const fallbackTippingSrc = state.mergedKnowledge?.tippingSourceType;

      for (const r of finalStructured.etiquetteAndRules) {
        const s = ruleSrcMap[r.topic];
        if (s === 'SIMULATED_MOCK') returnedHasSim = true;
        else if (s) returnedHasNonSim = true;
      }
      for (const p of finalStructured.transitGuidance.passOptions) {
        const s = passSrcMap[p.passName];
        if (s === 'SIMULATED_MOCK') returnedHasSim = true;
        else if (s) returnedHasNonSim = true;
      }
      for (const k of ['restaurants', 'taxisAndRides', 'hotelStaff'] as const) {
        const val = finalStructured.tippingNorms[k];
        if (!val.startsWith('Unavailable') && !val.startsWith('Omitted')) {
          const s = tippingSrcMap[k] ?? fallbackTippingSrc;
          if (s === 'SIMULATED_MOCK') returnedHasSim = true;
          else if (s) returnedHasNonSim = true;
        }
      }
      if (finalStructured.scenarioPhrases.length > 0 && state.mergedKnowledge?.phrasesSourceType) {
        if (state.mergedKnowledge.phrasesSourceType === 'SIMULATED_MOCK') returnedHasSim = true;
        else returnedHasNonSim = true;
      }

      const effectiveSimulatedOnly =
        Boolean(state.isSimulatedOnly) || (returnedHasSim && !returnedHasNonSim);
      const effectiveMixedSupplement = !effectiveSimulatedOnly && returnedHasSim;

      const extraWarnings: AgentWarning[] = [];
      if (effectiveSimulatedOnly && !state.warnings.some((w) => w.code === 'SIMULATED_LOCAL_GUIDE_DATA')) {
        extraWarnings.push({
          code: 'SIMULATED_LOCAL_GUIDE_DATA',
          message:
            'Surviving local guide items come solely from SIMULATED_MOCK data and are not verified official facts.',
          severity: 'WARNING'
        });
      } else if (effectiveMixedSupplement) {
        extraWarnings.push({
          code: 'MIXED_SIMULATED_SUPPLEMENT',
          message:
            'Response combines verified DATABASE_CACHE entries with SIMULATED_MOCK supplement items (labeled [SIMULATED_MOCK] inline); verify simulated fares and custom notes locally.',
          severity: 'INFO'
        });
      }

      let executionStatus: ExecutionStatus = 'success';
      const hasCritical = state.warnings.some((w) => w.severity === 'CRITICAL');
      const hasQuarantined = (state.mergedKnowledge?.quarantinedCount ?? 0) > 0;
      const hasProviderError = Boolean(state.providerResult && !state.providerResult.success);
      const hasMobilityCaution = state.warnings.some(
        (w) => w.code === 'ACCESSIBILITY_STATUS_UNKNOWN' || w.code === 'MOBILITY_ACCESSIBILITY_CAVEAT'
      );
      const safetyPendingOrFailed =
        state.safetyHandoffStatus === 'PENDING_UNAVAILABLE' || state.safetyHandoffStatus === 'FAILED';
      const hasStatusDowngradeWarning = state.warnings.some(
        (w) =>
          w.code === 'UNVERIFIED_TIMESTAMP_DATA' ||
          w.code === 'INVALID_SOURCE_METADATA' ||
          w.code === 'OFFICIAL_SOURCE_UNAVAILABLE' ||
          w.code === 'SAFETY_AGENT_ADVISORY_STALE' ||
          w.code === 'SAFETY_AGENT_HANDOFF_FAILED'
      );
      const officialOnlyEmpty =
        Boolean(state.parsedIntent?.officialSourcesOnlyRequested) &&
        (!state.mergedKnowledge?.hasOfficialSource ||
          (finalStructured.etiquetteAndRules.length === 0 &&
            finalStructured.transitGuidance.passOptions.length === 0));
      const hasBlockingDeficiency = (state.deficiencies ?? []).some((d) => d.severity === 'BLOCKING');
      const hasSecurityOrContaminationBlocking = (state.deficiencies ?? []).some(
        (d) =>
          d.severity === 'BLOCKING' &&
          /injection|quarantine|pii|safety\s+guarantees?/i.test(d.description)
      );
      if (hasBlockingDeficiency) {
        extraWarnings.push({
          code: 'RSI_BLOCKING_DEFICIENCY_UNRESOLVED',
          message:
            'One or more blocking validation checks remained unresolved after refinement; status downgraded and unverified details should be treated cautiously.',
          severity: 'CRITICAL'
        });
      }

      if (state.isDataUnavailable && !finalStructured.translationAgentHandoff?.handoffRequired) {
        executionStatus = hasProviderError ? 'failed' : 'partial';
      } else if (state.isDataUnavailable && finalStructured.translationAgentHandoff?.handoffRequired) {
        executionStatus = 'partial';
      } else if (hasSecurityOrContaminationBlocking) {
        executionStatus = 'failed';
      } else if (
        hasBlockingDeficiency ||
        hasCritical ||
        state.isStaleData ||
        state.hasInvalidTimestamp ||
        Boolean(state.mergedKnowledge?.hasMissingTimestamps) ||
        state.hasFutureTimestamp ||
        effectiveSimulatedOnly ||
        hasQuarantined ||
        hasProviderError ||
        hasMobilityCaution ||
        safetyPendingOrFailed ||
        hasStatusDowngradeWarning ||
        officialOnlyEmpty
      ) {
        executionStatus = 'partial';
      }

      const sanitizedBaseWarnings = state.warnings.map((w) => ({
        ...w,
        message: sanitizeDisplayText(w.message)
      }));

      const deterministicNl = buildDeterministicLocalGuideSummary({
        result: finalStructured,
        destinationName: state.destinationName || finalStructured.destinationId,
        countryCode: state.countryCode,
        destination: state.destination,
        safetyAdvisory: state.safetyAdvisory,
        safetyHandoffStatus: state.safetyHandoffStatus,
        warnings: [...sanitizedBaseWarnings, ...extraWarnings],
        isDataUnavailable: state.isDataUnavailable,
        isSimulatedOnly: effectiveSimulatedOnly,
        hasSimulatedSupplement: effectiveMixedSupplement,
        ruleSourcesByTopic: ruleSrcMap,
        passSourcesByName: passSrcMap,
        unavailableReason: state.unavailableReason,
        memories: state.recentMemories
      });

      let finalNl = deterministicNl;

      if (shouldAttemptAiPersonalization && !state.isDataUnavailable) {
        try {
          const aiSummary = await personalization.generatePersonalizedResponse(
            'local_guide_agent',
            state.parsedIntent?.sanitizedUserMessage ?? request.userMessage,
            finalStructured,
            {
              preferredLanguage: state.effectivePreferredLanguage,
              verbosity: 'CONCISE',
              tone: 'WARM_AND_SUPPORTIVE',
              includeUncertaintyDisclosures: true
            }
          );

          const isRawJsonFallback = aiSummary.startsWith('Here are the validated details');
          if (!isRawJsonFallback) {
            const check = verifyPersonalizedSummaryGrounded({
              summary: aiSummary,
              candidate: finalStructured,
              request,
              traveler: state.traveler,
              isDataUnavailable: state.isDataUnavailable,
              destinationName: state.destinationName,
              countryCode: state.countryCode,
              accessibilityStance: state.accessibilityStance,
              isSimulatedOnly: effectiveSimulatedOnly,
              hasSimulatedSupplement: effectiveMixedSupplement,
              hasVerifiedLiveGovernmentFeed: Boolean(state.mergedKnowledge?.hasVerifiedLiveGovernmentFeed),
              safetyHandoffPending: safetyPendingOrFailed
            });

            if (check.grounded) {
              let acceptedNl = sanitizeDisplayText(aiSummary);
              if (
                effectiveSimulatedOnly &&
                !acceptedNl.startsWith('> **Provenance Notice (`SIMULATED_MOCK`):**')
              ) {
                acceptedNl = `> **Provenance Notice (\`SIMULATED_MOCK\`):** Items below originate from simulated/mock local guide data rather than a live official government feed; treat statutory citations and fares as provisional and verify locally.\n\n${acceptedNl}`;
              } else if (
                effectiveMixedSupplement &&
                !acceptedNl.startsWith('> **Mixed Provenance Notice:**')
              ) {
                acceptedNl = `> **Mixed Provenance Notice:** Cached repository records are supplemented with provisional \`SIMULATED_MOCK\` items; verify simulated statutory citations and fares locally.\n\n${acceptedNl}`;
              }
              finalNl = acceptedNl;
            } else {
              extraWarnings.push({
                code: 'NL_SUMMARY_GROUNDED_FALLBACK',
                message: `Personalized AI summary rejected (${sanitizeDisplayText(check.reason ?? 'ungrounded')}); reverted to grounded structured summary.`,
                severity: 'WARNING'
              });
            }
          }
        } catch (err) {
          logger.debug({ err }, 'AI personalization failed cleanly; keeping deterministic grounded summary');
        }
      }

      const combinedWarnings = [...sanitizedBaseWarnings, ...extraWarnings];

      const response: AgentResponse<LocalGuideAgentResult> = {
        requestId: request.requestId,
        agent: 'local_guide_agent',
        agentVersion: '1.0.0',
        status: executionStatus,
        structuredResult: finalStructured,
        naturalLanguageResponse: finalNl,
        warnings: combinedWarnings,
        sources: state.sources,
        evaluationMetadata: {
          evaluationId: `eval_${request.requestId}_${state.iterationCount}`,
          qualityScore: state.qualityScore,
          iterations: state.iterationCount,
          deficiencies: state.deficiencies,
          refinementDirectives: state.refinementDirectives
        },
        timestamps: {
          receivedAt: nowIso,
          processedAt: nowIso,
          completedAt: nowIso
        },
        schemaVersion: '2.0',
        trace: {
          traceId: request.requestId,
          spanId: crypto.randomUUID(),
          executionDurationMs: elapsedMs,
          rsiIterations: state.iterationCount,
          rsiFinalScore: state.qualityScore,
          rslAppliedVersion: state.activeRslVersion
        }
      };

      return {
        warnings: extraWarnings,
        finalResponse: response,
        naturalLanguageResponse: finalNl
      };
    })
  );

  // Wire Graph Topology
  (graph as any).addEdge(START, 'retrieveContext');

  (graph as any).addConditionalEdges('retrieveContext', (state: LocalGuideAgentState) => {
    if (state.accessDenied || state.error) {
      return 'formatResponse';
    }
    return 'retrievePreferencesAndMemory';
  });

  (graph as any).addConditionalEdges('retrievePreferencesAndMemory', (state: LocalGuideAgentState) => {
    if (state.accessDenied || state.error) {
      return 'formatResponse';
    }
    return 'understandIntent';
  });

  (graph as any).addEdge('understandIntent', 'retrieveLocalGuideKnowledge');
  (graph as any).addEdge('retrieveLocalGuideKnowledge', 'applyConstraintsAndBuildCandidate');
  (graph as any).addEdge('applyConstraintsAndBuildCandidate', 'rsiEvaluation');

  (graph as any).addConditionalEdges('rsiEvaluation', (state: LocalGuideAgentState) => {
    if (state.rsiDecision === 'REFINE' && !state.isTerminated && !state.error && !state.accessDenied) {
      return 'refineCandidate';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineCandidate', 'rsiEvaluation');
  (graph as any).addEdge('formatResponse', END);

  const checkpointer = deps?.useCheckpointer === false ? undefined : new MemorySaver();
  return graph.compile({ checkpointer });
}
