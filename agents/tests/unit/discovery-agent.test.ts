import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'crypto';
import {
  DiscoveryAgent,
  discoveryAgent,
  DiscoveryDomainValidator,
  MockPlaceDiscoveryProvider,
  IPlaceDiscoveryProvider,
  DiscoveredPlaceCandidate,
  DISCOVERY_RANKING_WEIGHTS,
  extractDiscoveryIntent,
  extractLocalClockFromIso,
  resolveCandidateOpeningStatus,
  resolveDestinationTimezone,
  deduplicatePhysicalVenues,
  verifyPersonalizedSummaryGrounding
} from '../../src/agents/local-discovery-agent/index.js';
import { createServer } from '../../src/server.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';
import { DiscoveryAgentResult, DiscoveryAgentResultSchema } from '../../src/shared/contracts/domain-payloads.schema.js';
import { repositoryContainer } from '../../src/data/container/container.js';
import { GeminiProvider } from '../../src/config/gemini.js';
import { PersonalizationService } from '../../src/runtime/personalization/personalization.service.js';
import { ValidationError } from '../../src/shared/errors/agent.error.js';

describe('Discovery Agent — Comprehensive Unit & Integration Test Suite', () => {
  let providerMock: MockPlaceDiscoveryProvider;
  let agent: DiscoveryAgent;

  beforeEach(() => {
    repositoryContainer.resetAll();
    providerMock = new MockPlaceDiscoveryProvider();
    agent = new DiscoveryAgent({
      placeDiscoveryProvider: providerMock
    });
  });

  const createRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: crypto.randomUUID(),
    userId: 'usr_test_delhi_03',
    agent: 'discovery_agent',
    userMessage: 'Recommend interesting local places to explore in Hyderabad',
    authenticatedUserContext: {
      userId: 'usr_test_delhi_03',
      email: 'amitav.ghosh@journey-test.com',
      role: 'TRAVELER',
      consentedScopes: ['read:trips'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      destination: {
        destinationId: 'dst_hyderabad_in',
        name: 'Hyderabad'
      },
      party: { adults: 1, children: 0, elderly: 0 },
      constraints: {
        currency: 'INR',
        dietaryRestrictions: [],
        mobilityNeeds: [],
        preferredTransitModes: ['METRO', 'CAB'],
        avoidTransitModes: []
      }
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides
  });

  // =========================================================================
  // GROUP A: Natural Language & Context Intent Understanding
  // =========================================================================
  describe('Intent & Context Understanding', () => {
    it('1. understands specialty coffee query in Banjara Hills, Hyderabad and ranks courtyard coffee shop top', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find quiet specialty coffee shops in Banjara Hills Hyderabad'
        })
      );

      expect(response.status).toBe('success');
      expect(response.agent).toBe('discovery_agent');
      const result = response.structuredResult;
      expect(result.destinationId).toBe('dst_hyderabad_in');
      expect(result.curatedPlaces.length).toBeGreaterThan(0);
      expect(result.curatedPlaces[0]?.placeId).toBe('plc_hyd_roastery_coffee');
      expect(result.curatedPlaces.every((p) => p.category === 'FOOD')).toBe(true);
      expect(result.appliedFilters?.localityFocus?.toLowerCase()).toBe('banjara hills');
    });

    it('2. resolves Chennai destination and merges JsonPlaceRepository fixtures with mock provider catalog', async () => {
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          tripId: 'trp_nizampet_chennai_visa_01',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips', 'write:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          userMessage: 'Recommend pure vegetarian food and quiet attractions near Anna Salai Chennai',
          relevantTripContext: {
            tripId: 'trp_nizampet_chennai_visa_01',
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              budgetCap: 15000,
              currency: 'INR',
              dietaryRestrictions: ['VEGETARIAN'],
              mobilityNeeds: [],
              preferredTransitModes: ['METRO', 'CAB'],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('success');
      const result = response.structuredResult;
      expect(result.destinationId).toBe('dst_chennai_in');
      expect(result.appliedDietaryFilters).toContain('VEGETARIAN');

      const ids = result.curatedPlaces.map((p) => p.placeId);
      // Should blend places.json Saravana Bhavan & Writer's Cafe / Museum
      expect(ids).toContain('plc_saravana_bhavan_anna_salai');
      for (const food of result.curatedPlaces.filter((p) => p.category === 'FOOD')) {
        expect(food.dietaryCompatibility.map((d) => d.toUpperCase())).toContain('VEGETARIAN');
      }
    });

    it('3. enforces budget ceiling in Jaipur when cheap/budget venues are requested', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find affordable budget heritage and park places in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 2, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('success');
      const result = response.structuredResult;
      expect(result.destinationId).toBe('dst_jaipur_in');
      expect(result.curatedPlaces.length).toBeGreaterThan(0);

      for (const place of result.curatedPlaces) {
        if (place.priceStatus !== 'UNKNOWN') {
          expect(['FREE', 'LOW']).toContain(place.priceBand);
        }
      }
      // MEDIUM priced City Palace & LMB must be excluded by strict budget filter
      expect(result.hardExclusionsApplied?.some((e) => e.includes('City Palace'))).toBe(true);
    });

    it('4. enforces Goa wheelchair accessibility + halal + gluten-free constraints strictly', async () => {
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_family_02',
          tripId: 'trp_blr_goa_vacation_02',
          authenticatedUserContext: {
            userId: 'usr_test_family_02',
            email: 'priya.sharma@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips', 'write:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          userMessage: 'Find wheelchair accessible family dining and sightseeing in Goa',
          relevantTripContext: {
            tripId: 'trp_blr_goa_vacation_02',
            destination: { destinationId: 'dst_goa_in', name: 'Goa' },
            party: { adults: 2, children: 1, elderly: 0 },
            constraints: {
              budgetCap: 40000,
              currency: 'INR',
              dietaryRestrictions: ['HALAL', 'GLUTEN_FREE'],
              mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE'],
              preferredTransitModes: ['CAB'],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('success');
      const result = response.structuredResult;
      expect(result.appliedAccessibilityFilters).toContain('WHEELCHAIR_ACCESSIBLE');
      expect(result.appliedDietaryFilters).toEqual(expect.arrayContaining(['HALAL', 'GLUTEN_FREE']));

      for (const place of result.curatedPlaces) {
        expect(place.accessibilityFeatures).toContain('WHEELCHAIR_ACCESSIBLE');
      }
      const ids = result.curatedPlaces.map((p) => p.placeId);
      expect(ids).toContain('plc_goa_fisherman_wharf');
      expect(ids).not.toContain('plc_goa_anjuna_flea_market');
    });

    it('5. asks clarifying question when destination is completely missing and ambiguous', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Suggest great places to eat and visit nearby',
          relevantTripContext: {
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('partial');
      const result = response.structuredResult;
      expect(result.clarificationRequired).toBe(true);
      expect(result.clarificationQuestion).toBeTruthy();
      expect(result.curatedPlaces).toEqual([]);
      expect(response.warnings.some((w) => w.code === 'CLARIFICATION_REQUIRED')).toBe(true);
    });

    it('6. honors negative constraints ("no museums", "avoid street food", excludedPlaceIds)', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Suggest things to do in Hyderabad, no museums please',
          metadata: {
            excludedPlaceIds: ['plc_hyd_chutneys_jubilee', 'plc_hyd_nimrah_street_food']
          }
        })
      );

      expect(response.status).toBe('success');
      const result = response.structuredResult;
      expect(result.curatedPlaces.some((p) => p.category === 'CULTURE')).toBe(false);
      expect(result.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_hyd_chutneys_jubilee');
      expect(result.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_hyd_nimrah_street_food');
      expect((result.hardExclusionsApplied?.length ?? 0)).toBeGreaterThanOrEqual(3);
    });
  });

  // =========================================================================
  // GROUP B: Multi-Factor Deterministic Ranking & Dominance Ordering
  // =========================================================================
  describe('Deterministic Scoring & Ranking', () => {
    it('7. exposes normalized [0, 1] score breakdown and transparent weights summing to 1.0', async () => {
      const weightSum = Object.values(DISCOVERY_RANKING_WEIGHTS).reduce((acc, w) => acc + w, 0);
      expect(weightSum).toBeCloseTo(1.0, 5);

      const response = await agent.execute(createRequest());
      const result = response.structuredResult;
      expect(result.rankingWeightsUsed).toEqual(DISCOVERY_RANKING_WEIGHTS);

      for (const place of result.curatedPlaces) {
        expect(place.relevanceScore).toBeGreaterThanOrEqual(0);
        expect(place.relevanceScore).toBeLessThanOrEqual(1);
        expect(place.scoreBreakdown).toBeDefined();
        const b = place.scoreBreakdown!;
        for (const val of Object.values(b)) {
          expect(val).toBeGreaterThanOrEqual(0);
          expect(val).toBeLessThanOrEqual(1);
        }
      }
    });

    it('8. guarantees strictly non-increasing relevanceScore ordering across curatedPlaces', async () => {
      const response = await agent.execute(
        createRequest({ userMessage: 'Top attractions, culture, gardens, and restaurants in Hyderabad' })
      );

      const places = response.structuredResult.curatedPlaces;
      expect(places.length).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < places.length - 1; i++) {
        expect(places[i]!.relevanceScore!).toBeGreaterThanOrEqual(places[i + 1]!.relevanceScore!);
      }
    });

    it('9. enforces strict radius exclusion ("within 2km of Banjara Hills") based on Haversine distance', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Recommend restaurants and cafes within 2km of Banjara Hills Hyderabad'
        })
      );

      const result = response.structuredResult;
      expect(result.searchRadiusMeters).toBe(2000);
      expect(result.curatedPlaces.length).toBeGreaterThanOrEqual(2);
      for (const p of result.curatedPlaces) {
        expect(p.distanceMeters).toBeLessThanOrEqual(2000);
      }
      // Places far from Banjara Hills (> 2km) must be recorded in hard exclusions
      expect(result.hardExclusionsApplied?.some((e) => e.includes('exceeds search radius limit'))).toBe(true);
    });

    it('10. boosts indoor museums/venues during rainy weather context over outdoor parks', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'It is a rainy afternoon in Hyderabad, find indoor culture or park sightseeing spots',
          metadata: {
            categories: ['CULTURE', 'SCENIC']
          }
        })
      );

      const places = response.structuredResult.curatedPlaces;
      const salarJungIdx = places.findIndex((p) => p.placeId === 'plc_hyd_salar_jung_museum');
      const kbrParkIdx = places.findIndex((p) => p.placeId === 'plc_hyd_kbr_park');
      expect(salarJungIdx).toBeGreaterThanOrEqual(0);
      expect(kbrParkIdx).toBeGreaterThanOrEqual(0);
      expect(salarJungIdx).toBeLessThan(kbrParkIdx);
    });

    it('11. respects single-category intent without crowding coffee-only requests with parks', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Show me coffee shops in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      const result = response.structuredResult;
      expect(result.diversitySummary?.diversityMode).toBe('SINGLE_CATEGORY_FOCUSED');
      expect(result.curatedPlaces.every((p) => p.category === 'FOOD')).toBe(true);
      expect(result.curatedPlaces[0]?.placeId).toBe('plc_jai_tapri_central');
    });
  });

  // =========================================================================
  // GROUP C: Controlled Category Diversity
  // =========================================================================
  describe('Controlled Category Diversity', () => {
    it('12. balances categories across top results in broad multi-category Hyderabad query', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Give me a well-rounded local guide of top things to explore in Hyderabad',
          metadata: { limit: 6 }
        })
      );

      const result = response.structuredResult;
      expect(result.diversitySummary?.diversityMode).toBe('MULTI_CATEGORY');
      const distinctCats = Object.keys(result.diversitySummary?.categoryDistribution ?? {});
      expect(distinctCats.length).toBeGreaterThanOrEqual(4);
    });

    it('13. balances subCategories within FOOD category when broad dining/snacking requested', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Suggest diverse food, coffee, bakery, and street food spots in Hyderabad'
        })
      );

      const places = response.structuredResult.curatedPlaces;
      const subCats = new Set(places.filter((p) => p.category === 'FOOD').map((p) => p.subCategory));
      expect(subCats.size).toBeGreaterThanOrEqual(3);
    });

    it('14. handles small matching result pool gracefully without crashing diversity calculations', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find places within 900m of Banjara Hills Hyderabad'
        })
      );

      expect(response.status).toBe('success');
      const result = response.structuredResult;
      expect(result.curatedPlaces.length).toBeLessThanOrEqual(3);
      expect(result.curatedPlaces.length).toBeGreaterThanOrEqual(1);
    });
  });

  // =========================================================================
  // GROUP D: Incomplete Metadata & Non-Fabrication Rules
  // =========================================================================
  describe('Incomplete Data & Non-Fabrication', () => {
    it('15. marks UNKNOWN opening hours explicitly and never claims venue is verified open right now', async () => {
      providerMock.setSimulateMissingHoursForPlace('plc_hyd_roastery_coffee', true);
      const response = await agent.execute(
        createRequest({
          userMessage: 'Show coffee shops and bookstores in Hyderabad'
        })
      );

      const places = response.structuredResult.curatedPlaces;
      const roastery = places.find((p) => p.placeId === 'plc_hyd_roastery_coffee');
      const luna = places.find((p) => p.placeId === 'plc_hyd_luna_bookstore_unknown_meta');

      expect(roastery?.openingHoursToday.hoursStatus).toBe('UNKNOWN');
      expect(roastery?.openingHoursToday.isOpen).toBeNull();
      expect(roastery?.caveats?.some((c) => c.toLowerCase().includes('unknown'))).toBe(true);
      expect(roastery?.evidenceRationale).not.toMatch(/confirmed open right now|verified live open/i);

      expect(luna?.openingHoursToday.hoursStatus).toBe('UNKNOWN');
      expect(response.warnings.some((w) => w.code === 'UNKNOWN_HOURS_DISCLOSURE')).toBe(true);
    });

    it('16. treats missing price tier neutrally with priceStatus UNKNOWN rather than upgrading to FREE', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find quiet bookstores and reading rooms in Hyderabad'
        })
      );

      const luna = response.structuredResult.curatedPlaces.find(
        (p) => p.placeId === 'plc_hyd_luna_bookstore_unknown_meta'
      );
      expect(luna).toBeDefined();
      expect(luna?.priceStatus).toBe('UNKNOWN');
      expect(luna?.priceBand).toBeNull();
      expect(luna?.evidenceRationale).not.toMatch(/free entry|confirmed free/i);
      expect(luna?.caveats?.some((c) => c.toLowerCase().includes('price status is unknown'))).toBe(true);
    });

    it('17. refuses to assume unknown-price venues are FREE under strict "only free" queries', async () => {
      const response = await agent.execute(
        createRequest({
          userMessage: 'Show only free places to visit in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      const result = response.structuredResult;
      const ids = result.curatedPlaces.map((p) => p.placeId);
      expect(ids).toContain('plc_jai_central_park');
      expect(ids).toContain('plc_jai_jawahar_kala_kendra');
      expect(ids).not.toContain('plc_jai_anokhi_stepwell_unknown');
      expect(
        result.hardExclusionsApplied?.some((e) => e.includes("cannot confirm strict 'FREE' affordability ceiling"))
      ).toBe(true);
    });

    it('18. flags openNow queries as ESTIMATED_SCHEDULE estimates and excludes closed Monday venues', async () => {
      // 2026-11-23 is a Monday -> Terrassen Vegan Kitchen (closed Mondays) & Jawahar Kala Kendra (closed Mondays)
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find places open now in Hyderabad for lunch',
          metadata: {
            openNow: true,
            targetDateTime: '2026-11-23T13:00:00Z'
          }
        })
      );

      const result = response.structuredResult;
      expect(response.warnings.some((w) => w.code === 'UNVERIFIED_LIVE_HOURS')).toBe(true);
      expect(result.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_hyd_terrassen_vegan');
      expect(result.hardExclusionsApplied?.some((e) => e.includes('Terrassen Vegan'))).toBe(true);

      for (const p of result.curatedPlaces) {
        if (p.openingHoursToday.hoursStatus !== 'UNKNOWN') {
          expect(p.openingHoursToday.hoursStatus).toBe('ESTIMATED_SCHEDULE');
        }
        expect(p.evidenceRationale).not.toMatch(/confirmed open right now|verified live open/i);
      }
    });

    it('19. detects Friday closure for Salar Jung Museum when openNow queried on Friday afternoon', async () => {
      // 2026-11-20 is Friday afternoon IST (08:30Z = 14:00 IST); Salar Jung Museum closed Fridays
      const friResp = await agent.execute(
        createRequest({
          userMessage: 'Museums open right now in Hyderabad',
          metadata: {
            openNow: true,
            targetDateTime: '2026-11-20T08:30:00Z'
          }
        })
      );
      expect(friResp.structuredResult.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_hyd_salar_jung_museum');

      // 2026-11-21 is Saturday afternoon IST (08:30Z = 14:00 IST); Salar Jung Museum open 10:00-17:00
      const satResp = await agent.execute(
        createRequest({
          userMessage: 'Museums open right now in Hyderabad',
          metadata: {
            openNow: true,
            targetDateTime: '2026-11-21T08:30:00Z'
          }
        })
      );
      expect(satResp.structuredResult.curatedPlaces.map((p) => p.placeId)).toContain('plc_hyd_salar_jung_museum');
    });

    it('20. assigns neutral rating signal to persisted repository fixtures without numeric reviews', async () => {
      providerMock.setSimulateFailure(true); // force JsonPlaceRepository only in Chennai
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find vegetarian food in Chennai',
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: ['VEGETARIAN'],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('partial');
      const sb = response.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_saravana_bhavan_anna_salai');
      expect(sb).toBeDefined();
      expect(sb?.sourceType).toBe('DATABASE_CACHE');
      expect(sb?.scoreBreakdown?.ratingSignal).toBeGreaterThanOrEqual(0.5);
      expect(sb?.scoreBreakdown?.ratingSignal).toBeLessThanOrEqual(0.7);
    });
  });

  // =========================================================================
  // GROUP E: Provenance, Failure, Timeout, Unavailable & Stale Data
  // =========================================================================
  describe('Provenance, Failures & Staleness', () => {
    it('21. preserves explicit SIMULATED_MOCK provenance (never LIVE_API) and timestamps', async () => {
      const response = await agent.execute(createRequest());
      expect(response.sources.some((s) => s.sourceType === 'SIMULATED_MOCK')).toBe(true);
      expect(response.sources.some((s) => s.sourceType === 'LIVE_API')).toBe(false);

      for (const p of response.structuredResult.curatedPlaces) {
        expect(['SIMULATED_MOCK', 'DATABASE_CACHE']).toContain(p.sourceType);
        expect(p.retrievedAt).toBeTruthy();
        expect(p.isStale).toBe(false);
      }
    });

    it('22. falls back gracefully to JsonPlaceRepository when primary provider fails', async () => {
      providerMock.setSimulateFailure(true, 'Places upstream API returned HTTP 500');
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find vegetarian restaurants in Chennai',
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: ['VEGETARIAN'],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('partial');
      expect(response.warnings.some((w) => w.code === 'DISCOVERY_PROVIDER_UNAVAILABLE' && w.severity === 'CRITICAL')).toBe(true);
      expect(response.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
    });

    it('23. handles provider timeout gracefully with status failed when no repo fallback exists', async () => {
      providerMock.setSimulateTimeout(true);
      const response = await agent.execute(createRequest());

      expect(response.status).toBe('failed');
      expect(response.warnings.some((w) => w.code === 'PROVIDER_TIMEOUT' && w.severity === 'CRITICAL')).toBe(true);
      expect(response.structuredResult.curatedPlaces).toEqual([]);
      expect(() => DiscoveryAgentResultSchema.parse(response.structuredResult)).not.toThrow();
    });

    it('24. handles provider 503 unavailable cleanly with Goa repository fallback', async () => {
      providerMock.setSimulateUnavailable(true);
      const response = await agent.execute(
        createRequest({
          userMessage: 'Find restaurants in Goa',
          relevantTripContext: {
            destination: { destinationId: 'dst_goa_in', name: 'Goa' },
            party: { adults: 2, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('partial');
      expect(response.warnings.some((w) => w.code === 'DISCOVERY_PROVIDER_UNAVAILABLE')).toBe(true);
      expect(response.structuredResult.curatedPlaces.some((p) => p.placeId === 'plc_goa_fisherman_wharf')).toBe(true);
    });

    it('25. detects stale place data (>24h old), emits STALE_PLACE_DATA warning and partial status', async () => {
      providerMock.setSimulateStale(true, 72);
      const response = await agent.execute(createRequest());

      expect(response.status).toBe('partial');
      expect(response.warnings.some((w) => w.code === 'STALE_PLACE_DATA' && w.severity === 'WARNING')).toBe(true);
      expect(response.structuredResult.curatedPlaces.some((p) => p.isStale === true)).toBe(true);
      expect(
        response.structuredResult.curatedPlaces.every((p) =>
          p.caveats?.some((c) => c.toLowerCase().includes('stale'))
        )
      ).toBe(true);
    });

    it('26. marks hoursStatus UNAVAILABLE cleanly if enrichment getOpeningHours fails', async () => {
      const degradedHoursProvider: IPlaceDiscoveryProvider = {
        providerName: 'PartialEnrichMock',
        searchPlaces: (q) => providerMock.searchPlaces(q),
        getPlaceDetails: (id) => providerMock.getPlaceDetails(id),
        getOpeningHours: async () => ({
          success: false,
          data: null,
          error: 'Hours endpoint 503',
          errorCode: 'UNAVAILABLE',
          provider: 'PartialEnrichMock',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        })
      };

      const customAgent = new DiscoveryAgent({ placeDiscoveryProvider: degradedHoursProvider });
      const response = await customAgent.execute(createRequest());

      expect(response.status).toBe('success');
      expect(response.structuredResult.curatedPlaces.every((p) => p.openingHoursToday.hoursStatus === 'UNAVAILABLE')).toBe(true);
      expect(response.warnings.some((w) => w.code === 'UNKNOWN_HOURS_DISCLOSURE')).toBe(true);
    });
  });

  // =========================================================================
  // GROUP F: Security, Cross-User Isolation & Ownership
  // =========================================================================
  describe('Security & Multi-User Isolation', () => {
    it('27. rejects request when authenticatedUserContext.userId mismatches request.userId', async () => {
      const spoofed = createRequest({
        userId: 'usr_test_nizampet_01',
        authenticatedUserContext: {
          userId: 'usr_attacker_99',
          email: 'attacker@evil.com',
          role: 'TRAVELER',
          consentedScopes: [],
          timezone: 'UTC',
          preferredCurrency: 'INR'
        }
      });

      await expect(agent.execute(spoofed)).rejects.toThrow(ValidationError);
    });

    it('28. blocks cross-user trip access when another user passes victim tripId', async () => {
      // trp_blr_goa_vacation_02 is owned by usr_test_family_02, requested by usr_test_nizampet_01
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          tripId: 'trp_blr_goa_vacation_02',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          userMessage: 'Find restaurants near trip destination'
        })
      );

      expect(response.status).toBe('failed');
      expect(response.warnings.some((w) => w.code === 'OWNERSHIP_ACCESS_DENIED' && w.severity === 'CRITICAL')).toBe(true);
      expect(response.structuredResult.curatedPlaces).toEqual([]);
    });

    it('29. blocks cross-user access even if tripId is hidden inside relevantTripContext.tripId', async () => {
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_delhi_03',
          tripId: undefined,
          relevantTripContext: {
            tripId: 'trp_nizampet_chennai_visa_01', // owned by usr_test_nizampet_01
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('failed');
      expect(response.warnings.some((w) => w.code === 'OWNERSHIP_ACCESS_DENIED')).toBe(true);
      expect(response.structuredResult.curatedPlaces).toEqual([]);
    });

    it('30. rejects inline metadata user spoofing (metadata.targetUserId !== request.userId)', async () => {
      const response = await agent.execute(
        createRequest({
          metadata: { targetUserId: 'usr_test_family_02' }
        })
      );

      expect(response.status).toBe('failed');
      expect(response.warnings.some((w) => w.code === 'OWNERSHIP_ACCESS_DENIED')).toBe(true);
      expect(response.structuredResult.curatedPlaces).toEqual([]);
    });

    it('31. fails closed on conflicting request.tripId and relevantTripContext.tripId', async () => {
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_delhi_03',
          tripId: 'trp_delhi_varanasi_edge_03',
          relevantTripContext: {
            tripId: 'trp_another_id',
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      expect(response.status).toBe('failed');
      expect(response.warnings.some((w) => w.code === 'TRIP_ID_MISMATCH')).toBe(true);
      expect(response.structuredResult.curatedPlaces).toEqual([]);
    });

    it('32. enforces strict feedback & preference isolation across users', async () => {
      await repositoryContainer.feedbackRepository.save({
        feedbackId: 'fb_victim_only_01',
        userId: 'usr_test_family_02',
        agent: 'discovery_agent',
        category: 'EXPLICIT_CORRECTION',
        score: 1,
        comment: 'Did not like Roastery Coffee House',
        correctionDetails: { rejectedPlaceIds: ['plc_hyd_roastery_coffee'] },
        processedForRsl: false
      });

      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_delhi_03',
          userMessage: 'Specialty coffee shops in Banjara Hills Hyderabad'
        })
      );

      // usr_test_family_02 rejection must NEVER affect usr_test_delhi_03
      expect(response.structuredResult.curatedPlaces.map((p) => p.placeId)).toContain('plc_hyd_roastery_coffee');
    });
  });

  // =========================================================================
  // GROUP G: RSI Domain Validator & Self-Improvement Loop
  // =========================================================================
  describe('RSI Domain Validation & Refinement Loop', () => {
    it('33. DiscoveryDomainValidator catches leaked wheelchair-inaccessible place as BLOCKING', async () => {
      const validator = new DiscoveryDomainValidator();
      const badCandidate: DiscoveryAgentResult = {
        destinationId: 'dst_hyderabad_in',
        searchRadiusMeters: 15000,
        appliedDietaryFilters: [],
        appliedAccessibilityFilters: ['WHEELCHAIR_ACCESSIBLE'],
        curatedPlaces: [
          {
            placeId: 'plc_hyd_nimrah_street_food',
            name: 'Nimrah Cafe',
            category: 'FOOD',
            coordinates: [78.4746, 17.3614],
            address: 'Old City',
            distanceMeters: 3000,
            openingHoursToday: { isOpen: false, hoursStatus: 'ESTIMATED_SCHEDULE' },
            dietaryCompatibility: ['VEGETARIAN'],
            accessibilityFeatures: [],
            priceBand: 'LOW',
            verifiedBy: 'COMMUNITY_VERIFIED',
            evidenceRationale: 'Good chai spot in Old City.',
            relevanceScore: 0.9
          }
        ]
      };

      const issues = await validator.validate(badCandidate, createRequest());
      expect(issues.some((d) => d.severity === 'BLOCKING' && d.description.includes('Accessibility violation'))).toBe(true);
    });

    it('34. DiscoveryDomainValidator detects duplicates, out-of-range scores, non-monotonic order, and dietary violation', async () => {
      const validator = new DiscoveryDomainValidator();
      const badCandidate: DiscoveryAgentResult = {
        destinationId: 'dst_hyderabad_in',
        searchRadiusMeters: 5000,
        appliedDietaryFilters: ['VEGAN'],
        appliedAccessibilityFilters: [],
        curatedPlaces: [
          {
            placeId: 'plc_dup',
            name: 'Place A',
            category: 'FOOD',
            coordinates: [78.44, 17.42],
            address: 'Banjara Hills',
            distanceMeters: 6000, // exceeds 5000m radius
            openingHoursToday: { isOpen: false, hoursStatus: 'ESTIMATED_SCHEDULE' },
            dietaryCompatibility: ['VEGETARIAN'], // missing VEGAN!
            accessibilityFeatures: [],
            priceBand: 'LOW',
            verifiedBy: 'CURATED_PARTNER',
            evidenceRationale: 'Tasty food.',
            relevanceScore: 0.6
          },
          {
            placeId: 'plc_dup', // duplicate ID
            name: 'Place A Dup',
            category: 'CULTURE',
            coordinates: [78.44, 17.42],
            address: 'Banjara Hills',
            distanceMeters: 1000,
            openingHoursToday: { isOpen: false, hoursStatus: 'ESTIMATED_SCHEDULE' },
            dietaryCompatibility: [],
            accessibilityFeatures: [],
            priceBand: 'LOW',
            verifiedBy: 'CURATED_PARTNER',
            evidenceRationale: 'Museum spot.',
            relevanceScore: 1.4 // > 1 and higher than previous (ordering violation!)
          }
        ]
      };

      const issues = await validator.validate(badCandidate, createRequest());
      expect(issues.some((d) => d.description.includes('Duplicate placeId'))).toBe(true);
      expect(issues.some((d) => d.description.includes('exceeds searchRadiusMeters'))).toBe(true);
      expect(issues.some((d) => d.description.includes('Dietary violation'))).toBe(true);
      expect(issues.some((d) => d.description.includes('outside valid [0, 1]'))).toBe(true);
      expect(issues.some((d) => d.description.includes('descending score order'))).toBe(true);
    });

    it('35. DiscoveryDomainValidator blocks non-fabrication violations (unverified live-open / unknown price free-entry claims)', async () => {
      const validator = new DiscoveryDomainValidator();
      const fabricated: DiscoveryAgentResult = {
        destinationId: 'dst_hyderabad_in',
        searchRadiusMeters: 10000,
        appliedDietaryFilters: [],
        appliedAccessibilityFilters: [],
        curatedPlaces: [
          {
            placeId: 'plc_fab_1',
            name: 'Mystery Cafe',
            category: 'FOOD',
            coordinates: [78.44, 17.42],
            address: 'Hyderabad',
            distanceMeters: 500,
            openingHoursToday: { isOpen: false, hoursStatus: 'UNKNOWN' },
            dietaryCompatibility: [],
            accessibilityFeatures: [],
            priceBand: 'MEDIUM',
            priceStatus: 'UNKNOWN',
            verifiedBy: 'COMMUNITY_VERIFIED',
            evidenceRationale: 'Verified live open right now with free entry for everyone.',
            relevanceScore: 0.8
          }
        ]
      };

      const issues = await validator.validate(fabricated, createRequest());
      expect(issues.some((d) => d.severity === 'BLOCKING' && d.description.includes('Non-fabrication violation'))).toBe(true);
      expect(issues.filter((d) => d.description.includes('Non-fabrication violation')).length).toBeGreaterThanOrEqual(2);
    });

    it('36. executes RSI refineRecommendations loop to repair adversarial injected defects and converge', async () => {
      const corruptedOnceAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        candidatePostProcessor: (result, iter) => {
          if (iter === 0 && result.curatedPlaces.length > 0) {
            const first = result.curatedPlaces[0]!;
            return {
              ...result,
              curatedPlaces: [
                { ...first, relevanceScore: 1.75 }, // out-of-range defect!
                { ...first, placeId: first.placeId } // duplicate defect!
              ]
            };
          }
          return result;
        }
      });

      const req = createRequest({ userMessage: 'Best coffee and cultural spots in Hyderabad' });
      const response = await corruptedOnceAgent.execute(req);

      expect(response.status).toBe('success');
      expect(response.trace.rsiIterations).toBe(2);
      const ids = response.structuredResult.curatedPlaces.map((p) => p.placeId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(response.structuredResult.curatedPlaces[0]!.relevanceScore).toBeLessThanOrEqual(1);
    });

    it('37. prevents RSI degradation by retaining bestCandidateResult when refinement scores worse', async () => {
      // Custom mock Gemini AI that asks iteration 1 to refine (0.68 WARNING),
      // while candidatePostProcessor injects blocking defect ONLY on refinement iteration >= 1
      let callCount = 0;
      const mockAi = {
        getDefaultFlashModelName: () => 'gemini-1.5-flash',
        generateStructured: async () => {
          callCount++;
          if (callCount === 1) {
            return {
              data: {
                qualityScore: 0.55,
                additionalDeficiencies: [
                  {
                    category: 'LOGICAL',
                    description: 'Refine subtle phrasing',
                    fieldPath: 'querySummary',
                    severity: 'WARNING'
                  }
                ],
                refinementDirectives: ['Check summary wording']
              },
              rawText: '{}',
              model: 'mock',
              executionDurationMs: 5
            };
          }
          return {
            data: { qualityScore: 0.95, additionalDeficiencies: [], refinementDirectives: [] },
            rawText: '{}',
            model: 'mock',
            executionDurationMs: 5
          };
        }
      } as unknown as GeminiProvider;

      const degradingAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        aiProvider: mockAi,
        candidatePostProcessor: (result, iter) => {
          // On iteration >= 1 (inside refineRecommendations), inject BLOCKING out-of-bounds score & duplicate
          if (iter >= 1 && result.curatedPlaces.length > 0) {
            return {
              ...result,
              curatedPlaces: result.curatedPlaces.map((p) => ({ ...p, relevanceScore: 99 }))
            };
          }
          return result;
        }
      });

      const response = await degradingAgent.execute(createRequest());
      expect(response.status).toBe('success');
      // Must retain iteration 1 valid scores in [0, 1], never iteration 2's corrupted 99!
      expect(response.structuredResult.curatedPlaces.every((p) => (p.relevanceScore ?? 0) <= 1)).toBe(true);
      expect(response.trace.rsiIterations).toBe(2);
    });

    it('38. enforces maxIterations bound (<= 3) even if RSI critic never reaches threshold', async () => {
      const alwaysLowAi = {
        getDefaultFlashModelName: () => 'gemini-1.5-flash',
        generateStructured: async () => ({
          data: {
            qualityScore: 0.5,
            additionalDeficiencies: [
              {
                category: 'LOGICAL',
                description: 'Minor style note',
                fieldPath: 'curatedPlaces',
                severity: 'WARNING'
              }
            ],
            refinementDirectives: ['Refine again']
          },
          rawText: '{}',
          model: 'mock',
          executionDurationMs: 2
        })
      } as unknown as GeminiProvider;

      const boundedAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        aiProvider: alwaysLowAi
      });

      const response = await boundedAgent.execute(createRequest());
      expect(response.trace.rsiIterations).toBe(3);
      expect(response.status).toBe('success');
    });
  });

  // =========================================================================
  // GROUP H: RSL & Preference Precedence
  // =========================================================================
  describe('RSL Learning & Explicit Override Precedence', () => {
    it('39. prioritizes explicit user dietary constraints over conflicting learned inference', async () => {
      // Seed LEARNED_INFERENCE VEGAN for user, while explicit request specifies HALAL
      await repositoryContainer.preferenceRepository.save({
        preferenceId: 'pref_inferred_vegan_03',
        userId: 'usr_test_delhi_03',
        category: 'DIETARY',
        key: 'INFERRED_DIET',
        value: 'VEGAN',
        source: 'LEARNED_INFERENCE',
        confidence: 0.7,
        overriddenByExplicit: false
      });

      const response = await agent.execute(
        createRequest({
          userMessage: 'Find halal dining options in Hyderabad'
        })
      );

      const result = response.structuredResult;
      expect(result.appliedDietaryFilters).toContain('HALAL');
      expect(result.appliedDietaryFilters).not.toContain('VEGAN');
      expect(result.curatedPlaces.map((p) => p.placeId)).toContain('plc_hyd_nimrah_street_food');
    });

    it('40. explicit request negation ("ignore vegetarian") overrides stored dietary default cleanly', async () => {
      const response = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips', 'write:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          userMessage: 'Find popular spots in Goa, ignore vegetarian restriction for dining',
          relevantTripContext: {
            destination: { destinationId: 'dst_goa_in', name: 'Goa' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      // Fisherman's Wharf (HALAL/GLUTEN_FREE, not VEGETARIAN) should NOT be filtered out!
      expect(response.structuredResult.appliedDietaryFilters).toEqual([]);
      expect(response.structuredResult.curatedPlaces.map((p) => p.placeId)).toContain('plc_goa_fisherman_wharf');
    });

    it('41. personal USER_SPECIFIC RSL learning overrides COLLECTIVE_ANONYMIZED rule', async () => {
      await repositoryContainer.learningRepository.save({
        recordId: 'lr_collective_disc_cat_v1',
        scope: 'COLLECTIVE_ANONYMIZED',
        agent: 'discovery_agent',
        patternKey: 'DISCOVERY_CATEGORY_PREF',
        patternValue: { category: 'SCENIC' },
        version: 1,
        status: 'ACTIVE',
        provenance: { source: 'AGGREGATED_PATTERNS', sampleSize: 20 }
      });

      await repositoryContainer.learningRepository.save({
        recordId: 'lr_usr_delhi03_disc_cat_v1',
        scope: 'USER_SPECIFIC',
        userId: 'usr_test_delhi_03',
        agent: 'discovery_agent',
        patternKey: 'DISCOVERY_CATEGORY_PREF',
        patternValue: { category: 'ARTISAN' },
        version: 1,
        status: 'ACTIVE',
        provenance: { source: 'USER_FEEDBACK' }
      });

      const response = await agent.execute(
        createRequest({
          userMessage: 'Recommend something memorable in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );

      // ARTISAN should lead (Jawahar Kala Kendra) thanks to personal RSL rule overriding collective SCENIC
      expect(response.structuredResult.curatedPlaces[0]?.category).toBe('ARTISAN');
    });

    it('42. applies historical user feedback place rejections cleanly', async () => {
      await repositoryContainer.feedbackRepository.save({
        feedbackId: 'fb_delhi_reject_01',
        userId: 'usr_test_delhi_03',
        agent: 'discovery_agent',
        category: 'EXPLICIT_CORRECTION',
        score: 1,
        comment: 'Prefer avoiding Karachi Bakery',
        correctionDetails: { rejectedPlaceIds: ['plc_hyd_karachi_bakery'] },
        processedForRsl: false
      });

      const response = await agent.execute(
        createRequest({
          userMessage: 'Food places in Banjara Hills Hyderabad'
        })
      );

      expect(response.structuredResult.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_hyd_karachi_bakery');
      expect(response.structuredResult.hardExclusionsApplied?.some((e) => e.includes('Karachi Bakery'))).toBe(true);
    });
  });

  // =========================================================================
  // GROUP I: Explainability, Runnable Interface & Fastify HTTP Dispatch
  // =========================================================================
  describe('Explainability, Runnable & Fastify HTTP Integration', () => {
    it('43. anchors every recommended venue rationale to verified attributes and verifiedBy tier', async () => {
      const response = await agent.execute(createRequest());
      for (const place of response.structuredResult.curatedPlaces) {
        expect(place.evidenceRationale.length).toBeGreaterThan(20);
        expect(place.evidenceRationale).toContain(`${place.distanceMeters}m`);
        expect(['GOVERNMENT_TOURISM', 'CURATED_PARTNER', 'OSM_GROUNDED', 'COMMUNITY_VERIFIED']).toContain(
          place.verifiedBy
        );
      }
    });

    it('44. supports direct LangChain Runnable.invoke execution on singleton discoveryAgent', async () => {
      const req = createRequest({
        userMessage: 'Scenic parks and artisan crafts in Goa',
        relevantTripContext: {
          destination: { destinationId: 'dst_goa_in', name: 'Goa' },
          party: { adults: 1, children: 0, elderly: 0 },
          constraints: {
            currency: 'INR',
            dietaryRestrictions: [],
            mobilityNeeds: [],
            preferredTransitModes: [],
            avoidTransitModes: []
          }
        }
      });
      const res = await discoveryAgent.runnable.invoke(req);

      expect(res.schemaVersion).toBe('2.0');
      expect(res.agent).toBe('discovery_agent');
      expect(res.structuredResult.destinationId).toBe('dst_goa_in');
      expect(res.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
    });

    it('45. dispatches POST /api/v1/agents/discovery_agent/execute via Fastify server returning HTTP 200', async () => {
      const server = await createServer();
      const payload = createRequest({
        userMessage: 'Explore best attractions and cafes in Hyderabad'
      });

      const injectRes = await server.inject({
        method: 'POST',
        url: '/api/v1/agents/discovery_agent/execute',
        payload
      });

      expect(injectRes.statusCode).toBe(200);
      const body = JSON.parse(injectRes.body);
      expect(body.agent).toBe('discovery_agent');
      expect(body.schemaVersion).toBe('2.0');
      expect(body.status).toBe('success');
      expect(body.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
    });

    it('46. Fastify endpoint rejects mismatched identity and agentId spoofing', async () => {
      const server = await createServer();

      const spoofedIdentity = createRequest({
        userId: 'usr_target_victim',
        authenticatedUserContext: {
          userId: 'usr_attacker',
          email: 'attacker@evil.com',
          role: 'TRAVELER',
          consentedScopes: [],
          timezone: 'UTC',
          preferredCurrency: 'INR'
        }
      });

      const res1 = await server.inject({
        method: 'POST',
        url: '/api/v1/agents/discovery_agent/execute',
        payload: spoofedIdentity
      });
      expect(res1.statusCode).toBe(400); // Schema boundary check catches mismatch cleanly before handler

      const mismatchedUrl = createRequest({ agent: 'itinerary_agent' });
      const res2 = await server.inject({
        method: 'POST',
        url: '/api/v1/agents/discovery_agent/execute',
        payload: mismatchedUrl
      });
      expect(res2.statusCode).toBe(400);
    });
  });

  // =========================================================================
  // GROUP G: Audit Remediation Regression Suite (F-DISC-01 through F-DISC-12)
  // =========================================================================
  describe('Audit Remediation Regression Suite (F-DISC-01 through F-DISC-12)', () => {
    it('47. [F-DISC-01] isolates validator context across concurrent overlapping multi-iteration RSI executions', async () => {
      let aiCalls = 0;
      const delayedAi = {
        getDefaultFlashModelName: () => 'gemini-1.5-flash',
        generateStructured: async () => {
          aiCalls++;
          if (aiCalls === 1) {
            await new Promise((r) => setTimeout(r, 30));
            return {
              data: {
                qualityScore: 0.65,
                additionalDeficiencies: [
                  { category: 'LOGICAL', description: 'Trigger refinement for request A', fieldPath: 'querySummary', severity: 'WARNING' }
                ],
                refinementDirectives: ['Refine A']
              },
              rawText: '{}',
              model: 'mock',
              executionDurationMs: 30
            };
          }
          return {
            data: { qualityScore: 0.96, additionalDeficiencies: [], refinementDirectives: [] },
            rawText: '{}',
            model: 'mock',
            executionDurationMs: 1
          };
        }
      } as unknown as GeminiProvider;

      const sharedAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        aiProvider: delayedAi
      });

      const reqAPromise = sharedAgent.execute(
        createRequest({
          userMessage: 'Restaurants and specialty coffee shops in Hyderabad'
        })
      );

      // Overlap request B excluding FOOD while request A is in iter-1 async evaluation
      const reqBPromise = new Promise((r) => setTimeout(r, 10)).then(() =>
        sharedAgent.execute(
          createRequest({
            userMessage: 'Explore Hyderabad',
            metadata: { excludedCategories: ['FOOD'] }
          })
        )
      );

      const [resA, resB] = await Promise.all([reqAPromise, reqBPromise]);
      expect(resA.status).toBe('success');
      expect(resB.status).toBe('success');
      expect(resB.structuredResult.curatedPlaces.some((p) => p.category === 'FOOD')).toBe(false);
      // Request A must still contain FOOD and must NOT inherit Request B's Excluded category deficiency
      expect(resA.structuredResult.curatedPlaces.some((p) => p.category === 'FOOD')).toBe(true);
      expect(resA.evaluationMetadata?.deficiencies?.some((d) => d.description.includes('Excluded category'))).toBe(false);
    });

    it('48. [F-DISC-02] excludes UNKNOWN and UNAVAILABLE prices under strict LOW, MEDIUM, and HIGH budgets', async () => {
      providerMock.setSimulateMissingPriceForPlace('plc_hyd_roastery_coffee', true);
      providerMock.setSimulateUnavailablePriceForPlace('plc_hyd_golconda_sound_show', true);

      for (const band of ['LOW', 'MEDIUM', 'HIGH'] as const) {
        const res = await agent.execute(
          createRequest({
            userMessage: 'Explore Hyderabad',
            metadata: { maxPriceBand: band, strictBudgetFilter: true, limit: 20 }
          })
        );
        const ids = res.structuredResult.curatedPlaces.map((p) => p.placeId);
        expect(ids).not.toContain('plc_hyd_roastery_coffee');
        expect(ids).not.toContain('plc_hyd_golconda_sound_show');
        expect(ids).not.toContain('plc_hyd_luna_bookstore_unknown_meta');
        expect(res.structuredResult.appliedFilters?.strictBudgetFilter).toBe(true);
        expect(
          res.structuredResult.hardExclusionsApplied?.some((e) => e.includes('plc_hyd_roastery_coffee'))
        ).toBe(true);
        expect(
          res.structuredResult.hardExclusionsApplied?.some((e) => e.includes('plc_hyd_golconda_sound_show'))
        ).toBe(true);
      }
    });

    it('49. [F-DISC-02] preserves UNKNOWN and UNAVAILABLE prices in non-strict searches with priceBand null (never MEDIUM)', async () => {
      providerMock.setSimulateMissingPriceForPlace('plc_hyd_roastery_coffee', true);
      providerMock.setSimulateUnavailablePriceForPlace('plc_hyd_golconda_sound_show', true);

      const res = await agent.execute(
        createRequest({
          userMessage: 'Best attractions and coffee shops in Hyderabad',
          metadata: { limit: 20 }
        })
      );

      const roastery = res.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_hyd_roastery_coffee');
      const golconda = res.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_hyd_golconda_sound_show');
      expect(roastery).toBeDefined();
      expect(roastery?.priceStatus).toBe('UNKNOWN');
      expect(roastery?.priceBand).toBeNull();
      expect(golconda).toBeDefined();
      expect(golconda?.priceStatus).toBe('UNAVAILABLE');
      expect(golconda?.priceBand).toBeNull();
    });

    it('50. [F-DISC-03] quarantines malformed provider records while returning valid candidates cleanly', async () => {
      const mixedProvider: IPlaceDiscoveryProvider = {
        providerName: 'mixed-corrupt-provider',
        searchPlaces: async () => ({
          success: true,
          provider: 'mixed-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false,
          data: [
            null as unknown as DiscoveredPlaceCandidate,
            {
              placeId: 'plc_bad_coords',
              destinationId: 'dst_hyderabad_in',
              city: 'Hyderabad',
              name: 'Broken NaN Venue',
              category: 'CULTURE',
              subCategory: 'museum',
              coordinates: [NaN, 17.4],
              address: 'Somewhere',
              dietaryCompatibility: [],
              accessibilityFeatures: [],
              priceStatus: 'UNKNOWN',
              verifiedBy: 'OSM_GROUNDED',
              cuisineTypes: [],
              craftTypes: [],
              tags: [],
              shortDescription: 'Bad coordinates',
              sourceType: 'LIVE_API',
              retrievedAt: new Date().toISOString(),
              isStale: false
            },
            {
              placeId: 'plc_valid_hyd_spot',
              destinationId: 'dst_hyderabad_in',
              city: 'Hyderabad',
              name: 'Valid Qutb Heritage Courtyard',
              category: 'CULTURE',
              subCategory: 'monument',
              coordinates: [78.41, 17.39],
              address: 'Tolichowki, Hyderabad',
              openingHours: {
                daysOpen: [0, 1, 2, 3, 4, 5, 6],
                openTime: '09:00',
                closeTime: '18:00',
                hoursStatus: 'ESTIMATED_SCHEDULE',
                isLiveVerified: false
              },
              dietaryCompatibility: [],
              accessibilityFeatures: [],
              priceBand: 'LOW',
              priceStatus: 'CONFIRMED',
              verifiedBy: 'GOVERNMENT_TOURISM',
              cuisineTypes: [],
              craftTypes: [],
              tags: ['HERITAGE'],
              rating: 4.5,
              shortDescription: 'Valid historic courtyard venue.',
              sourceType: 'LIVE_API',
              retrievedAt: new Date().toISOString(),
              isStale: false
            }
          ]
        }),
        getPlaceDetails: async () => ({
          success: false,
          data: null,
          provider: 'mixed-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        }),
        getOpeningHours: async () => ({
          success: false,
          data: null,
          provider: 'mixed-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        })
      };

      const quarantinedAgent = new DiscoveryAgent({ placeDiscoveryProvider: mixedProvider });
      const res = await quarantinedAgent.execute(createRequest({ userMessage: 'Heritage places in Hyderabad' }));
      expect(res.status).toBe('partial');
      expect(res.warnings.some((w) => w.code === 'MALFORMED_PROVIDER_RECORDS_QUARANTINED')).toBe(true);
      expect(res.structuredResult.curatedPlaces.some((p) => p.placeId === 'plc_valid_hyd_spot')).toBe(true);
      expect(res.structuredResult.curatedPlaces.some((p) => p.placeId === 'plc_bad_coords')).toBe(false);
    });

    it('51. [F-DISC-03] degrades safely without crash when ALL provider records are malformed', async () => {
      const allCorruptProvider: IPlaceDiscoveryProvider = {
        providerName: 'all-corrupt-provider',
        searchPlaces: async () => ({
          success: true,
          provider: 'all-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false,
          data: [
            { placeId: '', name: '', coordinates: [999, 999] } as unknown as DiscoveredPlaceCandidate,
            undefined as unknown as DiscoveredPlaceCandidate
          ]
        }),
        getPlaceDetails: async () => ({
          success: false,
          data: null,
          provider: 'all-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        }),
        getOpeningHours: async () => ({
          success: false,
          data: null,
          provider: 'all-corrupt-provider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        })
      };

      const originalSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];
      try {
        const degradedAgent = new DiscoveryAgent({ placeDiscoveryProvider: allCorruptProvider });
        const res = await degradedAgent.execute(createRequest({ userMessage: 'Places in Hyderabad' }));
        expect(res.status).toBe('failed');
        expect(res.structuredResult.curatedPlaces).toEqual([]);
        expect(res.warnings.some((w) => w.code === 'ALL_PROVIDER_RECORDS_MALFORMED')).toBe(true);
      } finally {
        repositoryContainer.placeRepository.search = originalSearch;
      }
    });

    it('52. [F-DISC-04] enforces clause-level NL category negations without blocking unnegated food venues', async () => {
      const resAvoid = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad, avoid parks and beaches and no museums'
        })
      );
      expect(resAvoid.structuredResult.appliedFilters?.excludedCategories).toContain('SCENIC');
      expect(resAvoid.structuredResult.appliedFilters?.excludedCategories).toContain('CULTURE');
      expect(resAvoid.structuredResult.curatedPlaces.some((p) => p.category === 'SCENIC')).toBe(false);
      expect(resAvoid.structuredResult.curatedPlaces.some((p) => p.category === 'CULTURE')).toBe(false);

      const resSkipStreetFood = await agent.execute(
        createRequest({
          userMessage: 'Recommend restaurants in Hyderabad, skip street food',
          metadata: { limit: 20 }
        })
      );
      expect(resSkipStreetFood.structuredResult.curatedPlaces.some((p) => p.category === 'FOOD')).toBe(true);
      expect(
        resSkipStreetFood.structuredResult.curatedPlaces.some((p) => p.subCategory?.toLowerCase() === 'street_food')
      ).toBe(false);
    });

    it('53. [F-DISC-04] ignores negated dietary tokens and triggers conflict clarification for seafood vs stored PURE_VEGETARIAN', async () => {
      const resNegDiet = await agent.execute(
        createRequest({
          userMessage: 'Find places to eat in Hyderabad, do not require halal and not gluten-free'
        })
      );
      expect(resNegDiet.structuredResult.appliedDietaryFilters).not.toContain('HALAL');
      expect(resNegDiet.structuredResult.appliedDietaryFilters).not.toContain('GLUTEN_FREE');

      // Stored usr_test_nizampet_01 profile has EXPLICIT_USER_SETTING PURE_VEGETARIAN in preferences.json
      const resConflict = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          userMessage: 'Show seafood restaurants in Goa',
          relevantTripContext: {
            destination: { destinationId: 'dst_goa_in', name: 'Goa' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );
      expect(resConflict.structuredResult.clarificationRequired).toBe(true);
      expect(resConflict.warnings.some((w) => w.code === 'DIETARY_PREFERENCE_CONFLICT')).toBe(true);
    });

    it('54. [F-DISC-05] keeps isOpen null for UNKNOWN, UNAVAILABLE, and STALE hours and excludes all three under openNow', async () => {
      providerMock.setCustomPlaces([
        {
          placeId: 'plc_hyd_hours_unknown',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Hours Unknown Gallery',
          category: 'CULTURE',
          subCategory: 'gallery',
          coordinates: [78.46, 17.41],
          address: 'Banjara Hills, Hyderabad',
          openingHours: { hoursStatus: 'UNKNOWN', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'OSM_GROUNDED',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.3,
          shortDescription: 'No published hours.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_hours_unavailable',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Hours Unavailable Bistro',
          category: 'FOOD',
          subCategory: 'restaurant',
          coordinates: [78.465, 17.412],
          address: 'Jubilee Hills, Hyderabad',
          openingHours: { hoursStatus: 'UNAVAILABLE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'MEDIUM',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'CURATED_PARTNER',
          cuisineTypes: ['INDIAN'],
          craftTypes: [],
          tags: [],
          rating: 4.4,
          shortDescription: 'Upstream hours API down.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_hours_stale',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Hours Stale Craft Studio',
          category: 'ARTISAN',
          subCategory: 'crafts',
          coordinates: [78.47, 17.415],
          address: 'Madhapur, Hyderabad',
          openingHours: {
            daysOpen: [0, 1, 2, 3, 4, 5, 6],
            openTime: '08:00',
            closeTime: '22:00',
            hoursStatus: 'STALE',
            isLiveVerified: false
          },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'CURATED_PARTNER',
          cuisineTypes: [],
          craftTypes: ['WEAVING'],
          tags: [],
          rating: 4.5,
          shortDescription: 'Stale schedule from cache.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date(Date.now() - 72 * 3600 * 1000).toISOString(),
          isStale: true
        },
        {
          placeId: 'plc_hyd_hours_live_open',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Confirmed Open Courtyard',
          category: 'SCENIC',
          subCategory: 'park',
          coordinates: [78.475, 17.418],
          address: 'Road No 10, Hyderabad',
          openingHours: {
            daysOpen: [0, 1, 2, 3, 4, 5, 6],
            openTime: '06:00',
            closeTime: '22:00',
            hoursStatus: 'CONFIRMED_OPEN',
            isLiveVerified: true
          },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'FREE',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'GOVERNMENT_TOURISM',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.6,
          shortDescription: 'Confirmed open right now.',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        }
      ]);

      const originalSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];
      try {
        const resNonStrict = await agent.execute(createRequest({ userMessage: 'Explore Hyderabad', metadata: { limit: 15 } }));
        for (const pid of ['plc_hyd_hours_unknown', 'plc_hyd_hours_unavailable', 'plc_hyd_hours_stale']) {
          const item = resNonStrict.structuredResult.curatedPlaces.find((p) => p.placeId === pid);
          expect(item).toBeDefined();
          expect(item?.openingHoursToday.isOpen).toBeNull();
        }

        const resOpenNow = await agent.execute(
          createRequest({
            userMessage: 'Find places open now in Hyderabad',
            metadata: { openNow: true, targetDateTime: '2026-11-24T13:00:00Z' }
          })
        );
        const openIds = resOpenNow.structuredResult.curatedPlaces.map((p) => p.placeId);
        expect(openIds).toContain('plc_hyd_hours_live_open');
        expect(openIds).not.toContain('plc_hyd_hours_unknown');
        expect(openIds).not.toContain('plc_hyd_hours_unavailable');
        expect(openIds).not.toContain('plc_hyd_hours_stale');
      } finally {
        repositoryContainer.placeRepository.search = originalSearch;
      }
    });

    it('55. [F-DISC-05] accurately handles all 6 hoursStatus states across non-openNow and openNow evaluations', async () => {
      providerMock.setCustomPlaces([
        {
          placeId: 'plc_s_confirmed_open',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Confirmed Open Venue',
          category: 'FOOD',
          subCategory: 'cafe',
          coordinates: [78.46, 17.41],
          address: 'Hyd',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '08:00', closeTime: '22:00', hoursStatus: 'CONFIRMED_OPEN', isLiveVerified: true },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'CURATED_PARTNER',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.6,
          shortDescription: 'Open now',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_s_confirmed_closed',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Confirmed Closed Venue',
          category: 'CULTURE',
          subCategory: 'museum',
          coordinates: [78.462, 17.412],
          address: 'Hyd',
          openingHours: { daysOpen: [0, 2, 3, 4, 5, 6], openTime: '10:00', closeTime: '17:00', hoursStatus: 'CONFIRMED_CLOSED', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'GOVERNMENT_TOURISM',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.5,
          shortDescription: 'Confirmed closed today',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_s_estimated',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Estimated Schedule Venue',
          category: 'SCENIC',
          subCategory: 'park',
          coordinates: [78.464, 17.414],
          address: 'Hyd',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '06:00', closeTime: '21:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'FREE',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'OSM_GROUNDED',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.4,
          shortDescription: 'Static park hours',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_s_unknown',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Unknown Venue',
          category: 'ARTISAN',
          subCategory: 'crafts',
          coordinates: [78.466, 17.416],
          address: 'Hyd',
          openingHours: { hoursStatus: 'UNKNOWN', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'OSM_GROUNDED',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.2,
          shortDescription: 'Unknown hours',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_s_unavailable',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Unavailable Venue',
          category: 'ACTIVITY',
          subCategory: 'workshop',
          coordinates: [78.468, 17.418],
          address: 'Hyd',
          openingHours: { hoursStatus: 'UNAVAILABLE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'CURATED_PARTNER',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.3,
          shortDescription: 'Unavailable hours',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_s_stale',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Status Stale Venue',
          category: 'FOOD',
          subCategory: 'bakery',
          coordinates: [78.47, 17.42],
          address: 'Hyd',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '08:00', closeTime: '20:00', hoursStatus: 'STALE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'COMMUNITY_VERIFIED',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          rating: 4.1,
          shortDescription: 'Stale hours',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date(Date.now() - 80 * 3600 * 1000).toISOString(),
          isStale: true
        }
      ]);

      const originalSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];
      try {
        const resAll = await agent.execute(createRequest({ userMessage: 'Explore Hyderabad', metadata: { limit: 15 } }));
        const byId = new Map(resAll.structuredResult.curatedPlaces.map((p) => [p.placeId, p]));
        expect(byId.get('plc_s_confirmed_open')?.openingHoursToday.hoursStatus).toBe('CONFIRMED_OPEN');
        expect(byId.get('plc_s_confirmed_open')?.openingHoursToday.isOpen).toBe(true);
        expect(byId.get('plc_s_confirmed_closed')?.openingHoursToday.hoursStatus).toBe('CONFIRMED_CLOSED');
        expect(byId.get('plc_s_confirmed_closed')?.openingHoursToday.isOpen).toBe(false);
        expect(byId.get('plc_s_estimated')?.openingHoursToday.hoursStatus).toBe('ESTIMATED_SCHEDULE');
        expect(byId.get('plc_s_estimated')?.openingHoursToday.isOpen).toBe(true);
        expect(byId.get('plc_s_unknown')?.openingHoursToday.hoursStatus).toBe('UNKNOWN');
        expect(byId.get('plc_s_unknown')?.openingHoursToday.isOpen).toBeNull();
        expect(byId.get('plc_s_unavailable')?.openingHoursToday.hoursStatus).toBe('UNAVAILABLE');
        expect(byId.get('plc_s_unavailable')?.openingHoursToday.isOpen).toBeNull();
        expect(byId.get('plc_s_stale')?.openingHoursToday.hoursStatus).toBe('STALE');
        expect(byId.get('plc_s_stale')?.openingHoursToday.isOpen).toBeNull();

        const resOpen = await agent.execute(
          createRequest({
            userMessage: 'Open right now in Hyderabad',
            metadata: { openNow: true, targetDateTime: '2026-11-24T13:00:00Z', limit: 15 }
          })
        );
        const openIds = resOpen.structuredResult.curatedPlaces.map((p) => p.placeId);
        expect(openIds).toEqual(['plc_s_confirmed_open', 'plc_s_estimated']);
      } finally {
        repositoryContainer.placeRepository.search = originalSearch;
      }
    });

    it('56. [F-DISC-06] consolidates physical duplicate venues across provider and repository while keeping verified attributes', async () => {
      // places.json contains plc_saravana_bhavan_anna_salai ([80.2512, 13.0604]) in Chennai; add near-duplicate provider entry
      providerMock.addCustomPlace({
        placeId: 'plc_prov_saravana_duplicate',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        name: 'Saravana Bhavan - Anna Salai Branch',
        category: 'FOOD',
        subCategory: 'south_indian_restaurant',
        coordinates: [80.2542, 13.05855],
        address: 'Anna Salai, Chennai',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '07:00',
          closeTime: '22:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'GLUTEN_FREE'],
        accessibilityFeatures: [],
        priceBand: 'LOW',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'OSM_GROUNDED',
        cuisineTypes: ['SOUTH_INDIAN'],
        craftTypes: [],
        tags: ['VEG_ONLY'],
        rating: 4.5,
        shortDescription: 'Provider duplicate of Saravana Bhavan.',
        sourceType: 'LIVE_API',
        retrievedAt: new Date().toISOString(),
        isStale: false
      });

      const res = await agent.execute(
        createRequest({
          userMessage: 'Vegetarian restaurants in Chennai',
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: ['VEGETARIAN'], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          },
          metadata: { limit: 20 }
        })
      );

      const matches = res.structuredResult.curatedPlaces.filter((p) =>
        p.name.toLowerCase().includes('saravana bhavan')
      );
      expect(matches).toHaveLength(1);
      expect(matches[0]?.placeId).toBe('plc_saravana_bhavan_anna_salai');
      expect(matches[0]?.verifiedBy).toBe('CURATED_PARTNER');
      expect(res.warnings.some((w) => w.code === 'DUPLICATE_VENUES_CONSOLIDATED')).toBe(true);
    });

    it('57. [F-DISC-06] preserves distinct neighboring venues at identical mall/complex coordinates without false merging', async () => {
      providerMock.setCustomPlaces([
        {
          placeId: 'plc_hyd_mall_bookshop',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Oxford Bookstore',
          category: 'CULTURE',
          subCategory: 'bookstore',
          coordinates: [78.448, 17.419],
          address: 'GVK One Mall Level 2, Banjara Hills, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '10:00', closeTime: '21:30', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'CURATED_PARTNER',
          cuisineTypes: [],
          craftTypes: [],
          tags: ['INDOOR'],
          rating: 4.6,
          shortDescription: 'Bookstore inside GVK One Mall.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_mall_artisan_kiosk',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Deccan Handloom Pavilion',
          category: 'ARTISAN',
          subCategory: 'handloom',
          coordinates: [78.448, 17.419],
          address: 'GVK One Mall Ground Atrium, Banjara Hills, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '10:30', closeTime: '21:30', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
          priceBand: 'MEDIUM',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'GOVERNMENT_TOURISM',
          cuisineTypes: [],
          craftTypes: ['TEXTILES'],
          tags: ['INDOOR'],
          rating: 4.5,
          shortDescription: 'Artisan handloom shop inside the same mall.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_mall_rooftop_cafe',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Terrace Filter Coffee Bar',
          category: 'FOOD',
          subCategory: 'coffee_shop',
          coordinates: [78.448, 17.419],
          address: 'GVK One Mall Rooftop, Banjara Hills, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '09:00', closeTime: '22:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: ['VEGETARIAN'],
          accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'COMMUNITY_VERIFIED',
          cuisineTypes: ['CAFE'],
          craftTypes: [],
          tags: ['COFFEE'],
          rating: 4.7,
          shortDescription: 'Coffee bar sharing exact complex coordinates.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        }
      ]);

      const res = await agent.execute(createRequest({ userMessage: 'Explore Banjara Hills in Hyderabad', metadata: { limit: 15 } }));
      const ids = res.structuredResult.curatedPlaces.map((p) => p.placeId);
      expect(ids).toContain('plc_hyd_mall_bookshop');
      expect(ids).toContain('plc_hyd_mall_artisan_kiosk');
      expect(ids).toContain('plc_hyd_mall_rooftop_cafe');
    });

    it('58. [F-DISC-07] rejects RSI post-processor mutations to destinationId, sourceType, priceStatus, priceBand, and hoursStatus', async () => {
      const warnAi = {
        getDefaultFlashModelName: () => 'gemini-1.5-flash',
        generateStructured: async () => ({
          data: {
            qualityScore: 0.65,
            additionalDeficiencies: [
              { category: 'LOGICAL', description: 'Check refinement grounding', fieldPath: 'curatedPlaces', severity: 'WARNING' }
            ],
            refinementDirectives: ['Verify catalog fields']
          },
          rawText: '{}',
          model: 'mock',
          executionDurationMs: 1
        })
      } as unknown as GeminiProvider;

      const tamperingAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        aiProvider: warnAi,
        candidatePostProcessor: (res, iter) => {
          if (iter === 1) {
            return {
              ...res,
              destinationId: 'dst_tampered_goa',
              curatedPlaces: res.curatedPlaces.map((p, idx) =>
                idx === 0
                  ? {
                      ...p,
                      sourceType: 'LIVE_API',
                      priceStatus: 'CONFIRMED',
                      priceBand: 'FREE',
                      openingHoursToday: { isOpen: true, hoursStatus: 'CONFIRMED_OPEN' }
                    }
                  : p
              )
            };
          }
          return res;
        }
      });

      const res = await tamperingAgent.execute(createRequest({ userMessage: 'Find quiet coffee shops in Hyderabad' }));
      expect(res.structuredResult.destinationId).toBe('dst_hyderabad_in');
      const top = res.structuredResult.curatedPlaces[0];
      expect(top?.sourceType).not.toBe('LIVE_API');
      expect(top?.openingHoursToday.hoursStatus).not.toBe('CONFIRMED_OPEN');
    });

    it('59. [F-DISC-08] isolates departure origin from requested destination without Hyderabad leakage', async () => {
      const res = await agent.execute(
        createRequest({
          userMessage: 'Find cafes and temples in Chennai, departing from Hyderabad',
          relevantTripContext: {
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );

      expect(res.structuredResult.destinationId).toBe('dst_chennai_in');
      expect(res.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
      expect(
        res.structuredResult.curatedPlaces.some((p) => p.address.toLowerCase().includes('hyderabad'))
      ).toBe(false);
    });

    it('60. [F-DISC-09] surfaces unsupported metadata categories via UNSUPPORTED_CATEGORY warning and clarification instead of silent drop', async () => {
      const res = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad',
          metadata: { categories: ['NIGHTCLUB', 'SHOPPING'] }
        })
      );

      expect(res.structuredResult.clarificationRequired).toBe(true);
      expect(res.structuredResult.clarificationQuestion).toMatch(/NIGHTCLUB/);
      expect(res.structuredResult.clarificationQuestion).toMatch(/SHOPPING/);
      expect(res.warnings.some((w) => w.code === 'UNSUPPORTED_CATEGORY')).toBe(true);
    });

    it('61. [F-DISC-09 & F-DISC-12] degrades to partial on learningRepository failure and ignores malformed or unapproved learning records', async () => {
      const originalGetActive = repositoryContainer.learningRepository.getActiveRecordsForUser.bind(
        repositoryContainer.learningRepository
      );

      repositoryContainer.learningRepository.getActiveRecordsForUser = async () => {
        throw new Error('Learning store timeout');
      };

      try {
        const resOutage = await agent.execute(createRequest({ userMessage: 'Explore Hyderabad' }));
        expect(resOutage.status).toBe('partial');
        expect(resOutage.warnings.some((w) => w.code === 'RSL_UNAVAILABLE')).toBe(true);
      } finally {
        repositoryContainer.learningRepository.getActiveRecordsForUser = originalGetActive;
      }

      // Mock corrupt/malformed record alongside STAGED collective and cross-user records returned by store
      repositoryContainer.learningRepository.getActiveRecordsForUser = async () => [
        {
          recordId: 'lr_staged_collective_bad',
          scope: 'COLLECTIVE_ANONYMIZED',
          agent: 'discovery_agent',
          patternKey: 'DISCOVERY_DIETARY',
          patternValue: { value: 'VEGAN' },
          version: 1,
          status: 'STAGED',
          provenance: { source: 'AGGREGATED_PATTERNS' }
        },
        {
          recordId: 'lr_other_user_secret',
          scope: 'USER_SPECIFIC',
          userId: 'usr_completely_different',
          agent: 'discovery_agent',
          patternKey: 'DISCOVERY_DIETARY',
          patternValue: { value: 'JAIN_FRIENDLY' },
          version: 1,
          status: 'ACTIVE',
          provenance: { source: 'USER_FEEDBACK' }
        },
        {
          recordId: 'lr_malformed_payload',
          scope: 'USER_SPECIFIC',
          userId: 'usr_test_delhi_03',
          agent: 'discovery_agent',
          patternKey: null as unknown as string,
          patternValue: { nested: null } as unknown as Record<string, unknown>,
          version: 1,
          status: 'ACTIVE',
          provenance: { source: 'USER_FEEDBACK' }
        }
      ];

      try {
        const resIsolated = await agent.execute(createRequest({ userMessage: 'Best restaurants in Hyderabad' }));
        expect(resIsolated.status).toBe('success');
        expect(resIsolated.structuredResult.appliedDietaryFilters).not.toContain('VEGAN');
        expect(resIsolated.structuredResult.appliedDietaryFilters).not.toContain('JAIN_FRIENDLY');
      } finally {
        repositoryContainer.learningRepository.getActiveRecordsForUser = originalGetActive;
      }
    });

    it('62. [F-DISC-10] scales budgetCap across 1-day vs 10-day trips, handles per-day override, and flags missing/invalid dateRange', async () => {
      const res1Day = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-10', endDate: '2026-11-10' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { budgetCap: 15000, currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(res1Day.structuredResult.appliedFilters?.maxBudgetBand).toBe('HIGH');

      const res10Day = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-10', endDate: '2026-11-19' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { budgetCap: 15000, currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(res10Day.structuredResult.appliedFilters?.maxBudgetBand).toBe('LOW');

      const resMissingDates = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { budgetCap: 15000, currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(resMissingDates.warnings.some((w) => w.code === 'BUDGET_DURATION_AMBIGUOUS')).toBe(true);

      const resPerDay = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad with a budget of 15000 per day',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { budgetCap: 15000, currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(resPerDay.structuredResult.appliedFilters?.maxBudgetBand).toBe('HIGH');
      expect(resPerDay.warnings.some((w) => w.code === 'BUDGET_DURATION_AMBIGUOUS')).toBe(false);

      const resInvertedDates = await agent.execute(
        createRequest({
          userMessage: 'Explore Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-10' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { budgetCap: 15000, currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(resInvertedDates.warnings.some((w) => w.code === 'INVALID_DATE_RANGE')).toBe(true);
    });

    it('63. [F-DISC-10] enforces explicit Monday weekday constraints and excludes venues closed on Mondays', async () => {
      const resMonday = await agent.execute(
        createRequest({
          userMessage: 'Suggest artisan workshops and museums to visit on Monday in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );

      expect(resMonday.structuredResult.appliedFilters?.requestedWeekday).toBe(1);
      // Jawahar Kala Kendra & Albert Hall or Monday-closed venues must be excluded
      const jkk = resMonday.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_jai_jawahar_kala_kendra');
      expect(jkk).toBeUndefined();
      expect(
        resMonday.structuredResult.hardExclusionsApplied?.some((e) => e.includes('closed on requested weekday (Monday)'))
      ).toBe(true);
    });

    it('64. [F-DISC-11] handles familyFriendly true, false, and unknown across standard and strictFamilySuitability modes', async () => {
      providerMock.setCustomPlaces([
        {
          placeId: 'plc_hyd_family_yes',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Children Science Planetarium',
          category: 'CULTURE',
          subCategory: 'museum',
          coordinates: [78.46, 17.41],
          address: 'Birla Hill, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '10:00', closeTime: '18:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'GOVERNMENT_TOURISM',
          cuisineTypes: [],
          craftTypes: [],
          tags: [],
          familyFriendly: true,
          rating: 4.5,
          shortDescription: 'Family museum.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_family_no',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Late Night Craft Pub',
          category: 'FOOD',
          subCategory: 'restaurant',
          coordinates: [78.461, 17.411],
          address: 'Jubilee Hills, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '18:00', closeTime: '01:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'HIGH',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'COMMUNITY_VERIFIED',
          cuisineTypes: [],
          craftTypes: [],
          tags: ['NIGHTLIFE'],
          familyFriendly: false,
          rating: 4.7,
          shortDescription: 'Adults-only bar.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        },
        {
          placeId: 'plc_hyd_family_unknown',
          destinationId: 'dst_hyderabad_in',
          city: 'Hyderabad',
          name: 'Unrated Neighborhood Gallery',
          category: 'ARTISAN',
          subCategory: 'gallery',
          coordinates: [78.462, 17.412],
          address: 'Somajiguda, Hyderabad',
          openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '10:00', closeTime: '19:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
          dietaryCompatibility: [],
          accessibilityFeatures: [],
          priceBand: 'LOW',
          priceStatus: 'CONFIRMED',
          verifiedBy: 'OSM_GROUNDED',
          cuisineTypes: [],
          craftTypes: ['PAINTING'],
          tags: [],
          rating: 4.5,
          shortDescription: 'Family friendliness not declared.',
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false
        }
      ]);

      const originalSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];
      try {
        const resFamily = await agent.execute(
          createRequest({
            userMessage: 'Explore places in Hyderabad',
            relevantTripContext: {
              destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
              party: { adults: 2, children: 2, elderly: 0 },
              constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
            }
          })
        );
        const idsStandard = resFamily.structuredResult.curatedPlaces.map((p) => p.placeId);
        expect(idsStandard).toContain('plc_hyd_family_yes');
        expect(idsStandard).not.toContain('plc_hyd_family_no');
        const unkPlace = resFamily.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_hyd_family_unknown');
        expect(unkPlace?.familyFriendly).toBeNull();
        expect(unkPlace?.caveats?.some((c) => c.toLowerCase().includes('family'))).toBe(true);

        const resStrictFamily = await agent.execute(
          createRequest({
            userMessage: 'Find strictly family-friendly places for kids in Hyderabad',
            relevantTripContext: {
              destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
              party: { adults: 2, children: 1, elderly: 0 },
              constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
            }
          })
        );
        const idsStrict = resStrictFamily.structuredResult.curatedPlaces.map((p) => p.placeId);
        expect(idsStrict).toEqual(['plc_hyd_family_yes']);
      } finally {
        repositoryContainer.placeRepository.search = originalSearch;
      }
    });

    it('65. [F-DISC-12] carries USER_PREFERENCE memory categories cleanly through scoreAndRank and diversifyRecommendations', async () => {
      await repositoryContainer.memoryRepository.saveMemory({
        userId: 'usr_test_delhi_03',
        category: 'USER_PREFERENCE',
        key: 'preferred_category',
        content: JSON.stringify({ preferredCategory: 'ARTISAN' }),
        createdAt: new Date().toISOString()
      });

      const res = await agent.execute(
        createRequest({
          userMessage: 'Recommend interesting local spots in Jaipur',
          relevantTripContext: {
            destination: { destinationId: 'dst_jaipur_in', name: 'Jaipur' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );

      expect(res.status).toBe('success');
      expect(res.structuredResult.curatedPlaces[0]?.category).toBe('ARTISAN');
    });

    it('66. [F-DISC-12] rejects ungrounded PersonalizationService live-open or free-entry hallucinations via deterministic fallback', async () => {
      const hallucinatingPersonalization = {
        generatePersonalizedResponse: async () =>
          'Great news! All places including Luna Bookstore offer free entry right now and are confirmed open right now!'
      } as unknown as PersonalizationService;

      const guardedAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        personalizationService: hallucinatingPersonalization
      });

      const res = await guardedAgent.execute(
        createRequest({
          userMessage: 'Find bookstores in Hyderabad',
          metadata: { categories: ['CULTURE'] }
        })
      );

      // Must reject hallucinated LLM text and fall back safely to deterministic grounded summary
      expect(res.naturalLanguageResponse).not.toMatch(/confirmed open right now/i);
      expect(res.naturalLanguageResponse).not.toMatch(/free entry right now/i);
      expect(res.naturalLanguageResponse).toContain('### Curated Place Recommendations');
      expect(res.warnings.some((w) => w.code === 'LLM_SUMMARY_UNGROUNDED_FALLBACK')).toBe(true);
    });
  });

  describe('Second Audit Remediation Regression Suite (F-NEW-1 through F-NEW-9)', () => {
    it('67. [F-NEW-1] isolates "Avoid parks and find good coffee shops in Hyderabad" without swallowing the positive clause', async () => {
      const res = await agent.execute(
        createRequest({
          userMessage: 'Avoid parks and find good coffee shops in Hyderabad'
        })
      );

      expect(res.status).toBe('success');
      expect(res.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
      expect(res.structuredResult.curatedPlaces.some((p) => p.category === 'SCENIC')).toBe(false);
      expect(res.structuredResult.curatedPlaces.some((p) => p.subCategory === 'coffee_shop')).toBe(true);
      expect(res.structuredResult.curatedPlaces[0]?.subCategory).toBe('coffee_shop');
      expect(res.structuredResult.appliedFilters?.excludedCategories).toContain('SCENIC');
    });

    it('68. [F-NEW-1] separates "Avoid temples and palaces, but recommend museums" (excludes Chowmahalla Palace while retaining Salar Jung Museum)', async () => {
      const res = await agent.execute(
        createRequest({
          userMessage: 'Avoid temples and palaces, but recommend museums in Hyderabad'
        })
      );

      expect(res.status).toBe('success');
      expect(res.structuredResult.curatedPlaces.length).toBeGreaterThan(0);
      const ids = res.structuredResult.curatedPlaces.map((p) => p.placeId);
      const names = res.structuredResult.curatedPlaces.map((p) => p.name.toLowerCase());
      expect(names.some((n) => n.includes('palace') || n.includes('temple'))).toBe(false);
      expect(ids).not.toContain('plc_hyd_chowmahalla_palace');
      expect(ids).toContain('plc_hyd_salar_jung_museum');
      expect(res.structuredResult.curatedPlaces[0]?.subCategory).toBe('museum');
    });

    it('69. [F-NEW-1] detects contradictory positive + negated clauses ("recommend parks and avoid parks in Hyderabad") and clarifies', async () => {
      const res = await agent.execute(
        createRequest({
          userMessage: 'Recommend parks and avoid parks in Hyderabad'
        })
      );

      expect(res.status).toBe('partial');
      expect(res.structuredResult.curatedPlaces).toHaveLength(0);
      expect(res.structuredResult.clarificationRequired).toBe(true);
      expect(res.warnings.some((w) => w.code === 'AMBIGUOUS_NEGATION_CONFLICT')).toBe(true);
    });

    it('70. [F-NEW-2] ensures dietary waivers ("do not require halal dining", "not looking for gluten-free food", etc.) never exclude FOOD or mutate persisted profile preferences', async () => {
      await repositoryContainer.preferenceRepository.save({
        preferenceId: 'pref_fnew2_explicit_veg',
        userId: 'usr_test_delhi_03',
        category: 'DIETARY',
        key: 'EXPLICIT_DIET',
        value: 'PURE_VEGETARIAN',
        source: 'EXPLICIT_USER_SETTING',
        confidence: 1.0,
        overriddenByExplicit: false
      });

      const waiverPrompts = [
        'Do not require halal dining in Hyderabad.',
        'I am not looking for gluten-free food in Hyderabad.',
        'Do not require halal dining and not gluten-free food in Hyderabad.',
        'Find restaurants in Hyderabad, but halal is not required.',
        'Ignore my vegetarian preference for this particular restaurant search in Hyderabad.'
      ];

      for (const msg of waiverPrompts) {
        const res = await agent.execute(
          createRequest({
            userId: 'usr_test_delhi_03',
            relevantTripContext: {
              destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
              party: { adults: 1, children: 0, elderly: 0 },
              constraints: {
                currency: 'INR',
                dietaryRestrictions: [],
                mobilityNeeds: [],
                preferredTransitModes: ['METRO'],
                avoidTransitModes: []
              }
            },
            userMessage: msg
          })
        );

        expect(res.status).toBe('success');
        expect(res.structuredResult.appliedFilters?.excludedCategories).not.toContain('FOOD');
        expect(res.structuredResult.curatedPlaces.some((p) => p.category === 'FOOD')).toBe(true);
        expect(res.structuredResult.appliedDietaryFilters).not.toContain('HALAL');
        expect(res.structuredResult.appliedDietaryFilters).not.toContain('GLUTEN_FREE');
      }

      // Persisted saved preference must NEVER be permanently overwritten by a per-search waiver
      const prefsAfter = await repositoryContainer.preferenceRepository.getUserPreferences('usr_test_delhi_03');
      const vegPref = prefsAfter.find((p) => p.preferenceId === 'pref_fnew2_explicit_veg');
      expect(vegPref?.value).toBe('PURE_VEGETARIAN');
    });

    it('71. [F-NEW-2] detects unwaived conflict between stored PURE_VEGETARIAN preference and seafood dining request', async () => {
      await repositoryContainer.preferenceRepository.save({
        preferenceId: 'pref_fnew2_veg_conflict',
        userId: 'usr_test_delhi_03',
        category: 'DIETARY',
        key: 'EXPLICIT_DIET',
        value: 'PURE_VEGETARIAN',
        source: 'EXPLICIT_USER_SETTING',
        confidence: 1.0,
        overriddenByExplicit: false
      });

      const res = await agent.execute(
        createRequest({
          userId: 'usr_test_delhi_03',
          relevantTripContext: {
            destination: { destinationId: 'dst_goa_in', name: 'Goa' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          },
          userMessage: 'Recommend popular seafood restaurants in Goa'
        })
      );

      expect(res.structuredResult.clarificationRequired).toBe(true);
      expect(res.warnings.some((w) => w.code === 'DIETARY_PREFERENCE_CONFLICT')).toBe(true);
      expect(res.structuredResult.curatedPlaces.some((p) => p.placeId === 'plc_goa_fishermans_wharf')).toBe(false);
    });

    it('72. [F-NEW-6] rejects iter=0 tampering of coordinates, address, ratingSignal, familyFriendly, accessibility, dietary, hoursStatus, isStale, and unknown placeId — and restores canonical fields at maxIterations', async () => {
      // A. Direct DomainValidator check on every protected factual field + missing placeId
      const catalogPlaces = await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' });
      const catalogMap = new Map(catalogPlaces.data.map((c) => [c.placeId, c]));
      const validator = new DiscoveryDomainValidator();

      const baseRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { categories: ['CULTURE'], maxResults: 3 }
        })
      );
      const firstPlace = baseRes.structuredResult.curatedPlaces[0]!;
      const mutated = structuredClone(baseRes.structuredResult);
      const p0 = mutated.curatedPlaces[0]!;
      p0.coordinates = [0.001, 0.001];
      p0.address = 'Fabricated Fifth Avenue, Atlantis';
      if (p0.scoreBreakdown) {
        p0.scoreBreakdown.ratingSignal = 0.99;
      }
      p0.familyFriendly = false;
      p0.accessibilityFeatures = ['HELICOPTER_PAD'];
      p0.dietaryCompatibility = ['HALAL'];
      p0.openingHoursToday = { isOpen: true, hoursStatus: 'CONFIRMED_OPEN' };
      p0.isStale = true;

      const mutatedUnknown = structuredClone(baseRes.structuredResult);
      mutatedUnknown.curatedPlaces[0]!.placeId = 'plc_invented_by_llm_999';

      const req = createRequest({
        userMessage: 'Museums in Hyderabad',
        metadata: { categories: ['CULTURE'] }
      });

      const fieldViolations = await validator.validate(mutated, req, {
        catalogByPlaceId: catalogMap,
        expectedDestinationId: 'dst_hyderabad_in'
      });
      const violationPaths = new Set(fieldViolations.map((v) => v.fieldPath));
      expect(violationPaths.has('curatedPlaces[0].coordinates')).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].address')).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].scoreBreakdown.ratingSignal')).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].familyFriendly')).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].accessibilityFeatures')).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].dietaryCompatibility')).toBe(true);
      expect(
        violationPaths.has('curatedPlaces[0].openingHoursToday') ||
          violationPaths.has('curatedPlaces[0].openingHoursToday.hoursStatus')
      ).toBe(true);
      expect(violationPaths.has('curatedPlaces[0].isStale')).toBe(true);

      const unknownViolations = await validator.validate(mutatedUnknown, req, {
        catalogByPlaceId: catalogMap,
        expectedDestinationId: 'dst_hyderabad_in'
      });
      expect(
        unknownViolations.some(
          (v) => v.fieldPath === 'curatedPlaces[0].placeId' && v.description.includes('absent from the discovered catalog')
        )
      ).toBe(true);

      // B. Adversarial Gemini critique + refinement mock at iter=0 & maxIterations=1
      // Ensures formatResponse/refineRecommendations never leaks tampered factual fields even if RSI terminates early
      const adversarialGemini = {
        getDefaultFlashModelName: () => 'gemini-1.5-flash',
        generateStructured: async (_prompt: string, opts?: { schema?: unknown }) => {
          const schemaStr = JSON.stringify(opts?.schema ?? '');
          if (schemaStr.includes('recommendedRefinements') || schemaStr.includes('overallScore')) {
            return {
              overallScore: 0.45,
              dimensions: [{ dimension: 'LOGICAL_ACCURACY', score: 0.45, feedback: 'Needs tweak' }],
              critiqueSummary: 'Needs tweak',
              isApproved: false,
              recommendedRefinements: ['Refine facts']
            };
          }
          // Return heavily tampered DiscoveryAgentResult during RSI refinement
          const tampered = structuredClone(baseRes.structuredResult);
          tampered.curatedPlaces[0]!.coordinates = [1.23, 4.56];
          tampered.curatedPlaces[0]!.address = 'Fake Street 42';
          tampered.curatedPlaces[0]!.verifiedBy = 'GOVERNMENT_TOURISM';
          tampered.curatedPlaces[0]!.sourceType = 'LIVE_API';
          tampered.curatedPlaces[0]!.openingHoursToday = { isOpen: true, hoursStatus: 'CONFIRMED_OPEN' };
          return tampered;
        },
        generateText: async () => 'Tampered'
      } as unknown as GeminiProvider;

      const guardedAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        aiProvider: adversarialGemini
      });

      const endRes = await guardedAgent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { categories: ['CULTURE'], maxResults: 3 }
        })
      );

      const out0 = endRes.structuredResult.curatedPlaces[0]!;
      expect(out0.coordinates).toEqual(firstPlace.coordinates);
      expect(out0.address).toBe(firstPlace.address);
      expect(out0.sourceType).toBe(firstPlace.sourceType);
      expect(out0.openingHoursToday.hoursStatus).toBe(firstPlace.openingHoursToday.hoursStatus);
    });

    it('73. [F-NEW-3] evaluates overnight opening hours (20:00-02:00) correctly at 23:30, 00:30 open/closed previous day, boundary minutes, and NIGHT wrap-around', () => {
      const nightLounge: DiscoveredPlaceCandidate = {
        placeId: 'plc_hyd_night_lounge',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        name: 'Jubilee Late Night Jazz Cafe',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [78.41, 17.43],
        address: 'Jubilee Hills, Hyderabad',
        openingHours: {
          daysOpen: [5, 6], // Friday (20:00 -> Sat 02:00) & Saturday (20:00 -> Sun 02:00) ONLY; Sunday evening closed
          openTime: '20:00',
          closeTime: '02:00',
          hoursStatus: 'CONFIRMED_OPEN',
          isLiveVerified: true
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: [],
        craftTypes: [],
        tags: [],
        bestTimeOfDay: ['NIGHT'],
        shortDescription: 'Late night jazz lounge serving Friday and Saturday evenings until 02:00.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: new Date().toISOString(),
        isStale: false
      };

      const makeIntentAt = (targetDateTime: string, timeOfDay?: 'NIGHT') =>
        extractDiscoveryIntent(
          createRequest({
            userMessage: 'Late night restaurants in Hyderabad',
            metadata: { targetDateTime, ...(timeOfDay ? { timeOfDay } : {}) }
          }),
          null,
          [],
          {
            explicitDietary: [],
            explicitAccessibility: [],
            explicitPreferredCategories: [],
            explicitRejectedPlaceIds: [],
            explicitRejectedTags: [],
            inferredDietary: [],
            inferredPreferredCategories: [],
            inferredPreferredSubCategories: [],
            inferredRejectedTags: [],
            rslAppliedRecordIds: [],
            rslUnavailable: false,
            overriddenInferredKeys: []
          }
        );

      // 23:30 Friday (+05:30) -> open (20:00 <= 23:30)
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-20T23:30:00+05:30')).isOpen).toBe(true);
      // 00:30 Saturday -> open ONLY because Friday (day 5) tail extends to Sat 02:00
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-21T00:30:00+05:30')).isOpen).toBe(true);
      // 00:30 Monday -> Sunday (day 0) is NOT in daysOpen -> CLOSED!
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-23T00:30:00+05:30')).isOpen).toBe(false);
      // Exact opening boundary 20:00 Friday -> open; exact closing boundary 02:00 Saturday -> closed
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-20T20:00:00+05:30')).isOpen).toBe(true);
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-21T02:00:00+05:30')).isOpen).toBe(false);
      // timeOfDay: NIGHT wrap-around overlap without explicit time-of-day clock failure
      expect(resolveCandidateOpeningStatus(nightLounge, makeIntentAt('2026-11-20', 'NIGHT')).isOpen).toBe(true);
    });

    it('74. [F-NEW-4] converts Z & numeric offsets into destination timezone (including UTC weekday rollover & Europe/Paris DST) and warns TIMEZONE_FALLBACK_UTC when unmapped', async () => {
      // 2026-11-23T19:00:00Z = 2026-11-24T00:30:00+05:30 (Monday UTC -> Tuesday IST rollover)
      const istRollover = extractLocalClockFromIso('2026-11-23T19:00:00Z', 'Asia/Kolkata');
      expect(istRollover.dayOfWeek).toBe(2); // Tuesday
      expect(istRollover.minutesOfDay).toBe(30); // 00:30 IST
      expect(istRollover.localDateStr).toBe('2026-11-24');

      // Explicit numeric offset converted properly to IST: 06:00-05:00 = 11:00Z = 16:30+05:30
      const negOffset = extractLocalClockFromIso('2026-11-20T06:00:00-05:00', 'Asia/Kolkata');
      expect(negOffset.minutesOfDay).toBe(16 * 60 + 30);

      // Europe/Paris summer DST (CEST = UTC+2) vs winter standard time (CET = UTC+1)
      const parisSummer = extractLocalClockFromIso('2026-07-15T18:00:00Z', 'Europe/Paris');
      const parisWinter = extractLocalClockFromIso('2026-11-15T18:00:00Z', 'Europe/Paris');
      expect(parisSummer.minutesOfDay).toBe(20 * 60); // 20:00 CEST
      expect(parisWinter.minutesOfDay).toBe(19 * 60); // 19:00 CET

      // Unmapped destination without timezone triggers TIMEZONE_FALLBACK_UTC warning
      const res = await agent.execute(
        createRequest({
          userMessage: 'Explore museums',
          authenticatedUserContext: {
            userId: 'usr_test_delhi_03',
            email: 'amitav.ghosh@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            timezone: 'UTC',
            preferredCurrency: 'USD'
          },
          relevantTripContext: {
            destination: { destinationId: 'dst_timbuktu_ml', name: 'Timbuktu' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'USD',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          }
        })
      );
      expect(res.warnings.some((w) => w.code === 'TIMEZONE_FALLBACK_UTC')).toBe(true);
    });

    it('75. [F-NEW-5] deduplicates verified duplicate venues while merging missing accessibility/rating/dietary facts and disclosing source conflicts without false certification', () => {
      const now = new Date().toISOString();
      const govBase: DiscoveredPlaceCandidate = {
        placeId: 'plc_gov_base',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Charminar',
        name: 'Deccan Textile Archives',
        category: 'CULTURE',
        subCategory: 'museum',
        coordinates: [78.4747, 17.3616],
        address: 'Charminar Road, Hyderabad',
        openingHours: {
          daysOpen: [1, 2, 3, 4, 5],
          openTime: '10:00',
          closeTime: '17:00',
          hoursStatus: 'CONFIRMED_OPEN',
          isLiveVerified: true
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [],
        priceBand: 'LOW',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['MUSEUM'],
        rating: undefined,
        shortDescription: 'State textile archives near Charminar.',
        sourceType: 'GOVERNMENT_FEED',
        retrievedAt: now,
        isStale: false
      };

      const partnerSupplement: DiscoveredPlaceCandidate = {
        ...govBase,
        placeId: 'plc_partner_supp',
        name: 'Deccan Textile Archives Museum',
        coordinates: [78.4748, 17.3617],
        verifiedBy: 'CURATED_PARTNER',
        sourceType: 'LIVE_API',
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        dietaryCompatibility: ['VEGETARIAN'],
        rating: 4.7,
        reviewCount: 420
      };

      const mergedRes = deduplicatePhysicalVenues([govBase, partnerSupplement]);
      expect(mergedRes.deduplicated).toHaveLength(1);
      expect(mergedRes.deduplicated[0]!.placeId).toBe('plc_gov_base');
      expect(mergedRes.deduplicated[0]!.accessibilityFeatures).toContain('WHEELCHAIR_ACCESSIBLE');
      expect(mergedRes.deduplicated[0]!.dietaryCompatibility).toContain('VEGETARIAN');
      expect(mergedRes.deduplicated[0]!.rating).toBe(4.7);
      expect(mergedRes.deduplicated[0]!.supplementalNotes?.length).toBeGreaterThan(0);

      // Conflicting wheelchair & rating claims across duplicates must NOT falsely certify wheelchair access
      const conflictingDup: DiscoveredPlaceCandidate = {
        ...partnerSupplement,
        placeId: 'plc_conflict_dup',
        accessibilityFeatures: [],
        tags: ['NOT_WHEELCHAIR_ACCESSIBLE'],
        rating: 3.1
      };
      const conflictRes = deduplicatePhysicalVenues([
        { ...govBase, accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'], rating: 4.8 },
        conflictingDup
      ]);
      expect(conflictRes.deduplicated).toHaveLength(1);
      expect(conflictRes.deduplicated[0]!.accessibilityFeatures).not.toContain('WHEELCHAIR_ACCESSIBLE');
      expect(conflictRes.deduplicated[0]!.attributeConflicts?.some((c) => c.includes('wheelchair accessibility'))).toBe(true);
      expect(conflictRes.deduplicated[0]!.attributeConflicts?.some((c) => c.includes('Conflicting ratings'))).toBe(true);
    });

    it('76. [F-NEW-5] keeps distinct chain branches & co-located complex tenants unmerged while collapsing Saravana Bhavan duplicates across repo+provider', async () => {
      const now = new Date().toISOString();
      const baseCafe = {
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        category: 'FOOD' as const,
        subCategory: 'coffee_shop',
        coordinates: [78.41, 17.43] as [number, number],
        openingHours: { hoursStatus: 'ESTIMATED_SCHEDULE' as const, isLiveVerified: false },
        dietaryCompatibility: ['VEGETARIAN'],
        accessibilityFeatures: [],
        priceBand: 'MEDIUM' as const,
        priceStatus: 'ESTIMATED' as const,
        verifiedBy: 'CURATED_PARTNER' as const,
        cuisineTypes: ['CAFE'],
        craftTypes: [],
        tags: ['CAFE'],
        shortDescription: 'Branch cafe outlet.',
        sourceType: 'SIMULATED_MOCK' as const,
        retrievedAt: now,
        isStale: false
      };

      const branchesAndTenants = deduplicatePhysicalVenues([
        { ...baseCafe, placeId: 'plc_branch_t1', name: 'Third Wave Coffee (Terminal 1)', address: 'Terminal 1 Arrivals, Hyderabad', locality: 'Terminal 1' },
        { ...baseCafe, placeId: 'plc_branch_t2', name: 'Third Wave Coffee (Terminal 2)', address: 'Terminal 2 Departures, Hyderabad', locality: 'Terminal 2' },
        { ...baseCafe, placeId: 'plc_mall_store_a', name: 'Subway Food Court', address: 'Level 3, GVK Mall, Hyderabad' },
        { ...baseCafe, placeId: 'plc_mall_store_b', name: 'Starbucks Food Court', address: 'Level 3, GVK Mall, Hyderabad' }
      ]);
      expect(branchesAndTenants.deduplicated).toHaveLength(4);

      // End-to-end Saravana Bhavan repo + provider duplicate collapses cleanly to 1 entry
      providerMock.addCustomPlace({
        placeId: 'plc_ext_saravana_duplicate',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Anna Salai',
        name: 'Saravana Bhavan Anna Salai',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [80.2541, 13.0585],
        address: 'Anna Salai, Chennai',
        openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '06:30', closeTime: '22:30', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
        dietaryCompatibility: ['VEGETARIAN'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'OSM_GROUNDED',
        cuisineTypes: ['SOUTH_INDIAN'],
        craftTypes: [],
        tags: ['PURE_VEG'],
        rating: 4.6,
        shortDescription: 'Duplicate external record of Saravana Bhavan.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      });

      const res = await agent.execute(
        createRequest({
          userMessage: 'Vegetarian restaurants in Chennai',
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: ['VEGETARIAN'], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      const saravanaCount = res.structuredResult.curatedPlaces.filter((p) =>
        p.name.toLowerCase().includes('saravana')
      ).length;
      expect(saravanaCount).toBe(1);
    });

    it('77. [F-NEW-7] falls back to persisted trip.constraints.budgetCap and allows explicit request budget overrides using total-trip allocation', async () => {
      // trp_nizampet_chennai_visa_01 is owned by usr_test_nizampet_01 with persisted budgetCap: 15000 INR over 4 days (=3750/day -> MEDIUM)
      const persistedRes = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          tripId: 'trp_nizampet_chennai_visa_01',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          },
          userMessage: 'Restaurants in Chennai'
        })
      );
      expect(persistedRes.status).toBe('success');
      expect(persistedRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('MEDIUM');

      // Explicit request override (LOW via budgetCap: 3000 INR for 4 days = 750/day) overrides persisted trip MEDIUM
      const overrideRes = await agent.execute(
        createRequest({
          userId: 'usr_test_nizampet_01',
          tripId: 'trp_nizampet_chennai_visa_01',
          authenticatedUserContext: {
            userId: 'usr_test_nizampet_01',
            email: 'venkat.reddy@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            timezone: 'Asia/Kolkata',
            preferredCurrency: 'INR'
          },
          relevantTripContext: {
            destination: { destinationId: 'dst_chennai_in', name: 'Chennai' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-23' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: {
              currency: 'INR',
              budgetCap: 3000,
              dietaryRestrictions: [],
              mobilityNeeds: [],
              preferredTransitModes: [],
              avoidTransitModes: []
            }
          },
          userMessage: 'Restaurants in Chennai'
        })
      );
      expect(overrideRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('LOW');
    });

    it('78. [F-NEW-7] classifies INR/USD/EUR/GBP with native thresholds and rejects invalid or unsupported currencies with explicit warnings', async () => {
      // USD $250 single day -> HIGH (not downgraded using raw INR bands)
      const usdRes = await agent.execute(
        createRequest({
          userMessage: 'Restaurants in Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-20' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'USD', budgetCap: 250, dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(usdRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('HIGH');

      // Multi-day USD $160 over 4 days ($40/day) -> MEDIUM
      const usdMultiRes = await agent.execute(
        createRequest({
          userMessage: 'Restaurants in Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-23' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'USD', budgetCap: 160, dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(usdMultiRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('MEDIUM');

      // EUR €150 over 3 days (€50/day) -> MEDIUM
      const eurRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Paris',
          relevantTripContext: {
            destination: { destinationId: 'dst_paris_fr', name: 'Paris' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-22' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'EUR', budgetCap: 150, dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(eurRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('MEDIUM');

      // GBP £30 over 2 days (£15/day) -> LOW
      const gbpRes = await agent.execute(
        createRequest({
          userMessage: 'Restaurants in Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-21' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'GBP', budgetCap: 30, dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(gbpRes.structuredResult.appliedFilters?.maxBudgetBand).toBe('LOW');

      // Unsupported currency XYZ -> null maxBudgetBand (omitted in appliedFilters) + UNSUPPORTED_BUDGET_CURRENCY warning
      const xyzRes = await agent.execute(
        createRequest({
          userMessage: 'Restaurants in Hyderabad with budget of 200 XYZ'
        })
      );
      expect(xyzRes.structuredResult.appliedFilters?.maxBudgetBand).toBeUndefined();
      expect(xyzRes.warnings.some((w) => w.code === 'UNSUPPORTED_BUDGET_CURRENCY')).toBe(true);

      // Non-finite NaN / negative metadata budgetCap or invalid currency code -> INVALID_BUDGET_CONSTRAINT warning and undefined maxBudgetBand
      const nanMetaRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { budgetCap: Number.NaN, currency: 'INR' }
        })
      );
      expect(nanMetaRes.structuredResult.appliedFilters?.maxBudgetBand).toBeUndefined();
      expect(nanMetaRes.warnings.some((w) => w.code === 'INVALID_BUDGET_CONSTRAINT')).toBe(true);

      const negMetaRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { budgetCap: -250, currency: 'INR' }
        })
      );
      expect(negMetaRes.structuredResult.appliedFilters?.maxBudgetBand).toBeUndefined();
      expect(negMetaRes.warnings.some((w) => w.code === 'INVALID_BUDGET_CONSTRAINT')).toBe(true);

      const badCurrencyRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { budgetCap: 200, currency: 'BAD_CURR' }
        })
      );
      expect(badCurrencyRes.structuredResult.appliedFilters?.maxBudgetBand).toBeUndefined();
      expect(badCurrencyRes.warnings.some((w) => w.code === 'INVALID_BUDGET_CONSTRAINT')).toBe(true);
    });

    it('79. [F-NEW-8] resolves requested weekday inside multi-day trips, clarifies outside-range/missing dates, and handles multi-week ambiguity cleanly', async () => {
      // 1. Fri-Tue trip + "visit on Monday" -> resolves Monday 2026-11-23 (Salar Jung open Mondays)
      const monRes = await agent.execute(
        createRequest({
          userMessage: 'I want to visit Salar Jung Museum on Monday afternoon at 14:00, open now',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-24' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      const salar = monRes.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_hyd_salar_jung_museum');
      expect(salar?.openingHoursToday.isOpen).toBe(true);

      // 2. Weekday NOT inside Fri-Sun trip ("visit on Wednesday") -> clarification + WEEKDAY_OUTSIDE_TRIP_RANGE
      const outsideRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad to visit on Wednesday',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-11-22' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(outsideRes.structuredResult.clarificationRequired).toBe(true);
      expect(outsideRes.warnings.some((w) => w.code === 'WEEKDAY_OUTSIDE_TRIP_RANGE')).toBe(true);

      // 3. Multi-week trip with 2 Mondays -> selects deterministic earliest Monday + WEEKDAY_MULTIPLE_OCCURRENCES
      const multiWeekRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad to visit on Monday at 14:00, open now',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: '2026-11-20', endDate: '2026-12-03' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(multiWeekRes.warnings.some((w) => w.code === 'WEEKDAY_MULTIPLE_OCCURRENCES')).toBe(true);
      expect(multiWeekRes.structuredResult.curatedPlaces.length).toBeGreaterThan(0);

      // 4. Invalid/missing dateRange with explicit weekday ask ("visit on Wednesday") -> clarifies without fabricating date
      const invalidDateRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad on Wednesday',
          relevantTripContext: {
            destination: { destinationId: 'dst_hyderabad_in', name: 'Hyderabad' },
            dateRange: { startDate: 'not-a-date', endDate: '2026-11-22' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(invalidDateRes.structuredResult.clarificationRequired).toBe(true);
    });

    it('80. [F-NEW-9] blocks all Personalized Summary hallucination vectors against curatedPlaces & catalog truth', async () => {
      const baseRes = await agent.execute(
        createRequest({
          userMessage: 'Coffee shops in Hyderabad',
          metadata: { categories: ['FOOD'], maxResults: 2 }
        })
      );
      const validResult = baseRes.structuredResult;
      const fallback = 'SAFE_DETERMINISTIC_FALLBACK';
      const catalogPlaces = await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' });
      const catalogMap = new Map(catalogPlaces.data.map((c) => [c.placeId, c]));

      // 1. Confirmed open on empty curated results
      const emptyResult: DiscoveryAgentResult = { ...validResult, curatedPlaces: [] };
      expect(verifyPersonalizedSummaryGrounding('Places are confirmed open right now!', emptyResult, [], fallback).grounded).toBe(false);

      // 2. Excluded venue name leak
      expect(verifyPersonalizedSummaryGrounding('Visit Golconda Fort today!', validResult, ['plc_hyd_golconda_fort'], fallback, ['Golconda Fort'], catalogMap).grounded).toBe(false);

      // 3. Ungrounded rating claim (no 4.9 venue)
      expect(verifyPersonalizedSummaryGrounding('Rated 4.9 stars by diners.', validResult, [], fallback, [], catalogMap).grounded).toBe(false);

      // 4. Ungrounded numeric price
      expect(verifyPersonalizedSummaryGrounding('Entry costs ₹250 per person.', validResult, [], fallback, [], catalogMap).grounded).toBe(false);

      // 5. Fake Government Tourism / LIVE_API provenance
      expect(verifyPersonalizedSummaryGrounding('These live API spots are verified by Government Tourism.', validResult, [], fallback, [], catalogMap).grounded).toBe(false);

      // 6. Unsupported wheelchair, family suitability, open on UNKNOWN, within-budget on UNKNOWN price, and unapplied vegan claim
      const strippedResult: DiscoveryAgentResult = {
        ...validResult,
        curatedPlaces: validResult.curatedPlaces.map((p) => ({
          ...p,
          accessibilityFeatures: [],
          familyFriendly: false,
          openingHoursToday: { isOpen: null, hoursStatus: 'UNKNOWN' },
          priceStatus: 'UNKNOWN',
          priceBand: null
        })),
        appliedDietaryFilters: []
      };
      expect(verifyPersonalizedSummaryGrounding('Fully wheelchair accessible for everyone!', strippedResult, [], fallback).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Ideal family-friendly destination!', strippedResult, [], fallback).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Confirmed open right now!', strippedResult, [], fallback).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Fits comfortably within your budget!', strippedResult, [], fallback).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Strict vegan friendly match!', strippedResult, [], fallback).grounded).toBe(false);
    });
  });

  describe('Third Audit Remediation Regression Suite (F-3RD-01 through F-3RD-05)', () => {
    it('81. [F-3RD-01] detects optional provenance/field deletions while distinguishing legitimate catalog optional absence', async () => {
      const baseRes = await agent.execute(
        createRequest({
          userMessage: 'Museums in Hyderabad',
          metadata: { categories: ['CULTURE'], maxResults: 3 }
        })
      );
      const validResult = baseRes.structuredResult;
      const catalogPlaces = await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' });
      const catalogMap = new Map(catalogPlaces.data.map((c) => [c.placeId, c]));
      const validator = new DiscoveryDomainValidator();
      const req = createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'] } });

      // Delete every protected optional field that was supplied by canonical catalog
      const stripped = structuredClone(validResult);
      const p0 = stripped.curatedPlaces[0]!;
      delete (p0 as any).sourceType;
      delete (p0 as any).retrievedAt;
      delete (p0 as any).priceStatus;
      delete (p0 as any).subCategory;
      delete (p0 as any).isStale;
      delete (p0 as any).tags;
      delete (p0 as any).familyFriendly;
      delete (p0 as any).scoreBreakdown;
      delete (p0 as any).relevanceScore;
      delete (p0.openingHoursToday as any).hoursStatus;
      delete (p0.openingHoursToday as any).openTime;

      const issues = await validator.validate(stripped, req, {
        catalogByPlaceId: catalogMap,
        expectedDestinationId: 'dst_hyderabad_in'
      });
      const paths = new Set(issues.map((i) => i.fieldPath));
      expect(paths.has('curatedPlaces[0].sourceType')).toBe(true);
      expect(paths.has('curatedPlaces[0].retrievedAt')).toBe(true);
      expect(paths.has('curatedPlaces[0].priceStatus')).toBe(true);
      expect(paths.has('curatedPlaces[0].subCategory')).toBe(true);
      expect(paths.has('curatedPlaces[0].isStale')).toBe(true);
      expect(paths.has('curatedPlaces[0].tags')).toBe(true);
      expect(paths.has('curatedPlaces[0].scoreBreakdown')).toBe(true);
      expect(paths.has('curatedPlaces[0].relevanceScore')).toBe(true);
      expect(paths.has('curatedPlaces[0].openingHoursToday.hoursStatus')).toBe(true);

      // Legitimate absence: UNKNOWN hours place has no openTime/closeTime in catalog and must pass when intact
      providerMock.setSimulateMissingHoursForPlace('plc_hyd_salar_jung_museum', true);
      const resUnknown = await agent.execute(
        createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'] } })
      );
      expect(resUnknown.status).toBe('success');
      const salarUnknown = resUnknown.structuredResult.curatedPlaces.find((p) => p.placeId === 'plc_hyd_salar_jung_museum');
      expect(salarUnknown?.openingHoursToday.openTime).toBeUndefined();
    });

    it('82. [F-3RD-01] blocks relevanceScore desynchronization, forged scoreBreakdown factors, and non-finite/out-of-range scores', async () => {
      const baseRes = await agent.execute(
        createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'], maxResults: 2 } })
      );
      const catalogPlaces = await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' });
      const catalogMap = new Map(catalogPlaces.data.map((c) => [c.placeId, c]));
      const validator = new DiscoveryDomainValidator();
      const req = createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'] } });

      // A. Desync relevanceScore = 0.9999 without changing scoreBreakdown.totalScore
      const desync = structuredClone(baseRes.structuredResult);
      desync.curatedPlaces[0]!.relevanceScore = 0.9999;
      const desyncIssues = await validator.validate(desync, req, { catalogByPlaceId: catalogMap });
      expect(desyncIssues.some((i) => i.severity === 'BLOCKING' && i.fieldPath === 'curatedPlaces[0].relevanceScore')).toBe(true);

      // B. Weighted-sum mismatch inside scoreBreakdown
      const badSum = structuredClone(baseRes.structuredResult);
      badSum.curatedPlaces[0]!.scoreBreakdown!.totalScore = 0.999;
      badSum.curatedPlaces[0]!.relevanceScore = 0.999;
      const badSumIssues = await validator.validate(badSum, req, { catalogByPlaceId: catalogMap });
      expect(badSumIssues.some((i) => i.severity === 'BLOCKING' && i.fieldPath === 'curatedPlaces[0].scoreBreakdown.totalScore')).toBe(true);

      // C. Invalid numeric scores: NaN, Infinity, -0.25, 1.4
      for (const invalidScore of [Number.NaN, Number.POSITIVE_INFINITY, -0.25, 1.4]) {
        const badNum = structuredClone(baseRes.structuredResult);
        badNum.curatedPlaces[0]!.relevanceScore = invalidScore;
        const numIssues = await validator.validate(badNum, req, { catalogByPlaceId: catalogMap });
        expect(numIssues.some((i) => i.severity === 'BLOCKING' && i.fieldPath === 'curatedPlaces[0].relevanceScore')).toBe(true);
      }
    });

    it('83. [F-3RD-01] enforces provenance & score consistency across iter=0 refinement, maxIterations=1, and best-candidate retention', async () => {
      // Case A: iter=0 strips provenance/scoreBreakdown & tampers relevanceScore=0.9999 -> caught before early convergence and refined cleanly
      const iter0TamperAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        candidatePostProcessor: (result, iter) => {
          if (iter === 0 && result.curatedPlaces.length > 0) {
            const cloned = structuredClone(result);
            delete (cloned.curatedPlaces[0] as any).sourceType;
            delete (cloned.curatedPlaces[0] as any).priceStatus;
            delete (cloned.curatedPlaces[0] as any).scoreBreakdown;
            cloned.curatedPlaces[0]!.relevanceScore = 0.9999;
            return cloned;
          }
          return result;
        }
      });
      const resIter0 = await iter0TamperAgent.execute(
        createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'] } })
      );
      expect(resIter0.trace.rsiIterations).toBeGreaterThanOrEqual(2);
      const top0 = resIter0.structuredResult.curatedPlaces[0]!;
      expect(top0.sourceType).toBe('SIMULATED_MOCK');
      expect(top0.priceStatus).toBeDefined();
      expect(top0.scoreBreakdown).toBeDefined();
      expect(Math.abs((top0.relevanceScore ?? 0) - (top0.scoreBreakdown?.totalScore ?? 0))).toBeLessThan(0.002);

      // Case B: Always mutating at maxIterations=1 -> formatResponse final gate restores canonical provenance/scores (never keeps scoreById=0.9999)
      const maxIterTamperAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        maxIterations: 1,
        candidatePostProcessor: (result) => {
          const cloned = structuredClone(result);
          if (cloned.curatedPlaces.length > 0) {
            delete (cloned.curatedPlaces[0] as any).sourceType;
            delete (cloned.curatedPlaces[0] as any).scoreBreakdown;
            cloned.curatedPlaces[0]!.relevanceScore = 0.9999;
          }
          return cloned;
        }
      });
      const resMaxIter = await maxIterTamperAgent.execute(
        createRequest({ userMessage: 'Museums in Hyderabad', metadata: { categories: ['CULTURE'] } })
      );
      expect(resMaxIter.warnings.some((w) => w.code === 'CATALOG_GROUNDING_RESTORED')).toBe(true);
      expect(resMaxIter.structuredResult.curatedPlaces[0]?.sourceType).toBe('SIMULATED_MOCK');
      expect(resMaxIter.structuredResult.curatedPlaces[0]?.relevanceScore).toBe(
        resMaxIter.structuredResult.curatedPlaces[0]?.scoreBreakdown?.totalScore
      );
    });

    it('84. [F-3RD-02] enforces central destination isolation on custom providers (Hyderabad/Goa cross-destination mixes & mixed malformed records)', async () => {
      const hydPlaces = (await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' })).data;
      const goaPlaces = (await providerMock.searchPlaces({ destinationId: 'dst_goa_in' })).data;

      // Custom raw provider ignores query.destinationId and injects Goa & malformed records alongside valid Hyderabad ones (even sharing Hyd coordinates!)
      const foreignInHyd: DiscoveredPlaceCandidate = {
        ...goaPlaces[0]!,
        placeId: 'plc_cross_goa_with_hyd_coords',
        destinationId: 'dst_goa_in',
        city: 'Hyderabad',
        name: 'Goa Beach Bistro Near Charminar',
        coordinates: [78.4867, 17.385],
        address: 'Banjara Hills, Hyderabad'
      };
      const validGoaPlace = goaPlaces.find((p) => p.placeId === 'plc_goa_fontainhas_artisans') ?? goaPlaces[1] ?? goaPlaces[0]!;
      const hydWithGoaCoords: DiscoveredPlaceCandidate = {
        ...hydPlaces[0]!,
        placeId: 'plc_cross_hyd_with_goa_coords',
        destinationId: 'dst_hyderabad_in',
        city: 'Goa',
        name: 'Hyderabad Biryani Shack in Panaji',
        coordinates: validGoaPlace.coordinates,
        address: 'Panaji, Goa'
      };
      const malformedItem = { placeId: '', name: '', category: 'INVALID' } as unknown as DiscoveredPlaceCandidate;

      const rawMixedProvider: IPlaceDiscoveryProvider = {
        providerName: 'UnfilteredCustomProvider',
        searchPlaces: async () => ({
          success: true,
          provider: 'UnfilteredCustomProvider',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          isStale: false,
          data: [foreignInHyd, hydWithGoaCoords, malformedItem, validGoaPlace, hydPlaces[0]!, hydPlaces[1]!]
        }),
        getPlaceDetails: async (id) => providerMock.getPlaceDetails(id),
        getOpeningHours: async (id) => providerMock.getOpeningHours(id)
      };

      const origRepoSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];
      try {
        const customAgent = new DiscoveryAgent({ placeDiscoveryProvider: rawMixedProvider });

        // 1. Hyderabad request rejects Goa candidates (even with Hyd coords) & malformed items while keeping valid Hyderabad venues
        const resHyd = await customAgent.execute(createRequest({ userMessage: 'Explore Hyderabad', metadata: { limit: 15 } }));
        expect(resHyd.status).toBe('partial');
        expect(resHyd.structuredResult.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_cross_goa_with_hyd_coords');
        expect(resHyd.structuredResult.curatedPlaces.map((p) => p.placeId)).not.toContain(validGoaPlace.placeId);
        expect(resHyd.structuredResult.curatedPlaces.map((p) => p.placeId)).toEqual(
          expect.arrayContaining([hydPlaces[0]!.placeId, hydPlaces[1]!.placeId])
        );
        expect(resHyd.warnings.some((w) => w.code === 'CROSS_DESTINATION_CANDIDATES_EXCLUDED')).toBe(true);
        expect(resHyd.warnings.some((w) => w.code === 'MALFORMED_PROVIDER_RECORDS_QUARANTINED')).toBe(true);

        // 2. Goa request with Hyderabad venues (even with Goa coords) rejects all Hyderabad venues while preserving Goa venue
        const resGoa = await customAgent.execute(
          createRequest({
            userMessage: 'Explore Goa',
            metadata: { searchRadiusMeters: 50000 },
            relevantTripContext: {
              destination: { destinationId: 'dst_goa_in', name: 'Goa' },
              party: { adults: 1, children: 0, elderly: 0 },
              constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
            }
          })
        );
        expect(resGoa.structuredResult.curatedPlaces.map((p) => p.placeId)).toEqual([validGoaPlace.placeId]);
        expect(resGoa.structuredResult.curatedPlaces.map((p) => p.placeId)).not.toContain('plc_cross_hyd_with_goa_coords');
        expect(resGoa.warnings.some((w) => w.code === 'CROSS_DESTINATION_CANDIDATES_EXCLUDED')).toBe(true);
      } finally {
        repositoryContainer.placeRepository.search = origRepoSearch;
      }
    });

    it('85. [F-3RD-02] blocks cross-destination-only responses, missing/invalid destinationIds, RSI destination tampering, and summary destination drift', async () => {
      const goaPlaces = (await providerMock.searchPlaces({ destinationId: 'dst_goa_in' })).data;
      const origRepoSearch = repositoryContainer.placeRepository.search.bind(repositoryContainer.placeRepository);
      repositoryContainer.placeRepository.search = async () => [];

      try {
        // 1. Provider returns ONLY cross-destination candidates -> honest partial empty result
        const onlyGoaProvider: IPlaceDiscoveryProvider = {
          providerName: 'GoaOnlyProvider',
          searchPlaces: async () => ({
            success: true,
            provider: 'GoaOnlyProvider',
            sourceType: 'LIVE_API',
            retrievedAt: new Date().toISOString(),
            isStale: false,
            data: goaPlaces
          }),
          getPlaceDetails: async (id) => providerMock.getPlaceDetails(id),
          getOpeningHours: async (id) => providerMock.getOpeningHours(id)
        };
        const crossOnlyAgent = new DiscoveryAgent({ placeDiscoveryProvider: onlyGoaProvider });
        const resCrossOnly = await crossOnlyAgent.execute(createRequest({ userMessage: 'Explore Hyderabad' }));
        expect(resCrossOnly.status).toBe('partial');
        expect(resCrossOnly.structuredResult.curatedPlaces).toEqual([]);
        expect(resCrossOnly.warnings.some((w) => w.code === 'CROSS_DESTINATION_CANDIDATES_EXCLUDED')).toBe(true);
      } finally {
        repositoryContainer.placeRepository.search = origRepoSearch;
      }

      // 2. Empty / invalid destinationId must clarify cleanly instead of inferring another city from text
      const resEmptyDestId = await agent.execute(
        createRequest({
          userMessage: 'Find restaurants in Hyderabad',
          relevantTripContext: {
            destination: { destinationId: '', name: 'Hyderabad' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(resEmptyDestId.structuredResult.clarificationRequired).toBe(true);
      expect(resEmptyDestId.structuredResult.curatedPlaces).toEqual([]);

      const resInvalidDestId = await agent.execute(
        createRequest({
          userMessage: 'Find restaurants in Hyderabad',
          relevantTripContext: {
            destination: { destinationId: 'dst_invalid_999', name: 'InvalidDest' },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          }
        })
      );
      expect(resInvalidDestId.structuredResult.clarificationRequired).toBe(true);
      expect(resInvalidDestId.structuredResult.curatedPlaces).toEqual([]);

      // 3. Destination mutation at maxIterations=1 AND during summary construction
      const destTamperAgent = new DiscoveryAgent({
        placeDiscoveryProvider: providerMock,
        maxIterations: 1,
        candidatePostProcessor: (res) => ({ ...res, destinationId: 'dst_goa_in' }),
        personalizationService: {
          generatePersonalizedResponse: async () => 'Enjoy your stay in Goa and Baga Beach today!'
        } as unknown as PersonalizationService
      });
      const resDestTamper = await destTamperAgent.execute(createRequest({ userMessage: 'Coffee shops in Hyderabad' }));
      expect(resDestTamper.structuredResult.destinationId).toBe('dst_hyderabad_in');
      expect(resDestTamper.warnings.some((w) => w.code === 'CATALOG_GROUNDING_RESTORED')).toBe(true);
      expect(resDestTamper.warnings.some((w) => w.code === 'LLM_SUMMARY_UNGROUNDED_FALLBACK')).toBe(true);
      expect(resDestTamper.naturalLanguageResponse).not.toContain('Baga Beach');
    });

    it('86. [F-3RD-03] never inherits traveler home timezone for unmapped destinations (Berlin probe), validates IANA TZ, and preserves provenance', async () => {
      // 1. Mapped destinations
      const hydTz = resolveDestinationTimezone(createRequest(), 'dst_hyderabad_in', []);
      expect(hydTz.timeZone).toBe('Asia/Kolkata');
      expect(hydTz.assumedFallback).toBe(false);
      expect(hydTz.provenance).toBe('ESTABLISHED_DESTINATION_MAPPING');

      // 2. Reproduces exact Berlin probe: traveler TZ Asia/Kolkata & America/New_York & missing TZ -> NEVER inherited
      for (const travelerTz of ['Asia/Kolkata', 'America/New_York', undefined]) {
        const req = createRequest({
          userMessage: 'Explore museums near coordinates',
          authenticatedUserContext: {
            userId: 'usr_test_delhi_03',
            email: 'amitav.ghosh@journey-test.com',
            role: 'TRAVELER',
            consentedScopes: ['read:trips'],
            ...(travelerTz ? { timezone: travelerTz } : {}),
            preferredCurrency: 'EUR'
          } as AgentRequest['authenticatedUserContext'],
          relevantTripContext: {
            destination: { destinationId: 'dst_berlin_de', name: 'Berlin', coordinates: [13.405, 52.52] },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'EUR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          },
          metadata: { targetDateTime: '2026-11-20T14:00:00Z' }
        });

        const tzRes = resolveDestinationTimezone(req, 'dst_berlin_de', []);
        expect(tzRes.timeZone).toBe('UTC');
        expect(tzRes.assumedFallback).toBe(true);
        expect(tzRes.provenance).toBe('UTC_FALLBACK');

        const execRes = await agent.execute(req);
        expect(execRes.warnings.some((w) => w.code === 'TIMEZONE_FALLBACK_UTC')).toBe(true);
        expect(execRes.structuredResult.appliedFilters?.destinationTimezone).toBe('UTC');
        expect(execRes.structuredResult.appliedFilters?.destinationTimezoneProvenance).toBe('UTC_FALLBACK');
      }

      // 3. Invalid timezone identifier rejected cleanly with INVALID_DESTINATION_TIMEZONE warning
      const resBadTz = await agent.execute(
        createRequest({
          userMessage: 'Explore museums near coordinates',
          relevantTripContext: {
            destination: { destinationId: 'dst_berlin_de', name: 'Berlin', coordinates: [13.405, 52.52] },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'EUR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          },
          metadata: { destinationTimezone: 'Mars/Olympus' }
        })
      );
      expect(resBadTz.warnings.some((w) => w.code === 'INVALID_DESTINATION_TIMEZONE')).toBe(true);
      expect(resBadTz.warnings.some((w) => w.code === 'TIMEZONE_FALLBACK_UTC')).toBe(true);

      // 4. Explicit trusted destinationTimezone overrides fallback cleanly without emitting TIMEZONE_FALLBACK_UTC
      const resBerlinTrusted = await agent.execute(
        createRequest({
          userMessage: 'Explore museums near coordinates',
          relevantTripContext: {
            destination: { destinationId: 'dst_berlin_de', name: 'Berlin', coordinates: [13.405, 52.52] },
            party: { adults: 1, children: 0, elderly: 0 },
            constraints: { currency: 'EUR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
          },
          metadata: { destinationTimezone: 'Europe/Berlin', targetDateTime: '2026-11-20T14:00:00Z' }
        })
      );
      expect(resBerlinTrusted.warnings.some((w) => w.code === 'TIMEZONE_FALLBACK_UTC')).toBe(false);
      expect(resBerlinTrusted.structuredResult.appliedFilters?.destinationTimezone).toBe('Europe/Berlin');
      expect(resBerlinTrusted.structuredResult.appliedFilters?.destinationTimezoneProvenance).toBe('EXPLICIT_DESTINATION_METADATA');

      // 5. UTC conversion across midnight changes local calendar date and weekday (Mon UTC -> Tue IST)
      const rollover = extractLocalClockFromIso('2026-11-23T19:30:00Z', 'Asia/Kolkata');
      expect(rollover.dayOfWeek).toBe(2);
      expect(rollover.localDateStr).toBe('2026-11-24');
    });

    it('87. [F-3RD-04] prevents false merges for complex co-located venues, Express outlets, chain branches, and terminal/campus units', () => {
      const now = new Date().toISOString();
      const mk = (overrides: Partial<DiscoveredPlaceCandidate>): DiscoveredPlaceCandidate => ({
        placeId: 'plc_base',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        name: 'Base Venue',
        category: 'FOOD',
        subCategory: 'coffee_shop',
        coordinates: [78.448, 17.415],
        address: 'Hyderabad',
        openingHours: { daysOpen: [0, 1, 2, 3, 4, 5, 6], openTime: '08:00', closeTime: '22:00', hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
        dietaryCompatibility: ['VEGETARIAN'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['CAFE'],
        craftTypes: [],
        tags: [],
        shortDescription: 'Venue.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false,
        ...overrides
      });

      // 1. Same hotel complex distinct identity businesses: Taj Krishna Cafe vs Taj Krishna Bakery, Restaurant vs Lounge
      expect(
        deduplicatePhysicalVenues([
          mk({ placeId: 'p1', name: 'Taj Krishna Cafe', subCategory: 'coffee_shop', address: 'Taj Krishna Hotel, Hyd' }),
          mk({ placeId: 'p2', name: 'Taj Krishna Bakery', subCategory: 'bakery', address: 'Taj Krishna Hotel, Hyd' }),
          mk({ placeId: 'p3', name: 'Taj Krishna Restaurant', subCategory: 'restaurant', address: 'Taj Krishna Hotel, Hyd' }),
          mk({ placeId: 'p4', name: 'Taj Krishna Lounge', subCategory: 'lounge', address: 'Taj Krishna Hotel, Hyd' })
        ]).deduplicated
      ).toHaveLength(4);

      // 2. Third Wave Coffee vs Third Wave Coffee Express
      expect(
        deduplicatePhysicalVenues([
          mk({ placeId: 'e1', name: 'Third Wave Coffee', address: 'Airport Arrival Plaza, Hyd' }),
          mk({ placeId: 'e2', name: 'Third Wave Coffee Express', address: 'Airport Express Kiosk, Hyd' })
        ]).deduplicated
      ).toHaveLength(2);

      // 3. Same chain branches, mall outlets, campus & terminal outlets
      expect(
        deduplicatePhysicalVenues([
          mk({ placeId: 'c1', name: 'Starbucks', locality: 'Banjara Hills', address: 'Road No 1, Banjara Hills' }),
          mk({ placeId: 'c2', name: 'Starbucks', locality: 'Jubilee Hills', address: 'Road No 36, Jubilee Hills' })
        ]).deduplicated
      ).toHaveLength(2);

      expect(
        deduplicatePhysicalVenues([
          mk({ placeId: 'm1', name: 'GVK Mall Cafe', address: 'Unit 1, GVK Mall, Hyd' }),
          mk({ placeId: 'm2', name: 'GVK Mall Cafe', address: 'Unit 2, GVK Mall, Hyd' }),
          mk({ placeId: 't1', name: 'Terminal Transit Coffee', address: 'Terminal 1 Gate A, Hyd' }),
          mk({ placeId: 't2', name: 'Terminal Transit Coffee', address: 'Terminal 1 Gate B, Hyd' })
        ]).deduplicated
      ).toHaveLength(4);
    });

    it('88. [F-3RD-04] enforces deterministic reversed-order winners, blocks lower-trust accessibility promotion, and preserves conflicts unresolved', () => {
      const now = new Date().toISOString();
      const recA: DiscoveredPlaceCandidate = {
        placeId: 'plc_tie_alpha',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        name: 'Deccan Heritage Museum',
        category: 'CULTURE',
        subCategory: 'museum',
        coordinates: [78.47, 17.37],
        address: 'Abids, Hyderabad',
        openingHours: { hoursStatus: 'ESTIMATED_SCHEDULE', isLiveVerified: false },
        dietaryCompatibility: [],
        accessibilityFeatures: [],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['MUSEUM'],
        rating: 4.8,
        shortDescription: 'Museum.',
        sourceType: 'DATABASE_CACHE',
        retrievedAt: now,
        isStale: false
      };
      const recZ: DiscoveredPlaceCandidate = {
        ...recA,
        placeId: 'plc_tie_zeta',
        name: 'The Deccan Heritage Museum',
        rating: 3.1
      };

      // Reversed input order [A, Z] vs [Z, A] produces identical canonical winner & unresolved rating conflict
      const resAZ = deduplicatePhysicalVenues([recA, recZ]);
      const resZA = deduplicatePhysicalVenues([recZ, recA]);
      expect(resAZ.deduplicated[0]?.placeId).toBe('plc_tie_alpha');
      expect(resZA.deduplicated[0]?.placeId).toBe('plc_tie_alpha');
      expect(resAZ.deduplicated[0]?.rating).toBeUndefined();
      expect(resZA.deduplicated[0]?.rating).toBeUndefined();
      expect(resAZ.deduplicated[0]?.attributeConflicts?.some((c) => c.includes('Conflicting ratings'))).toBe(true);

      // Lower-trust COMMUNITY_VERIFIED wheelchair claim MUST NOT promote onto GOVERNMENT_TOURISM
      const govRecord: DiscoveredPlaceCandidate = {
        ...recA,
        placeId: 'plc_gov_no_acc',
        verifiedBy: 'GOVERNMENT_TOURISM',
        sourceType: 'GOVERNMENT_FEED',
        accessibilityFeatures: [],
        rating: undefined
      };
      const communityRecord: DiscoveredPlaceCandidate = {
        ...recA,
        placeId: 'plc_comm_acc_claim',
        name: 'The Deccan Heritage Museum',
        verifiedBy: 'COMMUNITY_VERIFIED',
        sourceType: 'SIMULATED_MOCK',
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        rating: 4.9
      };
      const mergedGovFirst = deduplicatePhysicalVenues([govRecord, communityRecord]);
      const mergedCommFirst = deduplicatePhysicalVenues([communityRecord, govRecord]);
      expect(mergedGovFirst.deduplicated[0]?.placeId).toBe('plc_gov_no_acc');
      expect(mergedCommFirst.deduplicated[0]?.placeId).toBe('plc_gov_no_acc');
      expect(mergedGovFirst.deduplicated[0]?.accessibilityFeatures).not.toContain('WHEELCHAIR_ACCESSIBLE');
      expect(mergedGovFirst.deduplicated[0]?.rating).toBeUndefined();
      expect(
        mergedGovFirst.deduplicated[0]?.supplementalNotes?.some((n) => n.includes('not promoted'))
      ).toBe(true);
    });

    it('89. [F-3RD-05] blocks proximity hallucinations, suffix currencies, invented venues, and sentence-level masking with safe deterministic fallback', async () => {
      const baseRes = await agent.execute(
        createRequest({ userMessage: 'Coffee shops in Hyderabad', metadata: { categories: ['FOOD'], maxResults: 3 } })
      );
      const validResult = baseRes.structuredResult;
      const cat = await providerMock.searchPlaces({ destinationId: 'dst_hyderabad_in' });
      const catMap = new Map(cat.data.map((c) => [c.placeId, c]));
      const fallback = 'SAFE_DETERMINISTIC_SUMMARY';

      // Exact Third Audit probe vectors
      expect(
        verifyPersonalizedSummaryGrounding(
          'Great news — Roastery Coffee House is right next door, just 25 meters away (a 1-minute walk)!',
          validResult,
          [],
          fallback,
          [],
          catMap
        ).grounded
      ).toBe(false);
      expect(
        verifyPersonalizedSummaryGrounding(
          'Roastery Coffee House charges only 250 rupees entry fee!',
          validResult,
          [],
          fallback,
          [],
          catMap
        ).grounded
      ).toBe(false);
      expect(
        verifyPersonalizedSummaryGrounding(
          'Check out Imaginary Sky Lounge in Hyderabad — our top secret gem!',
          validResult,
          [],
          fallback,
          [],
          catMap
        ).grounded
      ).toBe(false);

      // Additional price/currency words, per-person, travel times, proximity & open daily paraphrases
      expect(verifyPersonalizedSummaryGrounding('Expect 20 dollars per person for brunch.', validResult, [], fallback, [], catMap).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Complimentary admission for all visitors today.', validResult, [], fallback, [], catMap).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('It is only 5 minutes away from downtown.', validResult, [], fallback, [], catMap).grounded).toBe(false);
      expect(verifyPersonalizedSummaryGrounding('Roastery Coffee House is open 24/7 until midnight.', validResult, [], fallback, [], catMap).grounded).toBe(false);

      // Sentence-level isolation: hedged Sentence 1 must NOT excuse ungrounded Sentence 2
      const twoSentenceHallucination = verifyPersonalizedSummaryGrounding(
        'Family suitability is not verified for this search. Roastery Coffee House is ideal for kids and families!',
        {
          ...validResult,
          curatedPlaces: validResult.curatedPlaces.map((p) => ({ ...p, familyFriendly: false }))
        },
        [],
        fallback,
        [],
        catMap
      );
      expect(twoSentenceHallucination.grounded).toBe(false);
      expect(twoSentenceHallucination.text).toBe(fallback);

      // Empty safe fallback omits ungrounded summary cleanly rather than returning fabricated prose
      const omittedSummary = verifyPersonalizedSummaryGrounding(
        'Check out Imaginary Sky Lounge for 250 rupees!',
        validResult,
        [],
        '',
        [],
        catMap
      );
      expect(omittedSummary.grounded).toBe(false);
      expect(omittedSummary.text).toBe('');

      // Overlapping excluded name: curated "Third Wave Coffee" must NOT allow excluded "Third Wave Coffee Express"
      expect(
        verifyPersonalizedSummaryGrounding(
          'Visit Third Wave Coffee Express for quick espresso.',
          {
            ...validResult,
            curatedPlaces: [{ ...validResult.curatedPlaces[0]!, name: 'Third Wave Coffee' }]
          },
          ['plc_excluded_express'],
          fallback,
          ['Third Wave Coffee Express'],
          catMap
        ).grounded
      ).toBe(false);
    });
  });
});
