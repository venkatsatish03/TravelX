/**
 * Personalization Context Builder Service.
 * Produces a standardized PersonalizationContext for consumption by all 12 agents.
 * Strictly respects user privacy and opt-out preferences.
 */

import { getLogger } from '../../../core/logger.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { travelerProfileRepository } from '../repositories/traveler-profile.repository.js';
import {
  PersonalizationContext,
  PreferenceOrigin,
  StoredPreferenceRecord,
} from '../types.js';

const logger = getLogger('PersonalizationContextService');

export class PersonalizationContextService {
  /**
   * Generates a neutral default context when personalization is disabled or unconfigured.
   */
  public createDefaultContext(userId: string): PersonalizationContext {
    return {
      userId,
      personalizationEnabled: false,
      contextVersion: '2.0',
      dataCompleteness: 0,
      missingContextIndicators: ['budget', 'accommodation', 'transportation', 'travel_style', 'dietary_accessibility'],
      currentTripOverrides: {},
      explicitlyDeclaredLogisticalConstraints: {
        dietaryRestrictions: [],
        allergies: [],
        accessibilityNeeds: [],
      },
      relevantFeedbackSummary: {
        positiveCount: 0,
        negativeCount: 0,
        recentCategories: [],
      },
      relevantDeclaredPreferences: {},
      relevantLearnedPreferences: [],
      profileSummary: {
        preferredLanguage: 'en',
        defaultCurrency: 'USD',
        preferredUnits: 'metric',
      },
      budget: {
        currency: 'USD',
        flexibility: 'moderate',
        prioritySpending: [],
      },
      accommodation: {
        preferredTypes: ['hotel'],
        requiredAmenities: [],
      },
      transportation: {
        preferredModes: ['flights', 'public_transit'],
        preferredAirlines: [],
        directOnly: false,
      },
      travelStyle: ['balanced'],
      activityInterests: ['sightseeing', 'local_culture'],
      tripPace: 'balanced',
      dietaryAndAccessibility: {
        dietaryRestrictions: [],
        allergies: [],
        accessibilityNeeds: [],
        isSensitive: false,
      },
      otherPreferences: {},
      declaredPreferencesCount: 0,
      inferredPreferencesCount: 0,
      confidenceLevel: 'none',
      provenanceSummary: {},
      generatedAt: new Date().toISOString(),
    };
  }

  public async buildContext(
    userId: string,
    _travelContext?: Record<string, unknown>,
  ): Promise<PersonalizationContext> {
    const profile = await travelerProfileRepository.findByUserId(userId);

    // Rule: When personalization is disabled or profile is missing, return safe default without inference
    if (!profile || !profile.personalizationEnabled) {
      logger.info({ userId }, 'Personalization disabled or profile absent; generating default context');
      return this.createDefaultContext(userId);
    }

    const rawPreferences = await preferenceRepository.findByUser(userId);

    // Filter out decayed signals (confidence < 0.20)
    const activePreferences: StoredPreferenceRecord[] = [];
    for (const pref of rawPreferences) {
      // User-declared never decays
      if (pref.origin === PreferenceOrigin.USER_DECLARED) {
        activePreferences.push(pref);
        continue;
      }

      if (pref.decayPolicy) {
        const ageDays =
          (Date.now() - new Date(pref.lastObservedAt || pref.updatedAt).getTime()) /
          (1000 * 60 * 60 * 24);
        const factor = Math.pow(0.5, ageDays / pref.decayPolicy.halfLifeDays);
        const decayed = pref.confidenceScore * factor;
        if (decayed >= pref.decayPolicy.minimumConfidence) {
          activePreferences.push({ ...pref, confidenceScore: Number(decayed.toFixed(3)) });
        }
      } else {
        activePreferences.push(pref);
      }
    }

    // Resolve provenance conflicts
    const resolvedPrefs = this.resolveConflicts(activePreferences);

    const declMap: Record<string, unknown> = {};
    const learnedList: Array<{ key: string; value: unknown; confidence: number; origin: PreferenceOrigin }> = [];

    for (const p of resolvedPrefs) {
      if (p.origin === PreferenceOrigin.USER_DECLARED) {
        declMap[p.preferenceKey] = p.preferenceValue;
      } else {
        learnedList.push({
          key: p.preferenceKey,
          value: p.preferenceValue,
          confidence: p.confidenceScore,
          origin: p.origin,
        });
      }
    }

    const tripOverrides: Record<string, unknown> = {};
    if (_travelContext) {
      if (_travelContext.budget) tripOverrides.budget = _travelContext.budget;
      if (_travelContext.pace) tripOverrides.pace = _travelContext.pace;
      if (_travelContext.travelStyle) tripOverrides.travelStyle = _travelContext.travelStyle;
      if (_travelContext.tripContext && typeof _travelContext.tripContext === 'object') {
        Object.assign(tripOverrides, _travelContext.tripContext);
      }
    }

    const context: PersonalizationContext = {
      userId,
      personalizationEnabled: true,
      contextVersion: '2.0',
      currentTripOverrides: tripOverrides,
      relevantDeclaredPreferences: declMap,
      relevantLearnedPreferences: learnedList,
      profileSummary: {
        displayName: profile.displayName,
        preferredLanguage: profile.preferredLanguage || 'en',
        defaultCurrency: profile.defaultCurrency || 'USD',
        preferredUnits: profile.preferredUnits || 'metric',
        travelExperienceLevel: profile.travelExperienceLevel,
        homeCountry: profile.homeCountry,
      },
      budget: {
        currency: profile.defaultCurrency || 'USD',
        flexibility: 'moderate',
        prioritySpending: [],
      },
      accommodation: {
        preferredTypes: [],
        requiredAmenities: [],
      },
      transportation: {
        preferredModes: [],
        preferredAirlines: [],
        directOnly: false,
      },
      travelStyle: [],
      activityInterests: [],
      tripPace: 'balanced',
      dietaryAndAccessibility: {
        dietaryRestrictions: [],
        allergies: [],
        accessibilityNeeds: [],
        isSensitive: false,
      },
      otherPreferences: {},
      declaredPreferencesCount: 0,
      inferredPreferencesCount: 0,
      confidenceLevel: 'none',
      provenanceSummary: {},
      generatedAt: new Date().toISOString(),
    };

    let totalConfidence = 0;

    for (const pref of resolvedPrefs) {
      if (pref.origin === PreferenceOrigin.USER_DECLARED) {
        context.declaredPreferencesCount++;
      } else {
        context.inferredPreferencesCount++;
      }

      totalConfidence += pref.confidenceScore;
      context.provenanceSummary[pref.preferenceKey] = {
        origin: pref.origin,
        confidence: pref.confidenceScore,
      };

      this.populateCategoryField(context, pref);
    }

    // Explicit logistical constraints (dietary & accessibility)
    context.explicitlyDeclaredLogisticalConstraints = {
      dietaryRestrictions: context.dietaryAndAccessibility.dietaryRestrictions,
      allergies: context.dietaryAndAccessibility.allergies,
      accessibilityNeeds: context.dietaryAndAccessibility.accessibilityNeeds,
    };

    // Calculate missing context indicators
    const missing: string[] = [];
    if (!context.budget.tier && !context.budget.max) missing.push('budget');
    if (context.accommodation.preferredTypes.length === 0) missing.push('accommodation');
    if (context.transportation.preferredModes.length === 0) missing.push('transportation');
    if (context.travelStyle.length === 0) missing.push('travel_style');
    if (context.activityInterests.length === 0) missing.push('activity_interests');
    context.missingContextIndicators = missing;

    // Completeness percentage (5 domains)
    const filledDomains = 5 - missing.length;
    context.dataCompleteness = Math.round((filledDomains / 5) * 100);

    // Default fallbacks if categories remain empty
    if (context.accommodation.preferredTypes.length === 0) {
      context.accommodation.preferredTypes = ['hotel'];
    }
    if (context.transportation.preferredModes.length === 0) {
      context.transportation.preferredModes = ['flights', 'public_transit'];
    }
    if (context.travelStyle.length === 0) {
      context.travelStyle = ['cultural_exploration'];
    }

    const totalCount = context.declaredPreferencesCount + context.inferredPreferencesCount;
    if (totalCount > 0) {
      const avg = totalConfidence / totalCount;
      if (context.declaredPreferencesCount >= 3 || avg >= 0.8) {
        context.confidenceLevel = 'high';
      } else if (totalCount >= 2 || avg >= 0.5) {
        context.confidenceLevel = 'moderate';
      } else {
        context.confidenceLevel = 'low';
      }
    }

    return context;
  }

  /**
   * Resolves conflicts by origin priority (USER_DECLARED > USER_FEEDBACK > OBSERVED_BEHAVIOR > SYSTEM_INFERRED)
   * and recency when origins tie.
   */
  private resolveConflicts(preferences: StoredPreferenceRecord[]): StoredPreferenceRecord[] {
    const originRanks: Record<PreferenceOrigin, number> = {
      [PreferenceOrigin.USER_DECLARED]: 4,
      [PreferenceOrigin.USER_FEEDBACK]: 3,
      [PreferenceOrigin.OBSERVED_BEHAVIOR]: 2,
      [PreferenceOrigin.SYSTEM_INFERRED]: 1,
    };

    const map = new Map<string, StoredPreferenceRecord>();

    for (const p of preferences) {
      const key = p.preferenceKey.toLowerCase();
      const existing = map.get(key);

      if (!existing) {
        map.set(key, p);
        continue;
      }

      const existingRank = originRanks[existing.origin] || 0;
      const incomingRank = originRanks[p.origin] || 0;

      if (incomingRank > existingRank) {
        map.set(key, p);
      } else if (incomingRank === existingRank) {
        // Break tie using recency
        if (new Date(p.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
          map.set(key, p);
        }
      }
    }

    return Array.from(map.values());
  }

  private populateCategoryField(
    context: PersonalizationContext,
    pref: StoredPreferenceRecord,
  ): void {
    const cat = pref.category.toLowerCase();
    const key = pref.preferenceKey.toLowerCase();
    const val = pref.preferenceValue;

    switch (cat) {
      case 'budget':
        if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          if (obj.tier) context.budget.tier = String(obj.tier);
          if (typeof obj.min === 'number') context.budget.min = obj.min;
          if (typeof obj.minBudget === 'number') context.budget.min = obj.minBudget;
          if (typeof obj.max === 'number') context.budget.max = obj.max;
          if (typeof obj.maxBudget === 'number') context.budget.max = obj.maxBudget;
          if (typeof obj.currency === 'string') context.budget.currency = obj.currency;
          if (typeof obj.flexibility === 'string' && ['strict', 'moderate', 'flexible'].includes(obj.flexibility)) {
            context.budget.flexibility = obj.flexibility as 'strict' | 'moderate' | 'flexible';
          }
          if (Array.isArray(obj.prioritySpending)) {
            context.budget.prioritySpending = obj.prioritySpending.map(String);
          }
        } else if (key.includes('tier') || key.includes('level')) {
          context.budget.tier = String(val);
        } else if (key.includes('min') && typeof val === 'number') {
          context.budget.min = val;
        } else if (key.includes('max') && typeof val === 'number') {
          context.budget.max = val;
        } else if (key.includes('currency') && typeof val === 'string') {
          context.budget.currency = val;
        } else if (key.includes('flexibility') && ['strict', 'moderate', 'flexible'].includes(String(val))) {
          context.budget.flexibility = val as 'strict' | 'moderate' | 'flexible';
        } else if (key.includes('priority') && Array.isArray(val)) {
          context.budget.prioritySpending = val.map(String);
        } else if (typeof val === 'number') {
          context.budget.max = val;
        } else if (typeof val === 'string') {
          context.budget.tier = val;
        }
        break;

      case 'accommodation':
        if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          if (Array.isArray(obj.preferredTypes)) context.accommodation.preferredTypes.push(...obj.preferredTypes.map(String));
          if (obj.preferredClass) context.accommodation.preferredClass = String(obj.preferredClass);
          if (Array.isArray(obj.amenities)) context.accommodation.requiredAmenities.push(...obj.amenities.map(String));
          if (Array.isArray(obj.requiredAmenities)) context.accommodation.requiredAmenities.push(...obj.requiredAmenities.map(String));
          if (obj.locationPreference) context.accommodation.locationPreference = String(obj.locationPreference);
          if (obj.pricePreference) context.accommodation.pricePreference = String(obj.pricePreference);
        } else if (key.includes('type') || key.includes('types')) {
          const types = Array.isArray(val) ? val.map(String) : [String(val)];
          context.accommodation.preferredTypes.push(...types);
        } else if (key.includes('class') || key.includes('star')) {
          context.accommodation.preferredClass = String(val);
        } else if (key.includes('amenities') || key.includes('amenity')) {
          const amenities = Array.isArray(val) ? val.map(String) : [String(val)];
          context.accommodation.requiredAmenities.push(...amenities);
        } else if (key.includes('location')) {
          context.accommodation.locationPreference = String(val);
        } else if (key.includes('price')) {
          context.accommodation.pricePreference = String(val);
        } else {
          context.accommodation.preferredTypes.push(String(val));
        }
        break;

      case 'transportation':
        if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
          const obj = val as Record<string, unknown>;
          if (Array.isArray(obj.preferredModes)) context.transportation.preferredModes.push(...obj.preferredModes.map(String));
          if (Array.isArray(obj.preferredAirlines)) context.transportation.preferredAirlines.push(...obj.preferredAirlines.map(String));
          if (obj.seatPreference) context.transportation.seatPreference = String(obj.seatPreference);
          if (typeof obj.directOnly === 'boolean') context.transportation.directOnly = obj.directOnly;
        } else if (key.includes('mode') || key.includes('modes')) {
          const modes = Array.isArray(val) ? val.map(String) : [String(val)];
          context.transportation.preferredModes.push(...modes);
        } else if (key.includes('airline') || key.includes('airlines')) {
          const airlines = Array.isArray(val) ? val.map(String) : [String(val)];
          context.transportation.preferredAirlines.push(...airlines);
        } else if (key.includes('seat')) {
          context.transportation.seatPreference = String(val);
        } else if (key.includes('direct')) {
          context.transportation.directOnly = Boolean(val);
        } else {
          context.transportation.preferredModes.push(String(val));
        }
        break;

      case 'travel_style':
        if (Array.isArray(val)) context.travelStyle.push(...val.map(String));
        else context.travelStyle.push(String(val));
        break;

      case 'activity_interests':
        if (Array.isArray(val)) context.activityInterests.push(...val.map(String));
        else context.activityInterests.push(String(val));
        break;

      case 'trip_pace':
        if (['relaxed', 'balanced', 'packed'].includes(String(val))) {
          context.tripPace = val as 'relaxed' | 'balanced' | 'packed';
        }
        break;

      case 'dietary_accessibility':
        context.dietaryAndAccessibility.isSensitive = true;
        if (key.includes('diet') || key.includes('food')) {
          const items = Array.isArray(val) ? val.map(String) : [String(val)];
          context.dietaryAndAccessibility.dietaryRestrictions.push(...items);
        } else if (key.includes('allergy') || key.includes('allergies')) {
          const items = Array.isArray(val) ? val.map(String) : [String(val)];
          context.dietaryAndAccessibility.allergies.push(...items);
        } else if (key.includes('access') || key.includes('wheelchair')) {
          const items = Array.isArray(val) ? val.map(String) : [String(val)];
          context.dietaryAndAccessibility.accessibilityNeeds.push(...items);
        }
        break;

      default:
        context.otherPreferences[pref.preferenceKey] = val;
        break;
    }
  }
}

export const personalizationContextService = new PersonalizationContextService();
