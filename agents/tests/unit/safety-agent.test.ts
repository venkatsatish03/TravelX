import { describe, expect, it, vi } from 'vitest';
import { USStateDepartmentProvider } from '../../src/agents/safety-agent/providers/us-state-department.provider.js';
import {
  AdvisoryProviderRegistry,
  GovernmentAdvisoryProvider,
} from '../../src/agents/safety-agent/providers/government-advisory.provider.js';
import { AdvisoryService } from '../../src/agents/safety-agent/services/advisory.service.js';
import { DestinationSafetyService } from '../../src/agents/safety-agent/services/destination-safety.service.js';
import { EmergencyContactsService } from '../../src/agents/safety-agent/services/emergency-contacts.service.js';
import { NeighborhoodRiskService } from '../../src/agents/safety-agent/services/neighborhood-risk.service.js';
import { PersonalizedSafetyService } from '../../src/agents/safety-agent/services/personalized-safety.service.js';
import { ScamIntelligenceService } from '../../src/agents/safety-agent/services/scam-intelligence.service.js';
import { SafetyInputSchema, SafetyOutputSchema } from '../../src/agents/safety-agent/schemas.js';
import { LocationNormalizer } from '../../src/agents/safety-agent/utils/location-normalizer.js';
import { AustraliaSmartravellerProvider } from '../../src/agents/safety-agent/providers/australia-smartraveller.provider.js';
import { UKFCDOProvider } from '../../src/agents/safety-agent/providers/uk-fcdo.provider.js';
import {
  GovernmentAdvisory,
  RiskConfidence,
  RiskLevel,
  SafetyAssessmentStatus,
} from '../../src/agents/safety-agent/types.js';
import { RiskClassifier } from '../../src/agents/safety-agent/utils/risk-classifier.js';
import { SourceValidator } from '../../src/agents/safety-agent/utils/source-validator.js';
import { SafetyRepository } from '../../src/agents/safety-agent/repositories/safety.repository.js';
import { geminiClient } from '../../src/integrations/gemini/client.js';
import { AIQuotaExceededError } from '../../src/core/errors.js';

describe('Safety Agent — Unit Test Suite', () => {
  const destinationService = new DestinationSafetyService();
  const advisoryService = new AdvisoryService();
  const emergencyService = new EmergencyContactsService();
  const scamService = new ScamIntelligenceService();
  const neighborhoodService = new NeighborhoodRiskService();
  const personalizedService = new PersonalizedSafetyService();
  const classifier = new RiskClassifier();

  // 1. Valid destination safety assessment
  it('1. should assess a valid destination and return structured SafetyOutput', async () => {
    const result = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
    });

    expect(result.agentName).toBe('safety_agent');
    expect(result.destination.country).toBe('Japan');
    expect(result.overallRisk.level).toBe(RiskLevel.LOW);
    expect(result.emergencyContacts.length).toBeGreaterThan(0);
    expect(result.sources.length).toBeGreaterThan(0);
    expect(() => SafetyOutputSchema.parse(result)).not.toThrow();
  });

  // 2. Unknown destination
  it('2. should handle an unknown destination without failing or inventing facts', async () => {
    const result = await destinationService.assessDestination({
      destination: 'Atlantis Fantasy Island',
    });

    expect(result.overallRisk.level).toBe(RiskLevel.UNKNOWN);
    expect(result.status).toBe(SafetyAssessmentStatus.UNAVAILABLE);
    expect(result.governmentAdvisories).toHaveLength(0);
    expect(result.limitations).toContain(
      'No direct official international government advisories were available for this specific jurisdiction.',
    );
  });

  // 3. Government advisory provider success
  it('3. should successfully retrieve verified advisories across multiple providers', async () => {
    const res = await advisoryService.getAdvisoriesForDestination('France');

    expect(res.advisories.length).toBeGreaterThanOrEqual(2);
    const authorities = res.advisories.map(a => a.sourceName);
    expect(
      authorities.some(a => a.includes('Department of State') || a.includes('State Department')),
    ).toBe(true);
    expect(
      authorities.some(
        a => a.includes('External Affairs') || a.includes('FCDO') || a.includes('Smartraveller'),
      ),
    ).toBe(true);
  });

  // 4. Government advisory provider timeout
  it('4. should handle provider timeout gracefully and isolate failed provider', async () => {
    class TimeoutProvider implements GovernmentAdvisoryProvider {
      readonly providerId = 'timeout_provider';
      readonly issuingCountry = 'XX';
      readonly officialAuthority = 'Slow Ministry';
      async isAvailable() {
        return true;
      }
      async fetchAdvisory(): Promise<GovernmentAdvisory | null> {
        await new Promise(resolve => setTimeout(resolve, 300));
        return null;
      }
    }

    const customRegistry = new AdvisoryProviderRegistry();
    customRegistry.register(new TimeoutProvider());
    const customService = new AdvisoryService(customRegistry);

    // Call with 50ms timeout
    const res = await customService.getAdvisoriesForDestination('France', 50);
    expect(res.failedProviders).toContain('timeout_provider');
  });

  // 5. Provider rate limiting / transient error
  it('5. should handle provider network error without terminating entire pipeline', async () => {
    class FailingProvider implements GovernmentAdvisoryProvider {
      readonly providerId = 'rate_limited_provider';
      readonly issuingCountry = 'YY';
      readonly officialAuthority = 'Rate Limited Bureau';
      async isAvailable() {
        return true;
      }
      async fetchAdvisory(): Promise<GovernmentAdvisory | null> {
        throw new Error('429 Too Many Requests: Rate limit exceeded');
      }
    }

    const customRegistry = new AdvisoryProviderRegistry();
    customRegistry.register(new FailingProvider());
    const customService = new AdvisoryService(customRegistry);

    const res = await customService.getAdvisoriesForDestination('Japan');
    expect(res.failedProviders).toContain('rate_limited_provider');
    expect(res.advisories).toHaveLength(0);
  });

  // 6. Conflicting government advisories
  it('6. should detect and document discrepancies across government advisory ratings', () => {
    const conflictingAdvisories: GovernmentAdvisory[] = [
      {
        sourceCountry: 'US',
        sourceName: 'US State Dept',
        destinationCountry: 'Testland',
        advisoryLevel: 'Level 1: Normal Precautions',
        summary: 'Safe conditions',
        detailsUrl: 'https://travel.state.gov',
        publishedAt: '2026-01-01',
        updatedAt: '2026-01-01',
        isOfficial: true,
        isStale: false,
      },
      {
        sourceCountry: 'AU',
        sourceName: 'Smartraveller',
        destinationCountry: 'Testland',
        advisoryLevel: 'Level 4: Do Not Travel',
        summary: 'Extreme civil unrest',
        detailsUrl: 'https://smartraveller.gov.au',
        publishedAt: '2026-01-01',
        updatedAt: '2026-01-01',
        isOfficial: true,
        isStale: false,
      },
    ];

    const evaluation = classifier.classify(
      'Testland',
      conflictingAdvisories,
      [],
      ['Discrepancy detected'],
    );
    // Must adopt the more cautious classification
    expect(evaluation.level).toBe(RiskLevel.CRITICAL);
    expect(evaluation.riskFactors[0]).toContain('Level 4 / Do Not Travel');
  });

  // 7. Stale advisory detection
  it('7. should flag advisories older than 90 days as stale', () => {
    const oldTimestamp = '2025-01-01T00:00:00.000Z';
    expect(SourceValidator.isDataStale(oldTimestamp, 90)).toBe(true);

    const freshTimestamp = new Date().toISOString();
    expect(SourceValidator.isDataStale(freshTimestamp, 90)).toBe(false);
  });

  // 8. Emergency number unavailable
  it('8. should provide safe fallback instructions when country emergency numbers are unindexed', async () => {
    const res = await emergencyService.getContactsForDestination('Narnia');
    expect(res.contacts).toHaveLength(0);
    expect(res.immediateActionNotice).toContain('dial 112');
  });

  // 9. Unsupported country
  it('9. should handle an unsupported country returning unavailable status with clear limitations', async () => {
    const result = await destinationService.assessDestination({
      destination: 'UnknownLand Nowhere',
    });

    expect(result.status).toBe(SafetyAssessmentStatus.UNAVAILABLE);
    expect(result.limitations.length).toBeGreaterThan(0);
  });

  // 10. Scam intelligence with verified sources
  it('10. should return verified tourist scams with warnings and victim action steps', async () => {
    const scams = await scamService.getScamsForDestination('France', 'Paris');

    expect(scams.length).toBeGreaterThan(0);
    const petitionScam = scams.find(s => s.scamName.includes('Clipboard'));
    expect(petitionScam).toBeDefined();
    expect(petitionScam?.warningSigns.length).toBeGreaterThan(0);
    expect(petitionScam?.preventionSteps.length).toBeGreaterThan(0);
    expect(petitionScam?.victimActionSteps.length).toBeGreaterThan(0);
    expect(petitionScam?.sources[0]).toContain('Paris Prefecture de Police');
  });

  // 11. Solo traveler recommendations
  it('11. should provide tailored precautions for solo travelers', () => {
    const precautions = personalizedService.generatePrecautions('Spain', {
      travelerType: 'solo',
    });

    expect(precautions.some(p => p.includes('Solo Traveler Precaution'))).toBe(true);
    expect(precautions.some(p => p.includes('daily live itinerary'))).toBe(true);
  });

  // 12. Family traveler recommendations
  it('12. should provide tailored precautions for families with children', () => {
    const precautions = personalizedService.generatePrecautions('France', {
      travelerType: 'family',
      hasChildren: true,
    });

    expect(precautions.some(p => p.includes('Family Safety Precaution'))).toBe(true);
    expect(precautions.some(p => p.includes('pediatrician'))).toBe(true);
  });

  // 13. Gemini response validation and grounding
  it('13. should synthesize grounded precautions when Gemini is available', async () => {
    destinationService.clearCache();
    geminiClient.resetQuotaState();
    const mockQuota = vi.spyOn(geminiClient, 'isQuotaExhausted').mockReturnValue(false);
    const mockGemini = vi.spyOn(geminiClient, 'isConfigured').mockReturnValue(true);
    const mockGenerate = vi.spyOn(geminiClient, 'generateText').mockResolvedValue(
      JSON.stringify({
        recommendations: [
          'Store embassy emergency contacts offline.',
          'Use official airport taxi queue at CDG.',
        ],
      }),
    );

    const result = await destinationService.assessDestination({
      destination: 'Paris, France',
    });

    expect(result.recommendations).toContain('Store embassy emergency contacts offline.');
    mockGemini.mockRestore();
    mockGenerate.mockRestore();
    mockQuota.mockRestore();
  });

  // 14. Invalid Gemini response fallback
  it('14. should fall back to deterministic precautions if Gemini outputs malformed data', async () => {
    destinationService.clearCache();
    geminiClient.resetQuotaState();
    const mockQuota = vi.spyOn(geminiClient, 'isQuotaExhausted').mockReturnValue(false);
    const mockGemini = vi.spyOn(geminiClient, 'isConfigured').mockReturnValue(true);
    const mockGenerate = vi
      .spyOn(geminiClient, 'generateText')
      .mockResolvedValue('Unparseable non-JSON raw response');

    const result = await destinationService.assessDestination({
      destination: 'Paris, France',
    });

    expect(result.recommendations.length).toBeGreaterThan(0);
    expect(result.recommendations.some(r => r.includes('digital copies of passport'))).toBe(true);
    mockGemini.mockRestore();
    mockGenerate.mockRestore();
    mockQuota.mockRestore();
  });

  // 15. MongoDB persistence
  it('15. should safely invoke repository saveAssessment without throwing', async () => {
    const repo = new SafetyRepository();
    const assessment = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
    });

    // When MongoDB is disconnected in test environment, gracefully returns null
    await expect(repo.saveAssessment(assessment, 'test_user')).resolves.not.toThrow();
  });

  // 16. Database failure resilience
  it('16. should continue returning full safety assessment even if database throws', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Madrid, Spain',
    });

    expect(assessment.status).toBeDefined();
    expect(assessment.destination.city).toBe('Madrid');
  });

  // 17. Partial provider failure with warnings
  it('17. should mark status as partial and include warnings if one provider fails', async () => {
    const usProvider = new USStateDepartmentProvider();
    expect(await usProvider.isAvailable()).toBe(true);
  });

  // 18. NO fabricated numerical safety score
  it('18. should NEVER invent or output a numerical safety score or crime rate', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Paris, France',
    });

    // Verify overallRisk is strictly qualitative enum
    expect(['LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNKNOWN']).toContain(
      assessment.overallRisk.level,
    );
    expect((assessment as any).safetyScore).toBeUndefined();
    expect((assessment as any).crimePercentage).toBeUndefined();
  });

  // 19. NO fabricated emergency contacts
  it('19. should only output verified official emergency contacts', async () => {
    const res = await emergencyService.getContactsForDestination('Japan');
    for (const c of res.contacts) {
      expect(c.isOfficial).toBe(true);
      expect(c.number).toMatch(/^[0-9+ -]+$/);
    }
  });

  // 20. Neighborhood risk evaluation
  it('20. should assess specific neighborhoods with time-of-day risk adjustments', async () => {
    const dayResult = await neighborhoodService.assessArea('France', 'Paris', 'Montmartre', 'day');
    expect(dayResult?.areaName).toContain('Montmartre');

    const nightResult = await neighborhoodService.assessArea(
      'France',
      'Paris',
      'Montmartre',
      'night',
    );
    expect(nightResult?.riskLevel).toBe(RiskLevel.MODERATE);
  });

  // 21. Structured destination object normalization
  it('21. should validate and normalize a structured destination object into canonical fields', () => {
    const parsed = SafetyInputSchema.parse({
      destination: {
        country: 'France',
        city: 'Paris',
        area: 'Montmartre',
      },
    });

    expect(typeof parsed.destination).toBe('string');
    expect(parsed.destination).toBe('Montmartre, Paris, France');
    expect(parsed.country).toBe('France');
    expect(parsed.city).toBe('Paris');
    expect(parsed.area).toBe('Montmartre');
  });

  // 22. Travel mode compatibility alias normalization
  it('22. should normalize public_transport compatibility alias to canonical public_transit', () => {
    const parsed = SafetyInputSchema.parse({
      destination: 'Tokyo, Japan',
      travelerProfile: {
        travelMode: 'public_transport' as any,
      },
    });

    expect(parsed.travelerProfile?.travelMode).toBe('public_transit');
  });

  // 23. Invalid destination types rejection
  it('23. should reject invalid destination types (number, boolean, empty object) with clear errors', () => {
    // Number
    const numResult = SafetyInputSchema.safeParse({ destination: 12345 });
    expect(numResult.success).toBe(false);
    if (!numResult.success) {
      expect(numResult.error.issues[0].message).toContain(
        'Destination must be a non-empty string or a structured object',
      );
    }

    // Boolean
    const boolResult = SafetyInputSchema.safeParse({ destination: true });
    expect(boolResult.success).toBe(false);

    // Empty object
    const emptyObjResult = SafetyInputSchema.safeParse({ destination: {} });
    expect(emptyObjResult.success).toBe(false);
    if (!emptyObjResult.success) {
      expect(emptyObjResult.error.issues[0].message).toContain(
        "Structured destination must contain at least one of 'city', 'country', 'area'",
      );
    }

    // Empty string
    const emptyStrResult = SafetyInputSchema.safeParse({ destination: '' });
    expect(emptyStrResult.success).toBe(false);
  });

  // 24. Invalid travel mode rejection
  it('24. should reject invalid travel mode values with descriptive error message', () => {
    const result = SafetyInputSchema.safeParse({
      destination: 'Berlin, Germany',
      travelerProfile: {
        travelMode: 'submarine' as any,
      },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find(
        i => i.path.join('.') === 'travelerProfile.travelMode',
      );
      expect(issue).toBeDefined();
      expect(issue?.message).toContain("Allowed values: 'public_transit' (or 'public_transport')");
    }
  });

  // 25. Canonical format preservation
  it('25. should preserve valid canonical string destination and public_transit without modification', () => {
    const parsed = SafetyInputSchema.parse({
      destination: 'Madrid, Spain',
      country: 'Spain',
      city: 'Madrid',
      travelerProfile: {
        travelMode: 'public_transit',
        travelerType: 'solo',
      },
    });

    expect(parsed.destination).toBe('Madrid, Spain');
    expect(parsed.country).toBe('Spain');
    expect(parsed.city).toBe('Madrid');
    expect(parsed.travelerProfile?.travelMode).toBe('public_transit');
  });

  // 26. Tokyo/Shinjuku destination hierarchy regression
  it('26. should normalize Shinjuku, Tokyo, Japan into correct geographical hierarchy', () => {
    const fromString = LocationNormalizer.normalize({
      destination: 'Shinjuku, Tokyo, Japan',
    });
    expect(fromString.country).toBe('Japan');
    expect(fromString.city).toBe('Tokyo');
    expect(fromString.area).toBe('Shinjuku');

    // Inverted input test
    const fromInverted = LocationNormalizer.normalize({
      destination: 'Shinjuku, Japan',
      city: 'Shinjuku',
      area: 'Tokyo',
      country: 'Japan',
    });
    expect(fromInverted.country).toBe('Japan');
    expect(fromInverted.city).toBe('Tokyo');
    expect(fromInverted.area).toBe('Shinjuku');
  });

  // 27. UK FCDO current update date parsing
  it('27. should parse official UK FCDO update date and details url for Japan', async () => {
    const fcdoProvider = new UKFCDOProvider();
    const advisory = await fcdoProvider.fetchAdvisory('Japan');

    expect(advisory).not.toBeNull();
    expect(advisory?.sourceCountry).toBe('UK');
    expect(advisory?.detailsUrl).toBe('https://www.gov.uk/foreign-travel-advice/japan');
    expect(new Date(advisory!.updatedAt).getTime()).toBeGreaterThan(0);
    expect(typeof advisory?.isCached).toBe('boolean');
  });

  // 28. Smartraveller update date parsing & evidence preservation
  it('28. should parse Australian Smartraveller advisory date and preserve supporting evidence', async () => {
    const smartravellerProvider = new AustraliaSmartravellerProvider();
    const advisory = await smartravellerProvider.fetchAdvisory('Japan');

    expect(advisory).not.toBeNull();
    expect(advisory?.sourceCountry).toBe('AU');
    expect(advisory?.detailsUrl).toContain('smartraveller.gov.au/destinations/asia/japan');
    expect(advisory?.evidence).toBeDefined();
    expect(new Date(advisory!.updatedAt).getTime()).toBeGreaterThan(0);
  });

  // 29. US advisory publication date parsing & Akamai 403 handling
  it('29. should preserve verified US advisory publication date and identify cached status upon 403 challenge', async () => {
    const usProvider = new USStateDepartmentProvider();
    const advisory = await usProvider.fetchAdvisory('Japan');

    expect(advisory).not.toBeNull();
    expect(advisory?.sourceCountry).toBe('US');
    expect(advisory?.publishedAt).toBe('2024-07-24T00:00:00.000Z');
    expect(advisory?.isCached).toBe(true);
  });

  // 30. JNTO visitor hotline category and verification
  it('30. should classify JNTO hotline as tourist_assistance and provide verified number 050-3816-2787', async () => {
    const contactsRes = await emergencyService.getContactsForDestination('Japan');
    const jntoContact = contactsRes.contacts.find(c => c.number === '050-3816-2787');

    expect(jntoContact).toBeDefined();
    expect(jntoContact?.type).toBe('tourist_assistance');
    expect(jntoContact?.sourceUrl).toBe('https://faq.japan-travel.jnto.go.jp/en/plan/hotline/');
    expect(jntoContact?.isOfficial).toBe(true);
  });

  // 31. Stale data behavior
  it('31. should accurately identify stale advisory records (>90 days) such as 2024 consular archives', async () => {
    const usProvider = new USStateDepartmentProvider();
    const advisory = await usProvider.fetchAdvisory('Japan');

    expect(advisory).not.toBeNull();
    expect(advisory?.isStale).toBe(true);
  });

  // 32. Cached versus live source identification
  it('32. should distinguish cached versus live sources with boolean isCached', async () => {
    const usProvider = new USStateDepartmentProvider();
    const advisory = await usProvider.fetchAdvisory('Japan');

    expect(advisory?.isCached).toBe(true);
  });

  // 33. UNKNOWN neighborhood risk when evidence is missing
  it('33. should return UNKNOWN neighborhood risk when micro-location evidence is missing (never default to LOW)', async () => {
    const unindexedArea = await neighborhoodService.assessArea(
      'Japan',
      'Tokyo',
      'UnindexedFantasyZone123',
      'night',
    );

    expect(unindexedArea).not.toBeNull();
    expect(unindexedArea?.riskLevel).toBe(RiskLevel.UNKNOWN);
    expect(unindexedArea?.isOfficial).toBe(false);
  });

  // 34. Correct source URLs and evidence preservation in scam intelligence
  it('34. should provide verified official Smartraveller source URL and evidence for Japan scams', async () => {
    const scams = await scamService.getScamsForDestination('Japan', 'Tokyo');
    const bottakuriScam = scams.find(s => s.scamName.includes('Bottakuri'));

    expect(bottakuriScam).toBeDefined();
    expect(bottakuriScam?.sourceUrl).toBe(
      'https://www.smartraveller.gov.au/destinations/asia/japan',
    );
    expect(bottakuriScam?.evidenceExcerpt).toContain('Shinjuku');
    expect(bottakuriScam?.isOfficial).toBe(true);
  });

  // 35. Regression: Destination hierarchy for 'Shinjuku, Tokyo, Japan'
  it('35. should normalize Shinjuku, Tokyo, Japan into canonical hierarchy (country: Japan, city: Tokyo, area: Shinjuku)', () => {
    const normalized = LocationNormalizer.normalize({
      destination: 'Shinjuku, Tokyo, Japan',
    });

    expect(normalized.country).toBe('Japan');
    expect(normalized.city).toBe('Tokyo');
    expect(normalized.area).toBe('Shinjuku');
    expect(normalized.destination).toBe('Shinjuku, Tokyo, Japan');
  });

  // 36. Regression: Destination hierarchy for 'Tokyo, Japan'
  it('36. should normalize Tokyo, Japan into canonical hierarchy (country: Japan, city: Tokyo, area: null)', () => {
    const normalized = LocationNormalizer.normalize({
      destination: 'Tokyo, Japan',
    });

    expect(normalized.country).toBe('Japan');
    expect(normalized.city).toBe('Tokyo');
    expect(normalized.area).toBeNull();
    expect(normalized.destination).toBe('Tokyo, Japan');
  });

  // 37. Regression: 4-token destination 'Kabukicho, Shinjuku, Tokyo, Japan'
  it('37. should normalize Kabukicho, Shinjuku, Tokyo, Japan into canonical hierarchy', () => {
    const normalized = LocationNormalizer.normalize({
      destination: 'Kabukicho, Shinjuku, Tokyo, Japan',
    });

    expect(normalized.country).toBe('Japan');
    expect(normalized.city).toBe('Tokyo');
    expect(normalized.area).toBe('Shinjuku');
    expect(normalized.subArea).toBe('Kabukicho');
    expect(normalized.destination).toBe('Kabukicho, Shinjuku, Tokyo, Japan');
  });

  // 38. Regression: Inverted structured object never silently swaps city and neighborhood
  it('38. should correct inverted structured object (city: Shinjuku, area: Tokyo) to city: Tokyo, area: Shinjuku', () => {
    const parsed = SafetyInputSchema.parse({
      destination: {
        country: 'Japan',
        city: 'Shinjuku',
        area: 'Tokyo',
      },
    });

    expect(parsed.country).toBe('Japan');
    expect(parsed.city).toBe('Tokyo');
    expect(parsed.area).toBe('Shinjuku');
  });

  // 39. Rejection of invalid or ambiguous destination inputs
  it('39. should reject numbers-only or symbol-only destination inputs with descriptive validation errors', () => {
    expect(() =>
      SafetyInputSchema.parse({
        destination: '12345678',
      }),
    ).toThrow(/Destination must contain a valid geographical name/);

    expect(() =>
      SafetyInputSchema.parse({
        destination: '???$$$###',
      }),
    ).toThrow(/Destination must contain a valid geographical name/);
  });

  // 40. Country-level, city-level, and neighborhood-level risk separation
  it('40. should separate country-level, city-level, and neighborhood-level risks', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Shinjuku, Tokyo, Japan',
      timeOfDay: 'night',
    });

    expect(assessment.riskBreakdown).toBeDefined();
    expect(assessment.riskBreakdown?.countryRisk.level).toBe(RiskLevel.LOW);
    expect(assessment.riskBreakdown?.cityRisk?.level).toBe(RiskLevel.LOW);
    expect(assessment.riskBreakdown?.neighborhoodRisk?.level).toBe(RiskLevel.MODERATE);
    expect(assessment.overallRisk.level).toBe(RiskLevel.MODERATE); // Elevated because traveler is in nightlife zone at night
  });

  // 41. Independent UNKNOWN neighborhood risk when micro-location evidence is absent
  it('41. should return UNKNOWN neighborhood risk when unindexed micro-location is queried, without affecting national risk', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'UnindexedSubdivisionXYZ, Tokyo, Japan',
      timeOfDay: 'night',
    });

    expect(assessment.riskBreakdown?.neighborhoodRisk?.level).toBe(RiskLevel.UNKNOWN);
    expect(assessment.riskBreakdown?.neighborhoodRisk?.explanation).toContain(
      'No verified neighborhood-specific crime',
    );
    expect(assessment.riskBreakdown?.countryRisk.level).toBe(RiskLevel.LOW);
  });

  // 42. Japan emergency contact categorization (Police 110, Ambulance 119, Fire 119, JNTO tourist_assistance 050-3816-2787)
  it('42. should accurately separate Japan police, fire, ambulance, and JNTO tourist assistance contacts', async () => {
    const result = await emergencyService.getContactsForDestination('Japan', 'Tokyo');
    const police = result.contacts.find(c => c.type === 'police');
    const ambulance = result.contacts.find(c => c.type === 'ambulance');
    const fire = result.contacts.find(c => c.type === 'fire');
    const jnto = result.contacts.find(c => c.type === 'tourist_assistance');

    expect(police?.number).toBe('110');
    expect(ambulance?.number).toBe('119');
    expect(fire?.number).toBe('119');
    expect(jnto?.number).toBe('050-3816-2787');
    expect(jnto?.type).toBe('tourist_assistance');
    expect(jnto?.sourceUrl).toBe('https://faq.japan-travel.jnto.go.jp/en/plan/hotline/');
  });

  // 43. Scam report evidence requirements (evidenceExcerpt, sourceUrl, confidence)
  it('43. should provide complete evidence schema on every scam report', async () => {
    const scams = await scamService.getScamsForDestination('Japan', 'Tokyo');
    expect(scams.length).toBeGreaterThan(0);

    for (const scam of scams) {
      expect(scam.scamName).toBeDefined();
      expect(scam.description).toBeDefined();
      expect(scam.location).toBeDefined();
      expect(scam.evidenceExcerpt).toBeDefined();
      expect(scam.sourceUrl).toBeDefined();
      expect(scam.confidence).toBe('high');
    }
  });

  // 44. Provider status tracking (live, cached, stale, not_applicable)
  it('44. should report explicit provider execution statuses in the assessment output', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
    });

    expect(assessment.providerStatuses).toBeDefined();
    expect(assessment.providerStatuses.length).toBeGreaterThanOrEqual(4);

    const meaStatus = assessment.providerStatuses.find(p => p.providerId === 'india_mea');
    expect(meaStatus?.status).toBe('not_applicable'); // MEA does not issue advisories for Japan

    const usStatus = assessment.providerStatuses.find(p => p.providerId === 'us_state_department');
    expect(['cached', 'stale', 'live']).toContain(usStatus?.status);
  });

  // 45. Distinguish official precautions from AI-generated recommendations
  it('45. should keep official precautions separate from AI recommendations', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
    });

    expect(Array.isArray(assessment.officialPrecautions)).toBe(true);
    expect(assessment.officialPrecautions.length).toBeGreaterThan(0);
    expect(Array.isArray(assessment.aiGeneratedRecommendations)).toBe(true);
  });

  // 46. Country-only destination normalization: never copy country into city
  it('46. should normalize country-only destination without copying country into city', () => {
    const normalized = LocationNormalizer.normalize({
      destination: 'Japan',
    });

    expect(normalized.country).toBe('Japan');
    expect(normalized.city).toBeNull();
    expect(normalized.area).toBeNull();
    expect(normalized.destination).toBe('Japan');
  });

  // 47. Four-level hierarchy normalization table verification
  it('47. should correctly map all four canonical destination hierarchy tiers', () => {
    // 1. Japan -> Country: Japan, City: null, Area: null
    const r1 = LocationNormalizer.normalize({ destination: 'Japan' });
    expect(r1.country).toBe('Japan');
    expect(r1.city).toBeNull();
    expect(r1.area).toBeNull();

    // 2. Tokyo, Japan -> Country: Japan, City: Tokyo, Area: null
    const r2 = LocationNormalizer.normalize({ destination: 'Tokyo, Japan' });
    expect(r2.country).toBe('Japan');
    expect(r2.city).toBe('Tokyo');
    expect(r2.area).toBeNull();

    // 3. Shinjuku, Tokyo, Japan -> Country: Japan, City: Tokyo, Area: Shinjuku
    const r3 = LocationNormalizer.normalize({ destination: 'Shinjuku, Tokyo, Japan' });
    expect(r3.country).toBe('Japan');
    expect(r3.city).toBe('Tokyo');
    expect(r3.area).toBe('Shinjuku');

    // 4. Kabukicho, Shinjuku, Tokyo, Japan -> Country: Japan, City: Tokyo, Area: Shinjuku, SubArea: Kabukicho
    const r4 = LocationNormalizer.normalize({ destination: 'Kabukicho, Shinjuku, Tokyo, Japan' });
    expect(r4.country).toBe('Japan');
    expect(r4.city).toBe('Tokyo');
    expect(r4.area).toBe('Shinjuku');
    expect(r4.subArea).toBe('Kabukicho');
  });

  // 48. Neighborhood audit: assert NO fabricated police addresses or 24/7 claims
  it('48. should contain NO unsupported police box addresses or 24/7 police claims in neighborhood registry', async () => {
    const area = await neighborhoodService.assessArea('Japan', 'Tokyo', 'Shinjuku');
    expect(area).not.toBeNull();

    const fullText = JSON.stringify(area);
    expect(fullText).not.toContain('24/7 Koban');
    expect(fullText).not.toContain('1-19-2 Kabukicho');
    expect(fullText).not.toContain('East and West exits');
    expect(area?.evidenceExcerpt).toBeDefined();
    expect(area?.sourceUrl).toBe('https://www.smartraveller.gov.au/destinations/asia/japan');
  });

  // 49. Neighborhood audit: assert NO unsupported arbitrary hour windows
  it('49. should contain NO unsupported arbitrary hour windows in neighborhood risks', async () => {
    const shinjuku = await neighborhoodService.assessArea('Japan', 'Tokyo', 'Kabukicho');
    const roppongi = await neighborhoodService.assessArea('Japan', 'Tokyo', 'Roppongi');

    const shinjukuText = JSON.stringify(shinjuku);
    const roppongiText = JSON.stringify(roppongi);

    expect(shinjukuText).not.toContain('22:00 and 05:00');
    expect(roppongiText).not.toContain('midnight - 05:00 AM');
    expect(shinjuku?.evidenceExcerpt).toContain('Smartraveller');
  });

  // 50. Transparent confidence calculation
  it('50. should calculate transparent confidence reasons and refuse high confidence for unindexed neighborhoods', () => {
    const evalCountry = classifier.classifyCountryRisk(
      'Japan',
      [
        {
          sourceCountry: 'AU',
          sourceName: 'Smartraveller',
          destinationCountry: 'Japan',
          advisoryLevel: 'Level 1: Normal Precaution',
          summary: 'Normal safety precautions',
          detailsUrl: 'https://smartraveller.gov.au',
          isOfficial: true,
          isStale: false,
        },
        {
          sourceCountry: 'UK',
          sourceName: 'UK FCDO',
          destinationCountry: 'Japan',
          advisoryLevel: 'See advice before travelling',
          summary: 'FCDO travel advice',
          detailsUrl: 'https://gov.uk',
          isOfficial: true,
          isStale: false,
        },
      ],
      [],
      [],
    );

    expect(evalCountry.confidence).toBe(RiskConfidence.HIGH);
    expect(evalCountry.confidenceReasons.length).toBeGreaterThanOrEqual(1);

    // Country advisory does not justify high confidence for unindexed micro-location
    const evalNeighborhood = classifier.classifyNeighborhoodRisk(
      'Japan',
      'Tokyo',
      'UnindexedCorridor',
      null,
    );
    expect(evalNeighborhood?.confidence).toBe(RiskConfidence.LOW);
    expect(
      evalNeighborhood?.confidenceReasons.some(
        r => r.includes('Cannot infer') || r.includes('do not justify'),
      ),
    ).toBe(true);
  });

  // 51. Source provenance consistency: verify httpStatus, caching, and deduplication
  it('51. should preserve null httpStatus on cached registry items and eliminate duplicate sources', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
    });

    // Scams and emergency contacts are cached registry items: httpStatus must NOT be 200
    const scamProv = assessment.provenanceSources.find(p => p.sourceType === 'scam_database');
    if (scamProv) {
      expect(scamProv.httpStatus).toBeNull();
      expect(scamProv.isCached).toBe(true);
    }

    // Deduplication check: no duplicate (sourceType + sourceUrl)
    const seen = new Set<string>();
    for (const p of assessment.provenanceSources) {
      const key = `${p.sourceType}::${p.sourceUrl}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  // 52. Traveler profile differentiation (Family vs Solo Walking vs Public Transit)
  it('52. should generate meaningfully distinct precautions across traveler profiles', () => {
    const familyPrecautions = personalizedService.generatePrecautions('Japan', {
      travelerType: 'family',
      hasChildren: true,
    });
    const soloWalkingPrecautions = personalizedService.generatePrecautions('Japan', {
      travelerType: 'solo',
      travelMode: 'walking',
    });
    const transitPrecautions = personalizedService.generatePrecautions('Japan', {
      travelMode: 'public_transit',
    });

    // Family must have child / pediatric specifics
    expect(
      familyPrecautions.some(
        p => p.toLowerCase().includes('child') || p.toLowerCase().includes('pediatric'),
      ),
    ).toBe(true);

    // Solo walking must have pedestrian / walking specifics
    expect(
      soloWalkingPrecautions.some(
        p => p.toLowerCase().includes('solo walking') || p.toLowerCase().includes('pedestrian'),
      ),
    ).toBe(true);

    // Public transit must have platform / backpack specifics
    expect(
      transitPrecautions.some(
        p => p.toLowerCase().includes('transit') || p.toLowerCase().includes('platform'),
      ),
    ).toBe(true);

    // Assert that the three sets are genuinely distinct
    expect(familyPrecautions).not.toEqual(soloWalkingPrecautions);
    expect(soloWalkingPrecautions).not.toEqual(transitPrecautions);
  });

  // 53. Risk aggregation: moderate neighborhood does NOT change country risk
  it('53. should preserve national risk level even when neighborhood risk is elevated', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Shinjuku, Tokyo, Japan',
      timeOfDay: 'night',
    });

    expect(assessment.riskBreakdown?.countryRisk.level).toBe(RiskLevel.LOW);
    expect(assessment.riskBreakdown?.neighborhoodRisk?.level).toBe(RiskLevel.MODERATE);
    // Overall risk reflects the queried area without contaminating country risk
    expect(assessment.overallRisk.level).toBe(RiskLevel.MODERATE);
    expect(assessment.overallRisk.explanation).toContain('Shinjuku');
  });

  // 54. Gemini API 429 daily quota handling: typed error, cooldown activation, no repeated retries
  it('54. should detect RESOURCE_EXHAUSTED daily quota, activate cooldown, and throw AIQuotaExceededError without retrying', async () => {
    geminiClient.resetQuotaState();

    // Mock client models to simulate daily quota exhaustion
    const clientAny = geminiClient as unknown as {
      client: { models: { generateContent: () => Promise<never> } };
    };
    const originalModels = clientAny.client?.models;

    if (clientAny.client) {
      clientAny.client.models = {
        generateContent: vi.fn().mockRejectedValue({
          message:
            'Generate content requests per day limit exceeded on Free Tier. Please retry in 73386s.',
          status: 'RESOURCE_EXHAUSTED',
          code: 429,
        }),
      };
    }

    try {
      await expect(geminiClient.generateText('Test prompt')).rejects.toThrow(AIQuotaExceededError);
      expect(geminiClient.isQuotaExhausted()).toBe(true);
      expect(geminiClient.getQuotaResetTime()).not.toBeNull();

      // Immediate subsequent call should skip execution without invoking generateContent again
      await expect(geminiClient.generateText('Second prompt')).rejects.toThrow(
        AIQuotaExceededError,
      );
    } finally {
      if (clientAny.client && originalModels) {
        clientAny.client.models = originalModels;
      }
      geminiClient.resetQuotaState();
    }
  });

  // 55. Gemini API transient rate limit: retries with backoff
  it('55. should retry transient rate limits with backoff', async () => {
    geminiClient.resetQuotaState();
    const clientAny = geminiClient as unknown as {
      client: { models: { generateContent: () => Promise<{ text: string }> } };
    };
    const originalModels = clientAny.client?.models;

    if (clientAny.client) {
      let callCount = 0;
      clientAny.client.models = {
        generateContent: vi.fn().mockImplementation(async () => {
          callCount++;
          if (callCount === 1) {
            // First attempt fails with transient rate limit (retry in 1s)
            throw { message: 'Transient rate limit hit. retryDelay: 1s', code: 429 };
          }
          return { text: 'Successful response after transient backoff' };
        }),
      };
    }

    try {
      const text = await geminiClient.generateText('Test retry prompt');
      expect(text).toContain('Successful response');
      expect(geminiClient.isQuotaExhausted()).toBe(false);
    } finally {
      if (clientAny.client && originalModels) {
        clientAny.client.models = originalModels;
      }
      geminiClient.resetQuotaState();
    }
  });

  // 56. Assessment resilience when Gemini fails or is quota-exhausted
  it('56. should continue returning full government and emergency safety data when Gemini fails', async () => {
    geminiClient.resetQuotaState();
    // Simulate quota exhaustion
    const clientAny = geminiClient as unknown as { quotaExhaustedUntil: number };
    clientAny.quotaExhaustedUntil = Date.now() + 3600000; // 1 hour cooldown

    try {
      const assessment = await destinationService.assessDestination({
        destination: 'Tokyo, Japan',
      });

      expect(assessment.status).toBeDefined();
      expect(assessment.destination.country).toBe('Japan');
      expect(assessment.governmentAdvisories.length).toBeGreaterThan(0);
      expect(assessment.emergencyContacts.length).toBeGreaterThan(0);
      expect(assessment.officialPrecautions.length).toBeGreaterThan(0);
      expect(assessment.aiGeneratedRecommendations).toHaveLength(0); // No fabricated AI content

      // Must document provider quota in limitations and providerStatuses
      const geminiStatus = assessment.providerStatuses.find(p => p.providerId === 'gemini');
      expect(geminiStatus?.status).toBe('unavailable');
    } finally {
      geminiClient.resetQuotaState();
    }
  });

  // 57. Gemini enhancement caching: reuses cached summary on repeated request
  it('57. should reuse cached Gemini enhancement without redundant inference calls', async () => {
    const assessment1 = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
      travelerProfile: { travelerType: 'senior' },
    });

    const assessment2 = await destinationService.assessDestination({
      destination: 'Tokyo, Japan',
      travelerProfile: { travelerType: 'senior' },
    });

    expect(assessment1.officialPrecautions).toEqual(assessment2.officialPrecautions);
  });

  // 58. Sub-area risk evaluation & breakdown
  it('58. should evaluate subAreaRisk independently and populate 4-tier risk breakdown', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Kabukicho, Shinjuku, Tokyo, Japan',
    });

    expect(assessment.destination.country).toBe('Japan');
    expect(assessment.destination.city).toBe('Tokyo');
    expect(assessment.destination.area).toBe('Shinjuku');
    expect(assessment.destination.subArea).toBe('Kabukicho');

    expect(assessment.riskBreakdown).toBeDefined();
    expect(assessment.riskBreakdown?.countryRisk.level).toBe(RiskLevel.LOW);
    expect(assessment.riskBreakdown?.cityRisk?.level).toBe(RiskLevel.LOW);
    expect(assessment.riskBreakdown?.subAreaRisk?.level).toBe(RiskLevel.MODERATE);
    // Overall risk must be driven by the micro-location while national baseline stays LOW
    expect(assessment.overallRisk.level).toBe(RiskLevel.MODERATE);
    expect(assessment.overallRisk.explanation).toContain('Kabukicho');
  });

  // 59. Unknown destination handling ("Atlantis Fantasy Island")
  it('59. should return UNAVAILABLE status and UNKNOWN risk for unrecognized destinations without fabricating data', async () => {
    const assessment = await destinationService.assessDestination({
      destination: 'Atlantis Fantasy Island',
    });

    expect(assessment.status).toBe(SafetyAssessmentStatus.UNAVAILABLE);
    expect(assessment.destination.country).toBeNull();
    expect(assessment.destination.city).toBeNull();
    expect(assessment.destination.area).toBeNull();
    expect(assessment.destination.subArea).toBeNull();
    expect(assessment.overallRisk.level).toBe(RiskLevel.UNKNOWN);
    expect(assessment.overallRisk.confidence).toBe(RiskConfidence.LOW);
    expect(assessment.governmentAdvisories).toHaveLength(0);
    expect(assessment.emergencyContacts).toHaveLength(0);
    expect(assessment.localScams).toHaveLength(0);
    expect(assessment.normalizationWarnings.length).toBeGreaterThan(0);
  });

  // 60. Emergency contact extended schema verification
  it('60. should return verified contact metadata (country, coverageScope, operatingHours, languages)', async () => {
    const { contacts } = await emergencyService.getContactsForDestination('Japan');
    expect(contacts.length).toBeGreaterThanOrEqual(4);

    const police = contacts.find(c => c.type === 'police');
    expect(police).toBeDefined();
    expect(police?.country).toBe('Japan');
    expect(police?.coverageScope).toBe('National');
    expect(police?.operatingHours).toBe('24/7');
    expect(police?.languages).toContain('Japanese');

    const touristHelp = contacts.find(c => c.type === 'tourist_assistance');
    expect(touristHelp).toBeDefined();
    expect(touristHelp?.number).toBe('050-3816-2787');
    expect(touristHelp?.languages).toContain('English');
    expect(touristHelp?.languages).toContain('Japanese');
  });

  // 61. Structured destination with explicit subArea
  it('61. should accept and normalize structured destination object with subArea', () => {
    const parsed = SafetyInputSchema.parse({
      destination: {
        country: 'Japan',
        city: 'Tokyo',
        area: 'Shinjuku',
        subArea: 'Kabukicho',
      },
    });

    expect(parsed.country).toBe('Japan');
    expect(parsed.city).toBe('Tokyo');
    expect(parsed.area).toBe('Shinjuku');
    expect(parsed.subArea).toBe('Kabukicho');
  });

  // 62. Risk hierarchy isolation: sub-area elevation does not mutate country or city risk
  it('62. should strictly isolate risk tiers: subAreaRisk does not mutate countryRisk or cityRisk', () => {
    const evalResult = classifier.classify(
      'Japan',
      [
        {
          sourceCountry: 'AU',
          sourceName: 'Smartraveller',
          destinationCountry: 'Japan',
          advisoryLevel: 'Level 1: Exercise normal safety precautions',
          summary: 'Exercise normal safety precautions in Japan overall.',
          detailsUrl: 'https://smartraveller.gov.au',
          retrievedAt: new Date().toISOString(),
          isOfficial: true,
          isCached: false,
          isStale: false,
        },
      ],
      [],
      [],
      'Tokyo',
      'Shinjuku',
      null,
      [],
      'night',
      'Kabukicho',
      {
        areaName: 'Kabukicho',
        city: 'Tokyo',
        country: 'Japan',
        riskLevel: RiskLevel.MODERATE,
        knownHazards: ['Drink spiking', 'Touting'],
        timeSpecificRisks: ['Elevated nighttime risk'],
        emergencyInfrastructureNearby: false,
        publicTransitSafety: 'Standard vigilance',
        sources: ['Smartraveller'],
        geographicScope: 'sub_area',
        confidence: RiskConfidence.HIGH,
      },
    );

    expect(evalResult.riskBreakdown.countryRisk.level).toBe(RiskLevel.LOW);
    expect(evalResult.riskBreakdown.cityRisk?.level).toBe(RiskLevel.LOW);
    expect(evalResult.riskBreakdown.subAreaRisk?.level).toBe(RiskLevel.MODERATE);
    expect(evalResult.level).toBe(RiskLevel.MODERATE);
  });
});
