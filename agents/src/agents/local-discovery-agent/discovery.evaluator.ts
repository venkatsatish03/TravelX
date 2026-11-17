import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { DiscoveryAgentResult, LocalPlace } from '../../shared/contracts/domain-payloads.schema.js';
import {
  areLikelyPhysicalDuplicates,
  clamp01,
  computeExpectedRatingSignal,
  computeHaversineMeters,
  computePreliminaryScores,
  DISCOVERY_RANKING_WEIGHTS,
  isDestinationMatch,
  normalizeDietaryToken,
  PRICE_BAND_RANK,
  resolveCandidateOpeningStatus,
  roundScore
} from './discovery.helpers.js';
import { DiscoveredPlaceCandidate, PlacePriceBand } from './providers/place-discovery-provider.interface.js';
import { DiscoveryIntent, DiscoveryPreferencesResolved } from './discovery.state.js';

export interface DiscoveryValidationContext {
  expectedDestinationId?: string;
  expectedDestinationCoordinates?: [number, number];
  expectedIntent?: DiscoveryIntent;
  expectedPreferences?: DiscoveryPreferencesResolved;
  excludedPlaceIds?: string[];
  excludedCategories?: string[];
  excludedSubCategories?: string[];
  excludedTags?: string[];
  maxBudgetBand?: PlacePriceBand;
  strictBudgetFilter?: boolean;
  openNowRequested?: boolean;
  familySuitabilityRequired?: boolean;
  strictFamilySuitability?: boolean;
  knownCatalogIds?: Set<string>;
  catalogByPlaceId?: Map<string, DiscoveredPlaceCandidate>;
}

/**
 * Stateless, request-scoped RSI domain validator for Discovery Agent outputs.
 * Reads immutable context passed at validation time (preventing concurrent request races: F-DISC-01)
 * and verifies catalog-grounded factual integrity (F-DISC-07), hard constraints, duplicates (F-DISC-06),
 * non-fabrication of prices/hours (F-DISC-02, F-DISC-05), and family suitability (F-DISC-11).
 */
export class DiscoveryDomainValidator implements DomainValidator<DiscoveryAgentResult> {
  public readonly validatorName = 'DiscoveryDomainValidator';
  private readonly initialContext: DiscoveryValidationContext;

  constructor(context: DiscoveryValidationContext = {}) {
    this.initialContext = context;
  }

  public async validate(
    candidate: DiscoveryAgentResult,
    request: AgentRequest,
    contextOverride?: DiscoveryValidationContext
  ): Promise<IDeficiency[]> {
    const ctx = contextOverride ?? this.initialContext;
    const deficiencies: IDeficiency[] = [];

    if (!candidate || !Array.isArray(candidate.curatedPlaces)) {
      deficiencies.push({
        category: 'FACTUAL',
        description: 'DiscoveryAgentResult is missing a valid curatedPlaces array.',
        fieldPath: 'curatedPlaces',
        severity: 'BLOCKING'
      });
      return deficiencies;
    }

    // Destination drift check (F-DISC-07)
    if (ctx.expectedDestinationId && !isDestinationMatch(ctx.expectedDestinationId, candidate.destinationId)) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Destination tamper detected: candidate destinationId '${candidate.destinationId}' does not match resolved destination '${ctx.expectedDestinationId}'.`,
        fieldPath: 'destinationId',
        severity: 'BLOCKING'
      });
    }

    // Clarification responses cleanly return empty places
    if (candidate.clarificationRequired) {
      if (!candidate.clarificationQuestion || candidate.clarificationQuestion.trim().length === 0) {
        deficiencies.push({
          category: 'LOGICAL',
          description: 'clarificationRequired is true but clarificationQuestion is empty.',
          fieldPath: 'clarificationQuestion',
          severity: 'BLOCKING'
        });
      }
      if (candidate.curatedPlaces.length > 0) {
        deficiencies.push({
          category: 'LOGICAL',
          description: 'clarificationRequired is true so curatedPlaces should not guess venues.',
          fieldPath: 'curatedPlaces',
          severity: 'BLOCKING'
        });
      }
      return deficiencies;
    }

    const seenPlaceIds = new Set<string>();
    const excludedIds = new Set<string>([
      ...(ctx.excludedPlaceIds ?? []),
      ...(Array.isArray(request.metadata?.excludedPlaceIds)
        ? (request.metadata!.excludedPlaceIds.filter((x) => typeof x === 'string') as string[])
        : [])
    ]);
    const excludedCats = new Set<string>([
      ...(ctx.excludedCategories ?? []),
      ...(Array.isArray(request.metadata?.excludedCategories)
        ? (request.metadata!.excludedCategories.filter((x) => typeof x === 'string') as string[])
        : [])
    ]);
    const excludedSubCats = new Set<string>((ctx.excludedSubCategories ?? []).map((s) => s.toLowerCase()));

    const dietaryFilters = (candidate.appliedDietaryFilters ?? []).map((d) => normalizeDietaryToken(d));
    const accessibilityFilters = (candidate.appliedAccessibilityFilters ?? []).map((a) => a.toUpperCase());

    for (let i = 0; i < candidate.curatedPlaces.length; i++) {
      const place = candidate.curatedPlaces[i]!;
      this.validateSinglePlace(
        place,
        i,
        candidate.searchRadiusMeters,
        seenPlaceIds,
        excludedIds,
        excludedCats,
        excludedSubCats,
        dietaryFilters,
        accessibilityFilters,
        ctx,
        deficiencies
      );

      // Physical near-duplicate detection across curated results (F-DISC-06)
      if (ctx.catalogByPlaceId) {
        const candA = ctx.catalogByPlaceId.get(place.placeId);
        if (candA) {
          for (let j = i + 1; j < candidate.curatedPlaces.length; j++) {
            const other = candidate.curatedPlaces[j]!;
            const candB = ctx.catalogByPlaceId.get(other.placeId);
            if (candB && candA.placeId !== candB.placeId && areLikelyPhysicalDuplicates(candA, candB)) {
              deficiencies.push({
                category: 'LOGICAL',
                description: `Physical duplicate venues '${place.name}' (${place.placeId}) and '${other.name}' (${other.placeId}) both appear in curatedPlaces.`,
                fieldPath: `curatedPlaces[${j}].placeId`,
                severity: 'BLOCKING'
              });
            }
          }
        }
      }
    }

    // Check monotonic descending score ordering
    for (let i = 0; i < candidate.curatedPlaces.length - 1; i++) {
      const curr = candidate.curatedPlaces[i]!;
      const next = candidate.curatedPlaces[i + 1]!;
      const sCurr = curr.relevanceScore ?? curr.scoreBreakdown?.totalScore;
      const sNext = next.relevanceScore ?? next.scoreBreakdown?.totalScore;
      if (typeof sCurr === 'number' && typeof sNext === 'number' && sCurr < sNext - 0.001) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Places are not sorted in descending score order: '${curr.name}' (${sCurr}) precedes '${next.name}' (${sNext}).`,
          fieldPath: `curatedPlaces[${i}].relevanceScore`,
          severity: 'BLOCKING'
        });
        break;
      }
    }

    // Diversity sanity check when multiple places returned in non-focused mode
    const isSingleCat =
      candidate.diversitySummary?.diversityMode === 'SINGLE_CATEGORY_FOCUSED' ||
      (candidate.appliedFilters?.requestedCategories?.length ?? 0) === 1;
    if (!isSingleCat && candidate.curatedPlaces.length >= 4) {
      const dist = candidate.diversitySummary?.categoryDistribution ?? {};
      const distinctCount = Object.keys(dist).length;
      if (distinctCount === 1 && (ctx.knownCatalogIds?.size ?? 0) >= 4) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `All ${candidate.curatedPlaces.length} results belong to a single category despite broad multi-category query.`,
          fieldPath: 'diversitySummary',
          severity: 'WARNING'
        });
      }
    }

    return deficiencies;
  }

  private validateSinglePlace(
    place: LocalPlace,
    idx: number,
    searchRadiusMeters: number,
    seenPlaceIds: Set<string>,
    excludedIds: Set<string>,
    excludedCats: Set<string>,
    excludedSubCats: Set<string>,
    dietaryFilters: string[],
    accessibilityFilters: string[],
    ctx: DiscoveryValidationContext,
    deficiencies: IDeficiency[]
  ): void {
    // 1. Duplicate placeId check
    if (seenPlaceIds.has(place.placeId)) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `Duplicate placeId '${place.placeId}' in curatedPlaces.`,
        fieldPath: `curatedPlaces[${idx}].placeId`,
        severity: 'BLOCKING'
      });
    } else {
      seenPlaceIds.add(place.placeId);
    }

    // 2. Catalog ground-truth verification (F-DISC-07 & F-NEW-6: ALL factual fields anchored to catalog)
    const orig = ctx.catalogByPlaceId?.get(place.placeId);
    if (ctx.catalogByPlaceId) {
      if (!orig) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Hallucinated or ungrounded placeId '${place.placeId}' is absent from the discovered catalog.`,
          fieldPath: `curatedPlaces[${idx}].placeId`,
          severity: 'BLOCKING'
        });
      } else {
        if (
          orig.destinationId.trim().length === 0 ||
          (ctx.expectedDestinationId &&
            ctx.expectedDestinationId !== 'dst_custom_geo' &&
            !isDestinationMatch(ctx.expectedDestinationId, orig.destinationId))
        ) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Cross-destination candidate leak for '${orig.name}': catalog destinationId '${orig.destinationId}' != expected '${ctx.expectedDestinationId}'.`,
            fieldPath: `curatedPlaces[${idx}].placeId`,
            severity: 'BLOCKING'
          });
        }
        if (place.name !== orig.name) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Venue name mutation detected: '${place.name}' != catalog '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].name`,
            severity: 'BLOCKING'
          });
        }
        if (place.category !== orig.category) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Category mutation detected for '${orig.name}': '${place.category}' != catalog '${orig.category}'.`,
            fieldPath: `curatedPlaces[${idx}].category`,
            severity: 'BLOCKING'
          });
        }
        if (orig.subCategory && (!place.subCategory || place.subCategory.trim().toLowerCase() !== orig.subCategory.toLowerCase())) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Subcategory stripping or mutation detected for '${orig.name}': '${String(place.subCategory)}' != catalog '${orig.subCategory}'.`,
            fieldPath: `curatedPlaces[${idx}].subCategory`,
            severity: 'BLOCKING'
          });
        }
        if (
          !Array.isArray(place.coordinates) ||
          place.coordinates.length !== 2 ||
          !Number.isFinite(place.coordinates[0]) ||
          !Number.isFinite(place.coordinates[1]) ||
          Math.abs(place.coordinates[0] - orig.coordinates[0]) > 1e-6 ||
          Math.abs(place.coordinates[1] - orig.coordinates[1]) > 1e-6
        ) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Coordinate mutation detected for '${orig.name}': [${place.coordinates?.join(',')}] != catalog [${orig.coordinates.join(',')}].`,
            fieldPath: `curatedPlaces[${idx}].coordinates`,
            severity: 'BLOCKING'
          });
        }
        if (place.address !== orig.address) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Address mutation detected for '${orig.name}': '${place.address}' != catalog '${orig.address}'.`,
            fieldPath: `curatedPlaces[${idx}].address`,
            severity: 'BLOCKING'
          });
        }
        if (typeof place.distanceMeters !== 'number' || !Number.isFinite(place.distanceMeters) || place.distanceMeters < 0) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Invalid non-finite distanceMeters (${String(place.distanceMeters)}) for '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].distanceMeters`,
            severity: 'BLOCKING'
          });
        } else if (ctx.expectedDestinationCoordinates) {
          const canonicalDistance = computeHaversineMeters(ctx.expectedDestinationCoordinates, orig.coordinates);
          if (Math.abs(place.distanceMeters - canonicalDistance) > 5) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Distance mutation detected for '${orig.name}': ${place.distanceMeters}m != canonical ${canonicalDistance}m.`,
              fieldPath: `curatedPlaces[${idx}].distanceMeters`,
              severity: 'BLOCKING'
            });
          }
        }
        if (orig.sourceType && (!place.sourceType || place.sourceType !== orig.sourceType)) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Provenance stripping or mutation detected for '${orig.name}': '${String(place.sourceType)}' != catalog '${orig.sourceType}'.`,
            fieldPath: `curatedPlaces[${idx}].sourceType`,
            severity: 'BLOCKING'
          });
        }
        if (place.verifiedBy !== orig.verifiedBy) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Verification tier mutation for '${orig.name}': '${place.verifiedBy}' != catalog '${orig.verifiedBy}'.`,
            fieldPath: `curatedPlaces[${idx}].verifiedBy`,
            severity: 'BLOCKING'
          });
        }
        if (typeof place.isStale !== 'boolean' || place.isStale !== orig.isStale) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Staleness stripping or mutation detected for '${orig.name}': isStale=${String(place.isStale)} != catalog ${String(orig.isStale)}.`,
            fieldPath: `curatedPlaces[${idx}].isStale`,
            severity: 'BLOCKING'
          });
        }
        if (orig.retrievedAt && (!place.retrievedAt || place.retrievedAt !== orig.retrievedAt)) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Timestamp stripping or mutation detected for '${orig.name}': '${String(place.retrievedAt)}' != catalog '${orig.retrievedAt}'.`,
            fieldPath: `curatedPlaces[${idx}].retrievedAt`,
            severity: 'BLOCKING'
          });
        }
        if (
          (orig.familyFriendly !== undefined && place.familyFriendly === undefined) ||
          (place.familyFriendly ?? null) !== (orig.familyFriendly ?? null)
        ) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Family suitability stripping/mutation detected for '${orig.name}': ${String(place.familyFriendly)} != catalog ${String(orig.familyFriendly ?? null)}.`,
            fieldPath: `curatedPlaces[${idx}].familyFriendly`,
            severity: 'BLOCKING'
          });
        }
        const origAccSet = new Set(orig.accessibilityFeatures.map((a) => a.toUpperCase()));
        const placeAccSet = new Set(place.accessibilityFeatures.map((a) => a.toUpperCase()));
        if (
          origAccSet.size !== placeAccSet.size ||
          Array.from(placeAccSet).some((a) => !origAccSet.has(a))
        ) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Accessibility features mutation detected for '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].accessibilityFeatures`,
            severity: 'BLOCKING'
          });
        }
        const origDietSet = new Set(orig.dietaryCompatibility.map((d) => normalizeDietaryToken(d)));
        const placeDietSet = new Set(place.dietaryCompatibility.map((d) => normalizeDietaryToken(d)));
        if (
          origDietSet.size !== placeDietSet.size ||
          Array.from(placeDietSet).some((d) => !origDietSet.has(d))
        ) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Dietary compatibility mutation detected for '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].dietaryCompatibility`,
            severity: 'BLOCKING'
          });
        }
        if (!Array.isArray(place.tags)) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Tags field stripped/omitted for '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].tags`,
            severity: 'BLOCKING'
          });
        } else {
          const origTagSet = new Set(orig.tags.map((t) => t.toUpperCase()));
          const placeTagSet = new Set(place.tags.map((t) => t.toUpperCase()));
          if (
            origTagSet.size !== placeTagSet.size ||
            Array.from(placeTagSet).some((t) => !origTagSet.has(t))
          ) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Tags mutation detected for '${orig.name}'.`,
              fieldPath: `curatedPlaces[${idx}].tags`,
              severity: 'BLOCKING'
            });
          }
        }
        if (orig.priceStatus && (!place.priceStatus || place.priceStatus !== orig.priceStatus)) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Price status stripping or mutation detected for '${orig.name}': '${String(place.priceStatus)}' != catalog '${orig.priceStatus}'.`,
            fieldPath: `curatedPlaces[${idx}].priceStatus`,
            severity: 'BLOCKING'
          });
        }
        const expectedOrigBand =
          orig.priceStatus === 'UNKNOWN' || orig.priceStatus === 'UNAVAILABLE' ? null : (orig.priceBand ?? null);
        if (place.priceBand !== expectedOrigBand) {
          deficiencies.push({
            category: 'FACTUAL',
            description: `Price band mutation detected for '${orig.name}': '${String(place.priceBand)}' != catalog '${String(expectedOrigBand)}'.`,
            fieldPath: `curatedPlaces[${idx}].priceBand`,
            severity: 'BLOCKING'
          });
        }
        if (ctx.expectedIntent) {
          const expectedOpen = resolveCandidateOpeningStatus(orig, ctx.expectedIntent);
          if (!place.openingHoursToday.hoursStatus || place.openingHoursToday.hoursStatus !== expectedOpen.hoursStatus) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Opening hoursStatus stripping/mutation detected for '${orig.name}': '${String(place.openingHoursToday.hoursStatus)}' != catalog '${expectedOpen.hoursStatus}'.`,
              fieldPath: `curatedPlaces[${idx}].openingHoursToday.hoursStatus`,
              severity: 'BLOCKING'
            });
          }
          if (place.openingHoursToday.isOpen !== expectedOpen.isOpen) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Opening isOpen mutation detected for '${orig.name}': ${String(place.openingHoursToday.isOpen)} != expected ${String(expectedOpen.isOpen)}.`,
              fieldPath: `curatedPlaces[${idx}].openingHoursToday.isOpen`,
              severity: 'BLOCKING'
            });
          }
          if (
            (place.openingHoursToday.openTime ?? undefined) !== expectedOpen.openTime ||
            (place.openingHoursToday.closeTime ?? undefined) !== expectedOpen.closeTime
          ) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Opening hours clock stripping/mutation detected for '${orig.name}'.`,
              fieldPath: `curatedPlaces[${idx}].openingHoursToday`,
              severity: 'BLOCKING'
            });
          }
        } else {
          const origHoursStatus = orig.openingHours?.hoursStatus ?? 'UNKNOWN';
          const effectiveOrigHoursStatus = orig.isStale ? 'STALE' : origHoursStatus;
          if (!place.openingHoursToday.hoursStatus) {
            deficiencies.push({
              category: 'FACTUAL',
              description: `Opening hoursStatus stripped for '${orig.name}'.`,
              fieldPath: `curatedPlaces[${idx}].openingHoursToday.hoursStatus`,
              severity: 'BLOCKING'
            });
          } else if (place.openingHoursToday.hoursStatus !== effectiveOrigHoursStatus) {
            if (effectiveOrigHoursStatus !== 'ESTIMATED_SCHEDULE' || place.openingHoursToday.hoursStatus === 'CONFIRMED_OPEN') {
              deficiencies.push({
                category: 'FACTUAL',
                description: `Hours mutation detected for '${orig.name}': hoursStatus mutated from '${effectiveOrigHoursStatus}' to '${place.openingHoursToday.hoursStatus}'.`,
                fieldPath: `curatedPlaces[${idx}].openingHoursToday.hoursStatus`,
                severity: 'BLOCKING'
              });
            }
          }
        }

        // Complete Score & ScoreBreakdown consistency verification (F-3RD-01: catches optional deletion, desync & forged scores)
        const expectedRatingSig = computeExpectedRatingSignal(orig);
        if (!place.scoreBreakdown || typeof place.scoreBreakdown !== 'object') {
          deficiencies.push({
            category: 'FACTUAL',
            description: `ScoreBreakdown stripped or missing for catalog-backed venue '${orig.name}'.`,
            fieldPath: `curatedPlaces[${idx}].scoreBreakdown`,
            severity: 'BLOCKING'
          });
        } else {
          const sb = place.scoreBreakdown;
          const components: Array<[keyof typeof sb, number]> = [
            ['interestFit', sb.interestFit],
            ['preferenceFit', sb.preferenceFit],
            ['contextualFit', sb.contextualFit],
            ['proximityFit', sb.proximityFit],
            ['ratingSignal', sb.ratingSignal],
            ['diversityBonus', sb.diversityBonus],
            ['totalScore', sb.totalScore]
          ];
          const allFiniteInBounds = components.every(
            ([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
          );
          if (!allFiniteInBounds) {
            deficiencies.push({
              category: 'LOGICAL',
              description: `ScoreBreakdown contains non-finite or out-of-range [0, 1] values for '${orig.name}'.`,
              fieldPath: `curatedPlaces[${idx}].scoreBreakdown`,
              severity: 'BLOCKING'
            });
          } else {
            if (Math.abs(sb.ratingSignal - expectedRatingSig) > 0.002) {
              deficiencies.push({
                category: 'FACTUAL',
                description: `Rating signal mutation detected for '${orig.name}': ${sb.ratingSignal} != expected ${expectedRatingSig}.`,
                fieldPath: `curatedPlaces[${idx}].scoreBreakdown.ratingSignal`,
                severity: 'BLOCKING'
              });
            }
            if (ctx.expectedIntent && ctx.expectedPreferences) {
              const canonPrelim = computePreliminaryScores([orig], ctx.expectedIntent, ctx.expectedPreferences)[0];
              if (canonPrelim) {
                const factorChecks: Array<[string, number, number]> = [
                  ['interestFit', sb.interestFit, roundScore(canonPrelim.interestFit)],
                  ['preferenceFit', sb.preferenceFit, roundScore(canonPrelim.preferenceFit)],
                  ['contextualFit', sb.contextualFit, roundScore(canonPrelim.contextualFit)],
                  ['proximityFit', sb.proximityFit, roundScore(canonPrelim.proximityFit)]
                ];
                for (const [fName, actualVal, expectedVal] of factorChecks) {
                  if (Math.abs(actualVal - expectedVal) > 0.002) {
                    deficiencies.push({
                      category: 'FACTUAL',
                      description: `Score factor '${fName}' mutation detected for '${orig.name}': ${actualVal} != canonical ${expectedVal}.`,
                      fieldPath: `curatedPlaces[${idx}].scoreBreakdown.${fName}`,
                      severity: 'BLOCKING'
                    });
                  }
                }
              }
            } else if (ctx.expectedDestinationCoordinates) {
              const canonDist = computeHaversineMeters(ctx.expectedDestinationCoordinates, orig.coordinates);
              const radNorm = Math.max(1000, ctx.expectedIntent?.searchRadiusMeters ?? searchRadiusMeters);
              const expectedProx = roundScore(clamp01(1 - (Math.min(canonDist, radNorm) / radNorm) * 0.75));
              if (Math.abs(sb.proximityFit - expectedProx) > 0.002) {
                deficiencies.push({
                  category: 'FACTUAL',
                  description: `Proximity score mutation detected for '${orig.name}': ${sb.proximityFit} != canonical ${expectedProx}.`,
                  fieldPath: `curatedPlaces[${idx}].scoreBreakdown.proximityFit`,
                  severity: 'BLOCKING'
                });
              }
            }

            const weightedExpectedTotal = roundScore(
              DISCOVERY_RANKING_WEIGHTS.interestFit * sb.interestFit +
                DISCOVERY_RANKING_WEIGHTS.preferenceFit * sb.preferenceFit +
                DISCOVERY_RANKING_WEIGHTS.contextualFit * sb.contextualFit +
                DISCOVERY_RANKING_WEIGHTS.proximityFit * sb.proximityFit +
                DISCOVERY_RANKING_WEIGHTS.ratingSignal * sb.ratingSignal +
                DISCOVERY_RANKING_WEIGHTS.diversityBonus * sb.diversityBonus
            );
            if (Math.abs(sb.totalScore - weightedExpectedTotal) > 0.002) {
              deficiencies.push({
                category: 'LOGICAL',
                description: `scoreBreakdown.totalScore (${sb.totalScore}) does not match weighted component sum (${weightedExpectedTotal}) for '${orig.name}'.`,
                fieldPath: `curatedPlaces[${idx}].scoreBreakdown.totalScore`,
                severity: 'BLOCKING'
              });
            }
            if (typeof place.relevanceScore === 'number' && Number.isFinite(place.relevanceScore) && Math.abs(place.relevanceScore - sb.totalScore) > 0.002) {
              deficiencies.push({
                category: 'FACTUAL',
                description: `relevanceScore (${place.relevanceScore}) desynchronized from scoreBreakdown.totalScore (${sb.totalScore}) for '${orig.name}'.`,
                fieldPath: `curatedPlaces[${idx}].relevanceScore`,
                severity: 'BLOCKING'
              });
            }
          }
        }
      }
    }

    // 3. Hard excluded IDs / categories / subcategories / tags
    if (excludedIds.has(place.placeId)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Explicitly excluded venue '${place.name}' (${place.placeId}) leaked into recommendations.`,
        fieldPath: `curatedPlaces[${idx}].placeId`,
        severity: 'BLOCKING'
      });
    }
    if (excludedCats.has(place.category)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Excluded category '${place.category}' venue '${place.name}' leaked into recommendations.`,
        fieldPath: `curatedPlaces[${idx}].category`,
        severity: 'BLOCKING'
      });
    }
    if (place.subCategory && excludedSubCats.has(place.subCategory.toLowerCase())) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Excluded subcategory '${place.subCategory}' venue '${place.name}' leaked into recommendations.`,
        fieldPath: `curatedPlaces[${idx}].subCategory`,
        severity: 'BLOCKING'
      });
    }
    if (ctx.excludedTags && ctx.excludedTags.length > 0 && orig?.tags.some((t) => ctx.excludedTags!.includes(t.toUpperCase()))) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Excluded subtype venue '${place.name}' leaked into recommendations.`,
        fieldPath: `curatedPlaces[${idx}].tags`,
        severity: 'BLOCKING'
      });
    }

    // 4. Search radius violation
    if (place.distanceMeters > searchRadiusMeters) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Venue '${place.name}' distance (${place.distanceMeters}m) exceeds searchRadiusMeters (${searchRadiusMeters}m).`,
        fieldPath: `curatedPlaces[${idx}].distanceMeters`,
        severity: 'BLOCKING'
      });
    }

    // 5. Accessibility compliance (verified against canonical orig when available)
    if (accessibilityFilters.length > 0) {
      const effectiveFeatures = orig ? orig.accessibilityFeatures : place.accessibilityFeatures;
      const supported = effectiveFeatures.map((a) => a.toUpperCase());
      const missing = accessibilityFilters.filter((req) => !supported.includes(req));
      if (missing.length > 0 || supported.length === 0) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Accessibility violation: '${place.name}' lacks required features [${missing.join(', ') || accessibilityFilters.join(', ')}].`,
          fieldPath: `curatedPlaces[${idx}].accessibilityFeatures`,
          severity: 'BLOCKING'
        });
      }
    }

    // 6. Dietary compliance for FOOD venues (verified against canonical orig when available)
    if (dietaryFilters.length > 0 && (orig?.category ?? place.category) === 'FOOD') {
      const effectiveDiet = orig ? orig.dietaryCompatibility : place.dietaryCompatibility;
      const supported = effectiveDiet.map((d) => normalizeDietaryToken(d));
      const missing = dietaryFilters.filter((req) => !supported.includes(req));
      if (missing.length > 0) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Dietary violation: FOOD venue '${place.name}' does not support [${missing.join(', ')}].`,
          fieldPath: `curatedPlaces[${idx}].dietaryCompatibility`,
          severity: 'BLOCKING'
        });
      }
    }

    // 7. Strict budget & missing price validation (F-DISC-02)
    if (ctx.strictBudgetFilter && ctx.maxBudgetBand) {
      const effPriceStatus = orig ? orig.priceStatus : place.priceStatus;
      const effPriceBand = orig
        ? orig.priceStatus === 'UNKNOWN' || orig.priceStatus === 'UNAVAILABLE'
          ? null
          : (orig.priceBand ?? null)
        : place.priceBand;
      if (effPriceStatus === 'UNKNOWN' || effPriceStatus === 'UNAVAILABLE' || effPriceBand === null) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Budget violation: '${place.name}' has '${effPriceStatus ?? 'UNKNOWN'}' price and cannot satisfy strict '${ctx.maxBudgetBand}' filter.`,
          fieldPath: `curatedPlaces[${idx}].priceStatus`,
          severity: 'BLOCKING'
        });
      } else if (PRICE_BAND_RANK[effPriceBand] > PRICE_BAND_RANK[ctx.maxBudgetBand]) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Budget violation: '${place.name}' priceBand '${effPriceBand}' exceeds budget '${ctx.maxBudgetBand}'.`,
          fieldPath: `curatedPlaces[${idx}].priceBand`,
          severity: 'BLOCKING'
        });
      }
    }

    // 8. Strict openNow & hours integrity validation (F-DISC-05)
    const hs = place.openingHoursToday.hoursStatus;
    if ((hs === 'UNKNOWN' || hs === 'UNAVAILABLE' || hs === 'STALE') && place.openingHoursToday.isOpen !== null) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Non-fabrication violation: '${place.name}' has hoursStatus '${hs}' so isOpen must be null rather than ${String(place.openingHoursToday.isOpen)}.`,
        fieldPath: `curatedPlaces[${idx}].openingHoursToday.isOpen`,
        severity: 'BLOCKING'
      });
    }
    if (ctx.openNowRequested && (hs === 'UNKNOWN' || hs === 'UNAVAILABLE' || hs === 'STALE' || hs === 'CONFIRMED_CLOSED' || place.openingHoursToday.isOpen !== true)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Open-now violation: '${place.name}' has hoursStatus '${String(hs)}' (isOpen=${String(place.openingHoursToday.isOpen)}) and cannot satisfy openNow=true.`,
        fieldPath: `curatedPlaces[${idx}].openingHoursToday`,
        severity: 'BLOCKING'
      });
    }

    // 9. Family suitability compliance (F-DISC-11)
    if (ctx.familySuitabilityRequired || ctx.strictFamilySuitability) {
      const effFam = orig ? (orig.familyFriendly ?? null) : place.familyFriendly;
      if (effFam === false) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Family suitability violation: '${place.name}' is marked unsuitable (familyFriendly=false).`,
          fieldPath: `curatedPlaces[${idx}].familyFriendly`,
          severity: 'BLOCKING'
        });
      }
      if (ctx.strictFamilySuitability && effFam !== true) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Family suitability violation: '${place.name}' lacks confirmed familyFriendly=true for strict family-friendly request.`,
          fieldPath: `curatedPlaces[${idx}].familyFriendly`,
          severity: 'BLOCKING'
        });
      }
    }

    // 10. Bounded & required score validation
    if (ctx.catalogByPlaceId && (place.relevanceScore === undefined || place.relevanceScore === null)) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Venue '${place.name}' is missing required catalog-backed relevanceScore.`,
        fieldPath: `curatedPlaces[${idx}].relevanceScore`,
        severity: 'BLOCKING'
      });
    } else if (
      place.relevanceScore !== undefined &&
      (typeof place.relevanceScore !== 'number' || !Number.isFinite(place.relevanceScore) || place.relevanceScore < 0 || place.relevanceScore > 1)
    ) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `Venue '${place.name}' relevanceScore (${String(place.relevanceScore)}) is invalid or outside valid [0, 1] bounds.`,
        fieldPath: `curatedPlaces[${idx}].relevanceScore`,
        severity: 'BLOCKING'
      });
    }
    if (
      !ctx.catalogByPlaceId &&
      place.scoreBreakdown !== undefined
    ) {
      const sb = place.scoreBreakdown;
      const comps = [sb.interestFit, sb.preferenceFit, sb.contextualFit, sb.proximityFit, sb.ratingSignal, sb.diversityBonus, sb.totalScore];
      if (!comps.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Venue '${place.name}' scoreBreakdown contains non-finite or out-of-range values.`,
          fieldPath: `curatedPlaces[${idx}].scoreBreakdown`,
          severity: 'BLOCKING'
        });
      } else if (typeof place.relevanceScore === 'number' && Number.isFinite(place.relevanceScore) && Math.abs(place.relevanceScore - sb.totalScore) > 0.002) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Venue '${place.name}' relevanceScore (${place.relevanceScore}) does not match scoreBreakdown.totalScore (${sb.totalScore}).`,
          fieldPath: `curatedPlaces[${idx}].relevanceScore`,
          severity: 'BLOCKING'
        });
      }
    }

    // 11. Non-fabrication prose checks
    if (!place.evidenceRationale || place.evidenceRationale.trim().length < 5) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Venue '${place.name}' lacks grounded evidenceRationale.`,
        fieldPath: `curatedPlaces[${idx}].evidenceRationale`,
        severity: 'WARNING'
      });
    }

    if (
      (hs === 'UNKNOWN' || hs === 'UNAVAILABLE' || hs === 'ESTIMATED_SCHEDULE' || hs === 'STALE') &&
      /verified live open|confirmed open right now/i.test(place.evidenceRationale)
    ) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Non-fabrication violation: '${place.name}' has non-live hours status '${hs}' yet rationale claims verified live open status.`,
        fieldPath: `curatedPlaces[${idx}].evidenceRationale`,
        severity: 'BLOCKING'
      });
    }

    if ((place.priceStatus === 'UNKNOWN' || place.priceStatus === 'UNAVAILABLE') && /free entry|confirmed free/i.test(place.evidenceRationale)) {
      deficiencies.push({
        category: 'FACTUAL',
        description: `Non-fabrication violation: '${place.name}' has '${place.priceStatus}' priceStatus yet claims free entry.`,
        fieldPath: `curatedPlaces[${idx}].priceStatus`,
        severity: 'BLOCKING'
      });
    }
  }
}
