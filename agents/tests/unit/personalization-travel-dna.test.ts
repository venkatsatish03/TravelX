/**
 * Phase 5 Unit Tests: Traveler Intelligence & Travel DNA
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  preferenceRepository,
  travelerProfileRepository,
  travelDNAService,
  PreferenceOrigin,
} from '../../src/agents/personalization-agent/index.js';

describe('Phase 5 — Travel DNA & Transparent Intelligence (Unit)', () => {
  const userId = 'travel-dna-test-user-01';

  beforeEach(async () => {
    await preferenceRepository.deleteAllByUser(userId);
    await travelerProfileRepository.deleteByUserId(userId);

    await travelerProfileRepository.save({
      userId,
      displayName: 'Kenji Sato',
      preferredLanguage: 'ja',
      defaultCurrency: 'JPY',
      preferredUnits: 'metric',
      travelExperienceLevel: 'experienced',
      personalizationEnabled: true,
      completeness: 85,
      consent: {
        optedInAt: new Date().toISOString(),
        version: '1.0',
        allowBehavioralTracking: true,
        allowSensitiveDataStorage: false,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  it('1. Generates complete Travel DNA view with 8 core traits', async () => {
    // Declared budget
    await preferenceRepository.save({
      preferenceId: 'pref-dna-1',
      userId,
      category: 'budget',
      preferenceKey: 'budget_tier',
      preferenceValue: { tier: 'luxury', max: 500000, currency: 'JPY', flexibility: 'flexible' },
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    // Inferred travel style
    await preferenceRepository.save({
      preferenceId: 'pref-dna-2',
      userId,
      category: 'travel_style',
      preferenceKey: 'travel_style',
      preferenceValue: ['culinary_exploration', 'cultural_heritage'],
      origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      confidenceScore: 0.75,
      userConfirmed: false,
      isInferred: true,
      explanation: 'Inferred from 4 positive dining and temple visits.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    // Declared accessibility requirement
    await preferenceRepository.save({
      preferenceId: 'pref-dna-3',
      userId,
      category: 'dietary_accessibility',
      preferenceKey: 'accessibility_requirements',
      preferenceValue: ['step_free_access'],
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    const dna = await travelDNAService.getTravelDNA(userId);

    expect(dna.userId).toBe(userId);
    expect(dna.displayName).toBe('Kenji Sato');
    expect(dna.personalizationEnabled).toBe(true);
    expect(dna.dnaVersion).toBe('1.0');

    // Traits check
    expect(dna.traits.budget.value.tier).toBe('luxury');
    expect(dna.traits.budget.isInferred).toBe(false);
    expect(dna.traits.budget.origin).toBe(PreferenceOrigin.USER_DECLARED);

    expect(dna.traits.travelStyle.value).toContain('culinary_exploration');
    expect(dna.traits.travelStyle.isInferred).toBe(true);
    expect(dna.traits.travelStyle.origin).toBe(PreferenceOrigin.OBSERVED_BEHAVIOR);
    expect(dna.traits.travelStyle.explanation).toContain('dining');

    expect(dna.traits.declaredLogisticalConstraints.accessibilityNeeds).toContain('step_free_access');

    // Breakdown check
    expect(dna.breakdown.declaredPreferencesCount).toBe(2);
    expect(dna.breakdown.inferredPreferencesCount).toBe(1);
    expect(dna.breakdown.declaredKeys).toContain('budget_tier');
    expect(dna.breakdown.inferredKeys).toContain('travel_style');

    expect(dna.overallConfidence).toBeGreaterThan(0.8);
  });

  it('2. Baseline Travel DNA for new or sparse user returns default baseline with 0 confidence', async () => {
    const emptyUser = 'empty-user-dna-001';
    const dna = await travelDNAService.getTravelDNA(emptyUser);

    expect(dna.userId).toBe(emptyUser);
    expect(dna.personalizationEnabled).toBe(false);
    expect(dna.breakdown.declaredPreferencesCount).toBe(0);
    expect(dna.breakdown.inferredPreferencesCount).toBe(0);
    expect(dna.overallConfidence).toBe(0);
    expect(dna.traits.travelStyle.confidence).toBe(0);
    expect(dna.traits.declaredLogisticalConstraints.dietaryRestrictions).toEqual([]);
  });
});

