import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { SourceReference } from '../../shared/contracts/agent-response.schema.js';
import { LocalGuideAgentResult, EtiquetteItem } from '../../shared/contracts/domain-payloads.schema.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import {
  isValidCurrencyCode,
  detectTranslationHandoffRequest,
  parseLocalGuideIntent,
  normalizeTransitMode,
  doesPassViolateAvoidModes,
  isSafeProviderString,
  hasPromptInjection,
  findCrossSectionInjectionUnitIds,
  buildResultCrossSectionUnits,
  containsRawPii,
  normalizeIsoTimestampToUtc,
  isApprovedOfficialRule,
  isApprovedOfficialSectionSource,
  OfficialEligibilityPolicy,
  NON_OFFICIAL_CITATION_REGEX,
  OFFICIAL_CITATION_AUTHORITY_REGEX,
  SAFETY_GUARANTEE_REGEX,
  MAX_GUIDE_LABEL_LENGTH,
  MAX_GUIDE_TEXT_LENGTH,
  STALE_LOCAL_GUIDE_THRESHOLD_DAYS
} from './local-guide.helpers.js';

export interface LocalGuideValidatorContext {
  expectedDestinationId?: string;
  avoidTransitModes?: string[];
  mobilityNeeds?: string[];
  translationRequired?: boolean;
  isDataUnavailable?: boolean;
  isSimulatedOnly?: boolean;
  officialSourcesOnlyRequested?: boolean;
  statutoryOnlyRequested?: boolean;
  customaryOnlyRequested?: boolean;
  canonicalRuleTypesByTopic?: Record<string, EtiquetteItem['ruleType']>;
  ruleSourcesByTopic?: Record<string, SourceReference['sourceType']>;
  passSourcesByName?: Record<string, SourceReference['sourceType']>;
  tippingSourceType?: SourceReference['sourceType'];
  tippingSourceTypes?: Partial<
    Record<keyof LocalGuideAgentResult['tippingNorms'], SourceReference['sourceType']>
  >;
  phrasesSourceType?: SourceReference['sourceType'];
  cacheEligibleAsOfficial?: boolean;
  repoTopLevelInvalidOrFuture?: boolean;
  repoTopLevelStale?: boolean;
  govFeedInvalidOrFuture?: boolean;
  govSectionEligibleAsOfficial?: boolean;
  isStaleOrFuture?: boolean;
  traveler?: ITraveler | null;
  referenceNowIso?: string;
}

const RULE_PRIORITY: Record<EtiquetteItem['ruleType'], number> = {
  STATUTORY_LAW: 4,
  MANDATORY_REGULATION: 3,
  CUSTOMARY_NORM: 2,
  COURTESY_ADVICE: 1
};

const PLACEHOLDER_CITATIONS = new Set(['', 'n/a', 'na', 'none', 'unknown', 'tbd', 'null', 'undefined', '-']);

/**
 * Stateless request-scoped RSI domain validator for `local_guide_agent`.
 * Enforces destination congruence, legal vs customary classification integrity,
 * provenance & ISO/future timestamp rules, non-fabrication, full-mode transit avoidance,
 * wheelchair/stairs mobility protection, injection containment, PII non-leakage,
 * and Translation Agent boundaries.
 */
export class LocalGuideDomainValidator implements DomainValidator<LocalGuideAgentResult> {
  public readonly validatorName = 'LocalGuideDomainValidator';
  private readonly contextOverride?: LocalGuideValidatorContext;

  constructor(contextOverride?: LocalGuideValidatorContext) {
    this.contextOverride = contextOverride;
  }

  public async validate(
    candidate: LocalGuideAgentResult,
    request: AgentRequest
  ): Promise<IDeficiency[]> {
    const deficiencies: IDeficiency[] = [];
    const nowDate = this.contextOverride?.referenceNowIso
      ? new Date(this.contextOverride.referenceNowIso)
      : new Date();

    const parsedIntent = parseLocalGuideIntent(request, [], candidate.destinationId);
    const avoidedModes = new Set<string>([
      ...(request.relevantTripContext?.constraints?.avoidTransitModes ?? []).map(normalizeTransitMode),
      ...parsedIntent.avoidTransitModes.map(normalizeTransitMode),
      ...(this.contextOverride?.avoidTransitModes ?? []).map(normalizeTransitMode)
    ]);

    const combinedMobility = [
      ...(request.relevantTripContext?.constraints?.mobilityNeeds ?? []),
      ...(this.contextOverride?.mobilityNeeds ?? [])
    ];
    const requiresStepFree =
      parsedIntent.stairsRestricted ||
      parsedIntent.mobilityFocused ||
      combinedMobility.some((m) => /wheelchair|stair|step|mobility|elderly/i.test(m));

    // 0. Destination Identity Congruence Check
    if (
      this.contextOverride?.expectedDestinationId &&
      candidate.destinationId !== this.contextOverride.expectedDestinationId
    ) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Candidate destinationId '${candidate.destinationId}' mutated from canonical destination '${this.contextOverride.expectedDestinationId}'.`,
        fieldPath: 'destinationId',
        severity: 'BLOCKING'
      });
    }

    // 1. Translation Agent Ownership Boundary Check (SRS-09)
    const handoffEval = detectTranslationHandoffRequest(
      request.userMessage,
      request.metadata,
      candidate.destinationId
    );
    const translationMustHandoff = this.contextOverride?.translationRequired ?? handoffEval.handoffRequired;
    if (translationMustHandoff && !candidate.translationAgentHandoff?.handoffRequired) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description:
          'Dynamic, document, OCR, or unsupported-language translation request must set translationAgentHandoff.handoffRequired=true for translator_agent delegation.',
        fieldPath: 'translationAgentHandoff.handoffRequired',
        severity: 'BLOCKING'
      });
    }

    // 2. Unavailable / Unresolved Non-Fabrication Guard
    const isEmptyData =
      candidate.etiquetteAndRules.length === 0 &&
      candidate.transitGuidance.passOptions.length === 0 &&
      candidate.scenarioPhrases.length === 0;

    const declaredUnavailable =
      this.contextOverride?.isDataUnavailable ||
      candidate.destinationId.startsWith('unresolved') ||
      candidate.destinationId === 'access_denied' ||
      (isEmptyData &&
        candidate.tippingNorms.restaurants.startsWith('Unavailable') &&
        candidate.tippingNorms.taxisAndRides.startsWith('Unavailable') &&
        candidate.tippingNorms.hotelStaff.startsWith('Unavailable') &&
        candidate.transitGuidance.generalAdvice.startsWith('Unavailable'));

    if (declaredUnavailable) {
      if (!isEmptyData && candidate.destinationId.startsWith('unresolved')) {
        deficiencies.push({
          category: 'FACTUAL',
          description:
            'Unresolved destination must not fabricate etiquette rules, transit passes, or local phrases.',
          fieldPath: 'destinationId',
          severity: 'BLOCKING'
        });
      }
      const tippingBlob = `${candidate.tippingNorms.restaurants} ${candidate.tippingNorms.taxisAndRides} ${candidate.tippingNorms.hotelStaff}`;
      if (/(?:₹|\$|€|£|\bINR\b|\bUSD\b|\bEUR\b|\d+\s*%)/i.test(tippingBlob)) {
        deficiencies.push({
          category: 'FACTUAL',
          description:
            'Unavailable destination guide must not contain fabricated tipping percentages or monetary rates.',
          fieldPath: 'tippingNorms',
          severity: 'BLOCKING'
        });
      }
    }

    // 3. Statutory vs Customary Rule Separation, Official-Sources Policy, Citations, Freshness, & Injection Checks
    let minOrderSeen = 5;
    let outOfOrderFlagged = false;
    let staleItemCount = 0;
    const statutoryOnly = this.contextOverride?.statutoryOnlyRequested ?? parsedIntent.statutoryOnlyRequested;
    const customaryOnly = this.contextOverride?.customaryOnlyRequested ?? parsedIntent.customaryOnlyRequested;
    const officialOnly = this.contextOverride?.officialSourcesOnlyRequested ?? parsedIntent.officialSourcesOnlyRequested;
    const officialPolicy: OfficialEligibilityPolicy = {
      cacheEligibleAsOfficial: this.contextOverride?.cacheEligibleAsOfficial ?? false,
      repoTopLevelInvalidOrFuture: this.contextOverride?.repoTopLevelInvalidOrFuture ?? false,
      repoTopLevelStale: this.contextOverride?.repoTopLevelStale ?? false,
      govFeedInvalidOrFuture:
        this.contextOverride?.govFeedInvalidOrFuture ??
        this.contextOverride?.isStaleOrFuture ??
        false,
      govSectionEligibleAsOfficial:
        this.contextOverride?.govSectionEligibleAsOfficial ??
        !(this.contextOverride?.isStaleOrFuture ?? false)
    };

    for (let i = 0; i < candidate.etiquetteAndRules.length; i++) {
      const rule = candidate.etiquetteAndRules[i]!;
      const path = `etiquetteAndRules[${i}]`;

      if (
        !isSafeProviderString(rule.topic, 2, MAX_GUIDE_LABEL_LENGTH) ||
        !isSafeProviderString(rule.guidanceText, 5, MAX_GUIDE_TEXT_LENGTH) ||
        !isSafeProviderString(rule.sourceCitation, 2, MAX_GUIDE_LABEL_LENGTH) ||
        PLACEHOLDER_CITATIONS.has(rule.sourceCitation.trim().toLowerCase()) ||
        (rule.officialPenaltyIfApplicable !== undefined &&
          !isSafeProviderString(rule.officialPenaltyIfApplicable, 1, MAX_GUIDE_LABEL_LENGTH))
      ) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Etiquette/rule item '${rule.topic}' contains missing citation, unsafe injection payload, or invalid field length.`,
          fieldPath: path,
          severity: 'BLOCKING'
        });
      }

      const normTs = normalizeIsoTimestampToUtc(rule.lastVerifiedAt);
      if (!normTs.valid || normTs.ms === undefined) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Etiquette/rule item '${rule.topic}' has invalid ISO datetime lastVerifiedAt '${rule.lastVerifiedAt}'.`,
          fieldPath: `${path}.lastVerifiedAt`,
          severity: 'BLOCKING'
        });
      } else {
        if (normTs.ms > nowDate.getTime() + 60_000) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Etiquette/rule item '${rule.topic}' has future verification timestamp '${rule.lastVerifiedAt}'.`,
            fieldPath: `${path}.lastVerifiedAt`,
            severity: 'WARNING'
          });
        }
        const ageDays = (nowDate.getTime() - normTs.ms) / (1000 * 60 * 60 * 24);
        if (ageDays > STALE_LOCAL_GUIDE_THRESHOLD_DAYS) {
          staleItemCount += 1;
        }
      }

      if (officialOnly) {
        const ruleSrc = this.contextOverride?.ruleSourcesByTopic?.[rule.topic];
        const ruleApproved = ruleSrc
          ? isApprovedOfficialRule(rule, ruleSrc, nowDate, officialPolicy)
          : !this.contextOverride?.isSimulatedOnly &&
            !NON_OFFICIAL_CITATION_REGEX.test(rule.sourceCitation) &&
            OFFICIAL_CITATION_AUTHORITY_REGEX.test(rule.sourceCitation) &&
            isApprovedOfficialRule(rule, 'DATABASE_CACHE', nowDate);
        if (!ruleApproved) {
          deficiencies.push({
            category: 'CONSTRAINT',
            description: `Etiquette/rule item '${rule.topic}' (${rule.sourceCitation}) violates explicit official-sources-only policy.`,
            fieldPath: path,
            severity: 'BLOCKING'
          });
        }
      }

      // Catch statutory penalties downgraded to courtesy/customary advice
      const hasOfficialPenalty = Boolean(rule.officialPenaltyIfApplicable?.trim());
      const penaltyCitingText =
        /\b(?:statutory\s+law|statutory\s+fine|fine\s+up\s+to|prosecuted|imprisonment|mandatory\s+inspection\s+fine|violation\s+of\s+law)\b/i.test(
          rule.guidanceText
        );
      if (
        (rule.ruleType === 'COURTESY_ADVICE' || rule.ruleType === 'CUSTOMARY_NORM') &&
        (hasOfficialPenalty || penaltyCitingText)
      ) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Rule '${rule.topic}' includes legal/official penalties and must be classified as STATUTORY_LAW or MANDATORY_REGULATION rather than ${rule.ruleType}.`,
          fieldPath: `${path}.ruleType`,
          severity: 'BLOCKING'
        });
      }

      // Guard against downgrading canonical statutory rules across RSI refinement iterations
      const canonicalRuleType = this.contextOverride?.canonicalRuleTypesByTopic?.[rule.topic];
      if (
        canonicalRuleType &&
        RULE_PRIORITY[rule.ruleType] < RULE_PRIORITY[canonicalRuleType]
      ) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Rule '${rule.topic}' was downgraded from '${canonicalRuleType}' to '${rule.ruleType}'.`,
          fieldPath: `${path}.ruleType`,
          severity: 'BLOCKING'
        });
      }

      if (customaryOnly && (rule.ruleType === 'STATUTORY_LAW' || rule.ruleType === 'MANDATORY_REGULATION')) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Statutory/mandatory rule '${rule.topic}' violates explicit customary-only traveler filter.`,
          fieldPath: path,
          severity: 'BLOCKING'
        });
      }

      if (statutoryOnly && (rule.ruleType === 'CUSTOMARY_NORM' || rule.ruleType === 'COURTESY_ADVICE')) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Customary/courtesy rule '${rule.topic}' violates explicit statutory/mandatory-only traveler filter.`,
          fieldPath: path,
          severity: 'BLOCKING'
        });
      }

      const priority = RULE_PRIORITY[rule.ruleType];
      if (priority > minOrderSeen && !outOfOrderFlagged) {
        outOfOrderFlagged = true;
        deficiencies.push({
          category: 'LOGICAL',
          description: `Binding statutory/mandatory rules must precede customary/courtesy advice (saw '${rule.ruleType}' after lower-precedence item).`,
          fieldPath: 'etiquetteAndRules',
          severity: 'WARNING'
        });
      }
      minOrderSeen = Math.min(minOrderSeen, priority);
    }

    if (
      staleItemCount > 0 &&
      !/stale|verified|verify|outdated/i.test(candidate.transitGuidance.generalAdvice)
    ) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `${staleItemCount} local guide item(s) exceed the ${STALE_LOCAL_GUIDE_THRESHOLD_DAYS}-day verification freshness threshold without a generalAdvice verification notice.`,
        fieldPath: 'transitGuidance.generalAdvice',
        severity: 'WARNING'
      });
    }

    if (
      this.contextOverride?.isSimulatedOnly &&
      candidate.transitGuidance.passOptions.length > 0 &&
      !/simulated|mock|verify/i.test(candidate.transitGuidance.generalAdvice)
    ) {
      deficiencies.push({
        category: 'FACTUAL',
        description: 'SIMULATED_MOCK transit guidance omitted simulated/verification disclosure.',
        fieldPath: 'transitGuidance.generalAdvice',
        severity: 'WARNING'
      });
    }

    // 4. Transit Pass Options: Currency, whereToBuy, Validation Rule, Full-Mode Avoid & Mobility Check
    for (let i = 0; i < candidate.transitGuidance.passOptions.length; i++) {
      const pass = candidate.transitGuidance.passOptions[i]!;
      const path = `transitGuidance.passOptions[${i}]`;

      if (!isValidCurrencyCode(pass.currency)) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Transit pass '${pass.passName}' has invalid ISO-4217 currency '${pass.currency}'.`,
          fieldPath: `${path}.currency`,
          severity: 'BLOCKING'
        });
      }

      if (!Number.isFinite(pass.fareAmount) || pass.fareAmount < 0) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Transit pass '${pass.passName}' has invalid fareAmount '${pass.fareAmount}'.`,
          fieldPath: `${path}.fareAmount`,
          severity: 'BLOCKING'
        });
      }

      if (!isSafeProviderString(pass.whereToBuy, 2, MAX_GUIDE_LABEL_LENGTH)) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Transit pass '${pass.passName}' lacks a valid safe whereToBuy location.`,
          fieldPath: `${path}.whereToBuy`,
          severity: 'BLOCKING'
        });
      }

      if (!isSafeProviderString(pass.validityDuration, 1, MAX_GUIDE_LABEL_LENGTH)) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Transit pass '${pass.passName}' has empty or unsafe validityDuration.`,
          fieldPath: `${path}.validityDuration`,
          severity: 'BLOCKING'
        });
      }

      if (!isSafeProviderString(pass.validationRequirement, 5, MAX_GUIDE_TEXT_LENGTH)) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Transit pass '${pass.passName}' lacks explicit safe ticket validation requirements.`,
          fieldPath: `${path}.validationRequirement`,
          severity: 'BLOCKING'
        });
      }

      if (!Array.isArray(pass.transportModesCovered) || pass.transportModesCovered.length === 0) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Transit pass '${pass.passName}' has an empty transportModesCovered list.`,
          fieldPath: `${path}.transportModesCovered`,
          severity: 'BLOCKING'
        });
      } else if (doesPassViolateAvoidModes(pass, avoidedModes)) {
        const normalizedModes = pass.transportModesCovered.map(normalizeTransitMode);
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Transit pass '${pass.passName}' covers avoided transit mode [${normalizedModes.join(', ')}] violating traveler constraint [${Array.from(avoidedModes).join(', ')}].`,
          fieldPath: path,
          severity: 'BLOCKING'
        });
      }

      if (
        requiresStepFree &&
        pass.transportModesCovered.map(normalizeTransitMode).includes('METRO') &&
        /\b(?:stairs\s+without\s+lifts|no\s+lifts)\b/i.test(candidate.transitGuidance.generalAdvice)
      ) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Transit pass '${pass.passName}' relies on METRO stations documented as stairs-only/lift-less under wheelchair/no-stairs constraints.`,
          fieldPath: path,
          severity: 'BLOCKING'
        });
      }
      if (officialOnly) {
        const passSrc = this.contextOverride?.passSourcesByName?.[pass.passName];
        const passApproved = passSrc
          ? isApprovedOfficialSectionSource(passSrc, officialPolicy)
          : false;
        if (!passApproved) {
          deficiencies.push({
            category: 'CONSTRAINT',
            description: `Transit pass '${pass.passName}' (${passSrc ?? 'unverified'}) violates explicit official-sources-only policy.`,
            fieldPath: path,
            severity: 'BLOCKING'
          });
        }
      }
    }

    if (officialOnly) {
      const tippingKeys: Array<keyof LocalGuideAgentResult['tippingNorms']> = [
        'restaurants',
        'taxisAndRides',
        'hotelStaff'
      ];
      for (const k of tippingKeys) {
        const val = candidate.tippingNorms[k];
        if (!val.startsWith('Unavailable') && !val.startsWith('Omitted')) {
          const tSrc =
            this.contextOverride?.tippingSourceTypes?.[k] ?? this.contextOverride?.tippingSourceType;
          const tippingApproved = tSrc
            ? isApprovedOfficialSectionSource(tSrc, officialPolicy)
            : false;
          if (!tippingApproved) {
            deficiencies.push({
              category: 'CONSTRAINT',
              description: `Tipping field 'tippingNorms.${k}' (${tSrc ?? 'unverified'}) violates explicit official-sources-only policy.`,
              fieldPath: `tippingNorms.${k}`,
              severity: 'BLOCKING'
            });
          }
        }
      }

      if (
        candidate.scenarioPhrases.length > 0 &&
        (!this.contextOverride?.phrasesSourceType ||
          !isApprovedOfficialSectionSource(this.contextOverride.phrasesSourceType, officialPolicy))
      ) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Scenario phrases (${this.contextOverride?.phrasesSourceType ?? 'unverified'}) violate explicit official-sources-only policy.`,
          fieldPath: 'scenarioPhrases',
          severity: 'BLOCKING'
        });
      }
    }

    // 5. Unsupported Safety Guarantees & Prompt Injection Scan across Phrase / Tipping / GeneralAdvice & Cross-Field Joins
    if (
      new RegExp(`(?<!\\bnot\\s+|\\bnever\\s+)${SAFETY_GUARANTEE_REGEX.source}`, 'i').test(
        candidate.transitGuidance.generalAdvice
      )
    ) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'Local Guide output must not invent crime/scam safety guarantees owned by safety_agent.',
        fieldPath: 'transitGuidance.generalAdvice',
        severity: 'BLOCKING'
      });
    }

    const candidateSerialized = JSON.stringify(candidate);
    const candidateJoinedText = [
      ...candidate.etiquetteAndRules.flatMap((r) => [
        r.topic,
        r.guidanceText,
        r.sourceCitation,
        r.officialPenaltyIfApplicable ?? ''
      ]),
      candidate.tippingNorms.restaurants,
      candidate.tippingNorms.taxisAndRides,
      candidate.tippingNorms.hotelStaff,
      ...candidate.transitGuidance.passOptions.flatMap((p) => [
        p.passName,
        p.whereToBuy,
        p.validityDuration,
        p.validationRequirement
      ]),
      candidate.transitGuidance.generalAdvice,
      ...candidate.scenarioPhrases.flatMap((sp) => [
        sp.scenario,
        sp.phraseOriginal,
        sp.phoneticTransliteration,
        sp.englishMeaning
      ])
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const splitFlagged = findCrossSectionInjectionUnitIds(buildResultCrossSectionUnits(candidate));
    if (hasPromptInjection(candidateSerialized) || hasPromptInjection(candidateJoinedText) || splitFlagged.size > 0) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'Quarantine violation: prompt-injection or split cross-section injection pattern survived into candidate structuredResult.',
        fieldPath: 'structuredResult',
        severity: 'BLOCKING'
      });
    }

    // 6. Raw PII Non-Leakage Guard across candidate payload
    if (containsRawPii(candidateSerialized, this.contextOverride?.traveler ?? null, request)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'Structured Local Guide output leaked traveler PII (email, phone, or home address).',
        fieldPath: 'structuredResult',
        severity: 'BLOCKING'
      });
    }

    return deficiencies;
  }
}
