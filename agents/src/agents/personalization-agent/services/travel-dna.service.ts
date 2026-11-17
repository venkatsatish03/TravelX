/**
 * Travel DNA Service.
 * Synthesizes a transparent, consolidated Traveler DNA profile view,
 * distinguishing declared preferences from inferred preferences.
 */

import { preferenceRepository } from '../repositories/preference.repository.js';
import { travelerProfileRepository } from '../repositories/traveler-profile.repository.js';
import { PreferenceOrigin, StoredPreferenceRecord } from '../types.js';

export interface TravelDNATrait<T = unknown> {
  value: T;
  origin: PreferenceOrigin;
  confidence: number;
  isInferred: boolean;
  explanation?: string;
  sourceKey?: string;
}

export interface TravelDNAView {
  userId: string;
  displayName?: string;
  personalizationEnabled: boolean;
  dnaVersion: string;
  traits: {
    travelStyle: TravelDNATrait<string[]>;
    budget: TravelDNATrait<{
      tier?: string;
      max?: number;
      currency: string;
      flexibility: string;
    }>;
    accommodation: TravelDNATrait<{
      preferredTypes: string[];
      requiredAmenities: string[];
      preferredClass?: string;
    }>;
    transportation: TravelDNATrait<{
      preferredModes: string[];
      directOnly: boolean;
      preferredAirlines: string[];
    }>;
    activityInterests: TravelDNATrait<string[]>;
    tripPace: TravelDNATrait<'relaxed' | 'balanced' | 'packed'>;
    destinationEnvironment: TravelDNATrait<{
      preferredClimate?: string;
      preferredEnvironment?: string;
    }>;
    declaredLogisticalConstraints: {
      dietaryRestrictions: string[];
      allergies: string[];
      accessibilityNeeds: string[];
    };
  };
  breakdown: {
    declaredPreferencesCount: number;
    inferredPreferencesCount: number;
    declaredKeys: string[];
    inferredKeys: string[];
  };
  completenessScore: number;
  overallConfidence: number;
  generatedAt: string;
}

export class TravelDNAService {
  public async getTravelDNA(userId: string): Promise<TravelDNAView> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    const preferences = await preferenceRepository.findByUser(userId);

    const declaredPrefs: StoredPreferenceRecord[] = [];
    const inferredPrefs: StoredPreferenceRecord[] = [];

    for (const p of preferences) {
      if (p.origin === PreferenceOrigin.USER_DECLARED) {
        declaredPrefs.push(p);
      } else {
        inferredPrefs.push(p);
      }
    }

    const prefMap = new Map<string, StoredPreferenceRecord>();
    for (const p of preferences) {
      prefMap.set(p.preferenceKey.toLowerCase(), p);
    }

    // Trait Extractors
    const travelStylePref = prefMap.get('travel_style') || prefMap.get('preferred_travel_style');
    const budgetPref = prefMap.get('budget_tier') || prefMap.get('budget_vacation') || prefMap.get('budget');
    const hotelPref = prefMap.get('preferred_accommodation_types') || prefMap.get('preferred_accommodation') || prefMap.get('accommodation');
    const transitPref = prefMap.get('transport_preferences') || prefMap.get('preferred_transportation') || prefMap.get('transportation');
    const activityPref = prefMap.get('activity_interests') || prefMap.get('preferred_activities') || prefMap.get('activity');
    const pacePref = prefMap.get('trip_pace') || prefMap.get('preferred_trip_pace') || prefMap.get('pace');
    const climatePref = prefMap.get('preferred_climate');
    const envPref = prefMap.get('preferred_environment');
    const accessPref = prefMap.get('accessibility_requirements') || prefMap.get('accessibility');
    const dietPref = prefMap.get('dietary_restrictions') || prefMap.get('dietary');
    const allergyPref = prefMap.get('allergies');

    const makeTrait = <T>(
      pref: StoredPreferenceRecord | undefined,
      defaultValue: T,
    ): TravelDNATrait<T> => {
      if (!pref) {
        return {
          value: defaultValue,
          origin: PreferenceOrigin.SYSTEM_INFERRED,
          confidence: 0.0,
          isInferred: false,
          explanation: 'Default profile baseline; not explicitly configured by traveler.',
        };
      }
      return {
        value: (pref.preferenceValue as T) ?? defaultValue,
        origin: pref.origin,
        confidence: pref.confidenceScore,
        isInferred: pref.origin !== PreferenceOrigin.USER_DECLARED,
        explanation: pref.explanation || (pref.origin === PreferenceOrigin.USER_DECLARED ? 'Directly declared by traveler.' : 'Derived from interaction patterns.'),
        sourceKey: pref.preferenceKey,
      };
    };

    // Budget trait value normalization
    let budgetVal = {
      tier: 'moderate',
      max: undefined as number | undefined,
      currency: profile?.defaultCurrency || 'USD',
      flexibility: 'moderate',
    };
    if (budgetPref?.preferenceValue) {
      if (typeof budgetPref.preferenceValue === 'object') {
        budgetVal = { ...budgetVal, ...(budgetPref.preferenceValue as Record<string, unknown>) };
      } else if (typeof budgetPref.preferenceValue === 'string') {
        budgetVal.tier = budgetPref.preferenceValue;
      }
    }

    // Accommodation trait value normalization
    let hotelVal = {
      preferredTypes: ['hotel'],
      requiredAmenities: [] as string[],
      preferredClass: undefined as string | undefined,
    };
    if (hotelPref?.preferenceValue) {
      if (Array.isArray(hotelPref.preferenceValue)) {
        hotelVal.preferredTypes = hotelPref.preferenceValue as string[];
      } else if (typeof hotelPref.preferenceValue === 'object') {
        hotelVal = { ...hotelVal, ...(hotelPref.preferenceValue as Record<string, unknown>) };
      }
    }

    // Transportation trait value normalization
    let transitVal = {
      preferredModes: ['flights', 'public_transit'],
      directOnly: false,
      preferredAirlines: [] as string[],
    };
    if (transitPref?.preferenceValue) {
      if (Array.isArray(transitPref.preferenceValue)) {
        transitVal.preferredModes = transitPref.preferenceValue as string[];
      } else if (typeof transitPref.preferenceValue === 'object') {
        transitVal = { ...transitVal, ...(transitPref.preferenceValue as Record<string, unknown>) };
      }
    }

    const traits = {
      travelStyle: makeTrait<string[]>(
        travelStylePref,
        Array.isArray(travelStylePref?.preferenceValue) ? (travelStylePref.preferenceValue as string[]) : ['balanced_explorer'],
      ),
      budget: makeTrait(budgetPref, budgetVal),
      accommodation: makeTrait(hotelPref, hotelVal),
      transportation: makeTrait(transitPref, transitVal),
      activityInterests: makeTrait<string[]>(
        activityPref,
        Array.isArray(activityPref?.preferenceValue) ? (activityPref.preferenceValue as string[]) : ['sightseeing'],
      ),
      tripPace: makeTrait<'relaxed' | 'balanced' | 'packed'>(
        pacePref,
        (pacePref?.preferenceValue as 'relaxed' | 'balanced' | 'packed') || 'balanced',
      ),
      destinationEnvironment: makeTrait(climatePref || envPref, {
        preferredClimate: climatePref?.preferenceValue as string | undefined,
        preferredEnvironment: envPref?.preferenceValue as string | undefined,
      }),
      declaredLogisticalConstraints: {
        dietaryRestrictions: Array.isArray(dietPref?.preferenceValue) ? (dietPref.preferenceValue as string[]) : [],
        allergies: Array.isArray(allergyPref?.preferenceValue) ? (allergyPref.preferenceValue as string[]) : [],
        accessibilityNeeds: Array.isArray(accessPref?.preferenceValue) ? (accessPref.preferenceValue as string[]) : [],
      },
    };

    const declaredKeys = declaredPrefs.map(p => p.preferenceKey);
    const inferredKeys = inferredPrefs.map(p => p.preferenceKey);

    const totalConf = preferences.reduce((acc, p) => acc + p.confidenceScore, 0);
    const overallConfidence = preferences.length > 0 ? Number((totalConf / preferences.length).toFixed(2)) : 0;
    const completenessScore = profile?.completeness || Math.min(100, Math.round((preferences.length / 8) * 100));

    return {
      userId,
      displayName: profile?.displayName,
      personalizationEnabled: profile ? profile.personalizationEnabled : false,
      dnaVersion: '1.0',
      traits,
      breakdown: {
        declaredPreferencesCount: declaredPrefs.length,
        inferredPreferencesCount: inferredPrefs.length,
        declaredKeys,
        inferredKeys,
      },
      completenessScore,
      overallConfidence,
      generatedAt: new Date().toISOString(),
    };
  }
}

export const travelDNAService = new TravelDNAService();

