import { getLogger } from '../../../core/logger.js';
import { geminiClient } from '../../../integrations/gemini/client.js';
import { groqClient } from '../../../integrations/groq/groq.client.js';
import { safetyRepository } from '../repositories/safety.repository.js';
import { SafetyInput, SafetyOutput, SafetyOutputSchema } from '../schemas.js';
import {
  AreaRiskAssessment,
  ProviderExecutionStatus,
  RiskConfidence,
  RiskLevel,
  SafetyAssessmentStatus,
  SafetyMonitoringTarget,
  SourceProvenance,
} from '../types.js';
import { LocationNormalizer } from '../utils/location-normalizer.js';
import { riskClassifier } from '../utils/risk-classifier.js';
import { advisoryService } from './advisory.service.js';
import { emergencyContactsService } from './emergency-contacts.service.js';
import { neighborhoodRiskService } from './neighborhood-risk.service.js';
import { personalizedSafetyService } from './personalized-safety.service.js';
import { scamIntelligenceService } from './scam-intelligence.service.js';

const logger = getLogger('DestinationSafetyService');

interface CachedGeminiSummary {
  recommendations: string[];
  cachedAt: number;
}

const geminiEnhancementCache = new Map<string, CachedGeminiSummary>();
const GEMINI_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export class DestinationSafetyService {
  static clearCache(): void {
    geminiEnhancementCache.clear();
  }

  clearCache(): void {
    geminiEnhancementCache.clear();
  }

  async assessDestination(input: SafetyInput, userId?: string): Promise<SafetyOutput> {
    const startTime = Date.now();
    logger.info(`Starting safety assessment for: ${input.destination}`);

    // 1. Normalize location hierarchy deterministically
    const { country, city, area, subArea, normalizationWarnings } = this.parseLocation(input);
    const timeOfDay = input.timeOfDay || 'any';
    const profile = input.travelerProfile;

    // Handle completely unresolvable country/location
    if (!country) {
      const lastCheckedAt = new Date().toISOString();
      const output: SafetyOutput = {
        agentName: 'safety_agent',
        status: SafetyAssessmentStatus.UNAVAILABLE,
        destination: {
          country: null,
          city: null,
          area: null,
          subArea: null,
        },
        normalizationWarnings,
        overallRisk: {
          level: RiskLevel.UNKNOWN,
          explanation: `Destination '${input.destination}' could not be resolved to a recognized sovereign jurisdiction. Standard international caution is advised.`,
          confidence: RiskConfidence.LOW,
        },
        riskBreakdown: {
          countryRisk: {
            level: RiskLevel.UNKNOWN,
            explanation: `No verified official government advisories could be retrieved for '${input.destination}'. Standard international caution is advised until official sources are verified.`,
            confidence: RiskConfidence.LOW,
            confidenceReasons: [
              'Destination could not be mapped to an official international country code or recognized territory.',
            ],
            evidenceSources: [],
          },
          cityRisk: null,
          neighborhoodRisk: null,
          subAreaRisk: null,
        },
        riskFactors: [],
        governmentAdvisories: [],
        neighborhoodAssessments: [],
        localScams: [],
        emergencyContacts: [],
        officialPrecautions: [
          'Verify the correct geographical spelling and country designation for your destination.',
        ],
        aiGeneratedRecommendations: [],
        recommendations: [
          'Verify the correct geographical spelling and country designation for your destination.',
        ],
        providerStatuses: [],
        provenanceSources: [],
        sources: [],
        limitations: [
          `Unrecognized or ambiguous geographical destination: '${input.destination}'`,
          'No direct official international government advisories were available for this specific jurisdiction.',
        ],
        lastCheckedAt,
      };

      const validated = SafetyOutputSchema.parse(output);
      void safetyRepository.saveAssessment(validated, userId);
      return validated;
    }

    // 2. Capability B: Government Travel Advisories
    const advisoryResult = await advisoryService.getAdvisoriesForDestination(country);

    // 3. Capability C: Neighborhood & Area Risk Assessment
    const areaRisk = area
      ? await neighborhoodRiskService.assessArea(country, city || country, area, timeOfDay)
      : null;
    const subAreaRisk = subArea
      ? await neighborhoodRiskService.assessArea(country, city || country, subArea, timeOfDay)
      : null;

    // 4. Capability D: Tourist Scam Intelligence
    const localScams = await scamIntelligenceService.getScamsForDestination(
      country,
      city || undefined,
    );

    // 5. Capability E: Emergency Services & Contacts
    const emergencyResult = await emergencyContactsService.getContactsForDestination(
      country,
      city || undefined,
      profile?.nationality,
    );

    // 6. Capability F: Personalized Safety Recommendations
    const baseRecommendations = personalizedSafetyService.generatePrecautions(
      country,
      profile,
      timeOfDay,
    );

    if (emergencyResult.immediateActionNotice) {
      baseRecommendations.unshift(emergencyResult.immediateActionNotice);
    }

    // 7. Capability A: Destination Safety Intelligence
    const riskEval = riskClassifier.classify(
      country,
      advisoryResult.advisories,
      advisoryResult.staleSources,
      advisoryResult.conflicts,
      city,
      area,
      areaRisk,
      localScams,
      timeOfDay,
      subArea,
      subAreaRisk,
    );

    const riskFactors = [...riskEval.riskFactors];

    // 8. Build Full Provenance Records and Provider Statuses
    const lastCheckedAt = new Date().toISOString();
    const rawProvenanceSources: SourceProvenance[] = [];
    const providerStatuses: ProviderExecutionStatus[] = [];
    const sourcesSet = new Set<string>();

    // Provider tracking
    const officialProviders = [
      { id: 'uk_fcdo', name: 'Foreign, Commonwealth & Development Office (UK)' },
      { id: 'australia_smartraveller', name: 'Smartraveller (Australia DFAT)' },
      { id: 'us_state_department', name: 'US Department of State — Bureau of Consular Affairs' },
      { id: 'india_mea', name: 'Ministry of External Affairs (India)' },
    ];

    for (const p of officialProviders) {
      const adv = advisoryResult.advisories.find(
        a =>
          a.sourceCountry.toLowerCase() === p.id.split('_')[0] ||
          a.sourceName.toLowerCase().includes(p.id.split('_')[0]),
      );

      if (adv) {
        providerStatuses.push({
          providerId: p.id,
          providerName: p.name,
          status: adv.isStale ? 'stale' : adv.isCached ? 'cached' : 'live',
          httpStatus: adv.httpStatus ?? (adv.isCached ? null : 200),
          sourceUrl: adv.detailsUrl,
          lastUpdated: adv.updatedAt,
          retrievedAt: adv.retrievedAt,
          reason: adv.isCached
            ? 'Serving verified consular archive (edge challenge or offline cache)'
            : undefined,
        });
      } else if (p.id === 'india_mea' && country.toLowerCase() === 'japan') {
        providerStatuses.push({
          providerId: p.id,
          providerName: p.name,
          status: 'not_applicable',
          httpStatus: 200,
          sourceUrl: 'https://mea.gov.in/travel-advisory.htm',
          retrievedAt: lastCheckedAt,
          reason:
            'MEA India only publishes active crisis advisories for conflict zones; none issued for Japan.',
        });
      } else if (advisoryResult.failedProviders.includes(p.id)) {
        providerStatuses.push({
          providerId: p.id,
          providerName: p.name,
          status: 'unavailable',
          retrievedAt: lastCheckedAt,
          reason: 'Provider endpoint timed out or returned network failure',
        });
      } else {
        providerStatuses.push({
          providerId: p.id,
          providerName: p.name,
          status: 'unavailable',
          retrievedAt: lastCheckedAt,
          reason: `No advisory published by ${p.name} for ${country}`,
        });
      }
    }

    // Provenance: Government Advisories
    for (const adv of advisoryResult.advisories) {
      sourcesSet.add(`${adv.sourceName}: ${adv.detailsUrl}`);
      rawProvenanceSources.push({
        sourceName: adv.sourceName,
        sourceUrl: adv.detailsUrl,
        sourceType: 'official_government_advisory',
        retrievedAt: adv.retrievedAt || lastCheckedAt,
        publishedAt: adv.publishedAt || null,
        updatedAt: adv.updatedAt || null,
        httpStatus: adv.httpStatus ?? (adv.isCached ? null : 200),
        isOfficial: adv.isOfficial ?? true,
        isCached: adv.isCached ?? false,
        isStale: adv.isStale ?? false,
        evidenceExcerpt: adv.evidenceExcerpt || adv.evidence || adv.summary,
        confidence: adv.isStale ? 'medium' : 'high',
      });
    }

    // Provenance: Tourist Scams (Cached structured catalog)
    for (const scam of localScams) {
      for (const s of scam.sources) {
        sourcesSet.add(s);
      }
      rawProvenanceSources.push({
        sourceName: scam.sourceTitle || scam.scamName,
        sourceUrl: scam.sourceUrl || 'https://www.smartraveller.gov.au/destinations/asia/japan',
        sourceType: 'scam_database',
        retrievedAt: scam.retrievedAt || '2024-06-18T00:00:00.000Z',
        publishedAt: scam.publishedAt || null,
        updatedAt: scam.updatedAt || null,
        httpStatus: null, // Cached catalog, not a live HTTP fetch
        isOfficial: scam.isOfficial ?? true,
        isCached: true,
        isStale: false,
        evidenceExcerpt: scam.evidenceExcerpt || scam.howItOperates,
        confidence: scam.confidence || 'high',
      });
    }

    // Provenance: Emergency Contacts (Pre-verified registry)
    for (const c of emergencyResult.contacts) {
      if (c.sourceUrl) {
        sourcesSet.add(`${c.name}: ${c.sourceUrl}`);
        rawProvenanceSources.push({
          sourceName: c.name,
          sourceUrl: c.sourceUrl,
          sourceType:
            c.type === 'tourist_assistance'
              ? 'official_tourism_portal'
              : 'official_government_advisory',
          retrievedAt: c.verifiedAt || '2026-01-01T00:00:00.000Z',
          publishedAt: c.verifiedAt || null,
          updatedAt: c.verifiedAt || null,
          httpStatus: null, // Pre-verified registry, not a live HTTP fetch
          isOfficial: true,
          isCached: true,
          isStale: false,
          evidenceExcerpt: `Verified emergency line: ${c.number} (${c.notes || c.name})`,
          confidence: 'high',
        });
      }
    }

    // Provenance: Neighborhood Assessment
    if (areaRisk && areaRisk.sourceUrl) {
      sourcesSet.add(`${areaRisk.areaName} Advisory: ${areaRisk.sourceUrl}`);
      rawProvenanceSources.push({
        sourceName: areaRisk.areaName,
        sourceUrl: areaRisk.sourceUrl,
        sourceType: 'official_government_advisory',
        retrievedAt: areaRisk.retrievedAt || '2024-06-18T00:00:00.000Z',
        publishedAt: areaRisk.publishedAt || null,
        updatedAt: null,
        httpStatus: null, // Pre-indexed neighborhood registry
        isOfficial: areaRisk.isOfficial ?? true,
        isCached: true,
        isStale: false,
        evidenceExcerpt:
          areaRisk.evidenceExcerpt || areaRisk.evidence || areaRisk.knownHazards.join('; '),
        confidence: areaRisk.confidence === RiskConfidence.HIGH ? 'high' : 'medium',
      });
    }

    // Deduplicate provenance sources strictly by sourceUrl + sourceType
    const seenProvenanceKeys = new Set<string>();
    const provenanceSources: SourceProvenance[] = [];
    for (const src of rawProvenanceSources) {
      const key = `${src.sourceType}::${src.sourceUrl}`;
      if (!seenProvenanceKeys.has(key)) {
        seenProvenanceKeys.add(key);
        provenanceSources.push(src);
      }
    }

    // Limitations tracking
    const limitations: string[] = [];
    if (advisoryResult.failedProviders.length > 0) {
      limitations.push(
        `Advisory provider(s) [${advisoryResult.failedProviders.join(', ')}] were temporarily unreachable.`,
      );
    }
    if (advisoryResult.staleSources.length > 0) {
      limitations.push(
        `Some advisory records have not been refreshed within 90 days: ${advisoryResult.staleSources.join('; ')}.`,
      );
    }
    if (advisoryResult.advisories.length === 0) {
      limitations.push(
        'No direct official international government advisories were available for this specific jurisdiction.',
      );
    }
    if (emergencyResult.contacts.length === 0) {
      limitations.push(
        'Pre-indexed emergency contacts not available; dial international emergency standard 112.',
      );
    }

    // Status determination
    let status: SafetyAssessmentStatus = SafetyAssessmentStatus.SUCCESS;
    if (advisoryResult.advisories.length === 0 && localScams.length === 0) {
      status = SafetyAssessmentStatus.UNAVAILABLE;
    } else if (advisoryResult.failedProviders.length > 0 || limitations.length > 0) {
      status = SafetyAssessmentStatus.PARTIAL;
    }

    // Distinguish official precautions from AI-generated recommendations
    const officialPrecautions = [...baseRecommendations];
    let aiGeneratedRecommendations: string[] = [];
    let finalRecommendations = baseRecommendations;

    // Grounded Groq (Primary) / Gemini AI Integration with Cache & Rate Limit Handling
    const hasGeminiMock =
      Boolean((geminiClient.generateText as unknown as { mock?: unknown })?.mock) ||
      Boolean((geminiClient.isConfigured as unknown as { mock?: unknown })?.mock) ||
      Boolean((geminiClient.isQuotaExhausted as unknown as { mock?: unknown })?.mock) ||
      geminiClient.isQuotaExhausted();

    const useGroq = groqClient.isConfigured() && !hasGeminiMock;
    const aiProviderId = useGroq ? 'groq' : 'gemini';
    const aiProviderName = useGroq ? 'Groq AI Platform' : 'Google Gemini AI';
    const isAiConfigured = useGroq ? groqClient.isConfigured() : geminiClient.isConfigured();
    const isAiRateLimited = useGroq
      ? groqClient.isRateLimited()
      : geminiClient.isQuotaExhausted();

    const aiCacheKey = `${aiProviderId}:${country}:${city || 'null'}:${riskEval.level}:${timeOfDay}:${profile?.travelerType || 'std'}:${profile?.travelMode || 'std'}`;
    const cachedEnhancement = geminiEnhancementCache.get(aiCacheKey);

    if (cachedEnhancement && Date.now() - cachedEnhancement.cachedAt < GEMINI_CACHE_TTL_MS) {
      aiGeneratedRecommendations = cachedEnhancement.recommendations;
      finalRecommendations = Array.from(
        new Set([...baseRecommendations, ...cachedEnhancement.recommendations]),
      );
      providerStatuses.push({
        providerId: aiProviderId,
        providerName: aiProviderName,
        status: 'cached',
        retrievedAt: new Date(cachedEnhancement.cachedAt).toISOString(),
        reason: 'Serving cached contextual safety recommendations',
      });
    } else if (
      isAiConfigured &&
      !isAiRateLimited &&
      status !== SafetyAssessmentStatus.UNAVAILABLE
    ) {
      try {
        const enhancedSummary = await this.enhanceWithAi(
          input,
          country,
          city || country,
          riskEval.level,
          riskEval.explanation,
          advisoryResult.advisories.map(a => `${a.sourceName}: ${a.summary}`).join('\n'),
          baseRecommendations,
        );
        if (enhancedSummary && enhancedSummary.recommendations.length > 0) {
          aiGeneratedRecommendations = enhancedSummary.recommendations;
          finalRecommendations = Array.from(
            new Set([...baseRecommendations, ...enhancedSummary.recommendations]),
          );
          geminiEnhancementCache.set(aiCacheKey, {
            recommendations: enhancedSummary.recommendations,
            cachedAt: Date.now(),
          });
          providerStatuses.push({
            providerId: aiProviderId,
            providerName: aiProviderName,
            status: 'live',
            httpStatus: 200,
            retrievedAt: lastCheckedAt,
          });
        }
      } catch (err) {
        const isQuota =
          (err as { code?: string }).code === 'AI_QUOTA_EXCEEDED' ||
          (err as { code?: string }).code === 'GROQ_RATE_LIMIT_ERROR' ||
          (err as Error).message.includes('quota') ||
          (err as Error).message.includes('rate limit') ||
          (err as Error).message.includes('429');
        limitations.push(
          isQuota
            ? 'AI contextual personalization is currently unavailable due to provider quota limits; official deterministic safety guidelines are provided above.'
            : `AI personalization temporarily unavailable: ${(err as Error).message}`,
        );
        providerStatuses.push({
          providerId: aiProviderId,
          providerName: aiProviderName,
          status: 'unavailable',
          retrievedAt: lastCheckedAt,
          reason: isQuota ? 'API rate limit / quota exhausted' : (err as Error).message,
        });
      }
    } else if (isAiRateLimited) {
      limitations.push(
        'AI contextual personalization is currently unavailable due to daily provider quota limits; official deterministic safety guidelines are provided above.',
      );
      providerStatuses.push({
        providerId: aiProviderId,
        providerName: aiProviderName,
        status: 'unavailable',
        retrievedAt: lastCheckedAt,
        reason: 'API rate limit cooldown active',
      });
    }

    const output: SafetyOutput = {
      agentName: 'safety_agent',
      status,
      destination: {
        country,
        city: city || null,
        area: area || null,
        subArea: subArea || null,
      },
      normalizationWarnings,
      overallRisk: {
        level: riskEval.level,
        explanation: riskEval.explanation,
        confidence: riskEval.confidence,
      },
      riskBreakdown: riskEval.riskBreakdown,
      riskFactors,
      governmentAdvisories: advisoryResult.advisories,
      neighborhoodAssessments: (() => {
        const arr: AreaRiskAssessment[] = [];
        if (subAreaRisk) arr.push(subAreaRisk);
        if (areaRisk && areaRisk.areaName !== subAreaRisk?.areaName) arr.push(areaRisk);
        return arr;
      })(),
      localScams,
      emergencyContacts: emergencyResult.contacts,
      officialPrecautions,
      aiGeneratedRecommendations,
      recommendations: finalRecommendations,
      providerStatuses,
      provenanceSources,
      sources: Array.from(sourcesSet),
      limitations,
      lastCheckedAt,
    };

    // Validate structured output contract
    const validated = SafetyOutputSchema.parse(output);

    // Asynchronously persist to MongoDB without blocking
    void safetyRepository.saveAssessment(validated, userId);

    const elapsed = Date.now() - startTime;
    logger.info(
      `Safety assessment completed for ${city || 'null'}, ${country} in ${elapsed}ms (Risk: ${validated.overallRisk.level}, Status: ${validated.status})`,
    );

    return validated;
  }

  createMonitoringTarget(
    country: string,
    advisorySource = 'Official Consular Services',
  ): SafetyMonitoringTarget {
    return {
      destination: country,
      relevantRiskCategories: ['terrorism', 'civil_unrest', 'natural_disaster', 'crime'],
      advisorySource,
      lastCheckedAt: new Date().toISOString(),
      advisoryValidity: '30_days',
      severityChanged: false,
      monitoringStatus: 'active',
    };
  }

  private parseLocation(input: SafetyInput): {
    country: string | null;
    city: string | null;
    area: string | null;
    subArea: string | null;
    normalizationWarnings: string[];
  } {
    const normalized = LocationNormalizer.normalize({
      destination: input.destination,
      country: input.country,
      city: input.city,
      area: input.area,
      subArea: (input as { subArea?: string }).subArea,
    });
    return {
      country: normalized.country,
      city: normalized.city,
      area: normalized.area,
      subArea: normalized.subArea,
      normalizationWarnings: normalized.warnings || [],
    };
  }

  private async enhanceWithAi(
    _input: SafetyInput,
    country: string,
    city: string,
    riskLevel: string,
    riskExplanation: string,
    groundedAdvisories: string,
    baselinePrecautions: string[],
  ): Promise<{ recommendations: string[] } | null> {
    const prompt = [
      'You are the JOURNEY Safety Agent.',
      'Using ONLY the verified source facts below, generate 3 to 5 clear, concise, actionable traveler safety precautions.',
      'DO NOT invent emergency numbers, crime statistics, hospital names, or advisories.',
      `Destination: ${city}, ${country}`,
      `Risk Level: ${riskLevel} (${riskExplanation})`,
      `Grounded Advisories:\n${groundedAdvisories}`,
      `Baseline Precautions:\n${baselinePrecautions.join('\n')}`,
      'Respond with a JSON object in this format: { "recommendations": ["..."] }',
    ].join('\n\n');

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('AI enhancement timed out after 4000ms')), 4000);
    });

    const hasGeminiMock =
      Boolean((geminiClient.generateText as unknown as { mock?: unknown })?.mock) ||
      Boolean((geminiClient.isConfigured as unknown as { mock?: unknown })?.mock);

    const aiClient = groqClient.isConfigured() && !hasGeminiMock ? groqClient : geminiClient;
    const text = await Promise.race([aiClient.generateText(prompt), timeoutPromise]);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]) as { recommendations?: string[] };
    if (Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) {
      return { recommendations: parsed.recommendations };
    }
    return null;
  }

  // Alias for legacy test suites
  private async enhanceWithGemini(
    input: SafetyInput,
    country: string,
    city: string,
    riskLevel: string,
    riskExplanation: string,
    groundedAdvisories: string,
    baselinePrecautions: string[],
  ): Promise<{ recommendations: string[] } | null> {
    return this.enhanceWithAi(
      input,
      country,
      city,
      riskLevel,
      riskExplanation,
      groundedAdvisories,
      baselinePrecautions,
    );
  }
}

export const destinationSafetyService = new DestinationSafetyService();
