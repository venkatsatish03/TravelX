/**
 * Agent-Specific Context Adapters.
 * Provides precisely scoped personalization slices for each of the 13 agents
 * in the JOURNEY AI Engine, preventing excessive data exposure and preserving privacy.
 */

import { PersonalizationContext } from '../types.js';

export interface TripPlannerContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  budget: {
    tier?: string;
    max?: number;
    currency: string;
    flexibility: string;
  };
  travelStyle: string[];
  tripPace: string;
  activityInterests: string[];
  currentTripOverrides?: Record<string, unknown>;
  missingContextIndicators: string[];
}

export interface DestinationDiscoveryContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  preferredClimate?: string;
  destinationInterests: string[];
  preferredEnvironment?: string;
  travelStyle: string[];
  currentTripOverrides?: Record<string, unknown>;
}

export interface BookingContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  accommodationPreferences: {
    preferredTypes: string[];
    preferredClass?: string;
    requiredAmenities: string[];
  };
  transportPreferences: {
    preferredModes: string[];
    preferredAirlines: string[];
    directOnly: boolean;
  };
  budgetConstraints: {
    max?: number;
    currency: string;
    flexibility: string;
  };
  explicitBookingRequirements: {
    accessibilityNeeds: string[];
    dietaryRestrictions: string[];
  };
}

export interface ItineraryContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  activityInterests: string[];
  tripPace: string;
  restRequirements?: string;
  currentTripPreferences?: Record<string, unknown>;
}

export interface BudgetContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  spendingPreferences: string[];
  explicitTripBudget?: number;
  currency: string;
  costSensitivity: string;
}

export interface LocalDiscoveryContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  cuisinePreferences: string[];
  activityInterests: string[];
  accessibilityRequirements: string[];
  localDiscoveryPreferences: Record<string, unknown>;
}

export interface CompanionContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  preferredCommunicationStyle: string;
  interests: string[];
  languageSettings: {
    preferredLanguage: string;
    preferredUnits: string;
  };
}

export interface SafetyContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  explicitLogisticalConstraints: {
    accessibilityNeeds: string[];
    dietaryRestrictions: string[];
    allergies: string[];
  };
  // Sensitive/medical traits are strictly excluded
}

export interface TranslatorContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  preferredLanguage: string;
  explicitCommunicationSettings: {
    formality?: string;
    audioSpeed?: string;
  };
}

export interface DisruptionContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  currentTripConstraints?: Record<string, unknown>;
  preferredAlternativeTransport: string[];
  accommodationPriorities: string[];
}

export interface ProblemSolverContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  currentTripContext?: Record<string, unknown>;
  relevantRecoveryPreferences: {
    allowAlternateLodging: boolean;
    directTransitPreferred: boolean;
  };
  relevantExplicitConstraints: {
    accessibilityNeeds: string[];
    allergies: string[];
  };
}

export interface VoiceContextSlice {
  userId: string;
  personalizationEnabled: boolean;
  explicitVoicePreferences: {
    preferredVoice?: string;
    speechRate?: string;
  };
  preferredResponseStyle: string;
  preferredLanguage: string;
}

export type AnyAgentContextSlice =
  | TripPlannerContextSlice
  | DestinationDiscoveryContextSlice
  | BookingContextSlice
  | ItineraryContextSlice
  | BudgetContextSlice
  | LocalDiscoveryContextSlice
  | CompanionContextSlice
  | SafetyContextSlice
  | TranslatorContextSlice
  | DisruptionContextSlice
  | ProblemSolverContextSlice
  | PersonalizationContext
  | VoiceContextSlice;

export class AgentContextAdaptersService {
  /**
   * 1. Trip Planner Adapter
   */
  public adaptForTripPlanner(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): TripPlannerContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        budget: { currency: 'USD', flexibility: 'moderate' },
        travelStyle: ['balanced'],
        tripPace: 'balanced',
        activityInterests: [],
        missingContextIndicators: context.missingContextIndicators || [],
      };
    }

    const currentBudget = tripContext?.budget as number | undefined;
    const currentPace = (tripContext?.pace as 'relaxed' | 'balanced' | 'packed' | undefined) || context.tripPace;
    const currentStyle = (tripContext?.travelStyle as string[] | undefined) || context.travelStyle;

    return {
      userId: context.userId,
      personalizationEnabled: true,
      budget: {
        tier: context.budget.tier,
        max: currentBudget ?? context.budget.max,
        currency: context.budget.currency,
        flexibility: context.budget.flexibility,
      },
      travelStyle: currentStyle,
      tripPace: currentPace,
      activityInterests: context.activityInterests,
      currentTripOverrides: tripContext,
      missingContextIndicators: context.missingContextIndicators || [],
    };
  }

  /**
   * 2. Destination Discovery Adapter
   */
  public adaptForDestinationDiscovery(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): DestinationDiscoveryContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        destinationInterests: ['sightseeing', 'culture'],
        travelStyle: ['balanced'],
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      preferredClimate: context.otherPreferences?.preferredClimate as string | undefined,
      destinationInterests: context.activityInterests,
      preferredEnvironment: context.otherPreferences?.preferredEnvironment as string | undefined,
      travelStyle: (tripContext?.travelStyle as string[] | undefined) || context.travelStyle,
      currentTripOverrides: tripContext,
    };
  }

  /**
   * 3. Booking Adapter
   */
  public adaptForBooking(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): BookingContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        accommodationPreferences: { preferredTypes: ['hotel'], requiredAmenities: [] },
        transportPreferences: { preferredModes: ['flight', 'train'], preferredAirlines: [], directOnly: false },
        budgetConstraints: { currency: 'USD', flexibility: 'moderate' },
        explicitBookingRequirements: { accessibilityNeeds: [], dietaryRestrictions: [] },
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      accommodationPreferences: {
        preferredTypes: context.accommodation.preferredTypes,
        preferredClass: context.accommodation.preferredClass,
        requiredAmenities: context.accommodation.requiredAmenities,
      },
      transportPreferences: {
        preferredModes: context.transportation.preferredModes,
        preferredAirlines: context.transportation.preferredAirlines,
        directOnly: context.transportation.directOnly,
      },
      budgetConstraints: {
        max: (tripContext?.budget as number | undefined) ?? context.budget.max,
        currency: context.budget.currency,
        flexibility: context.budget.flexibility,
      },
      explicitBookingRequirements: {
        accessibilityNeeds: context.dietaryAndAccessibility.accessibilityNeeds,
        dietaryRestrictions: context.dietaryAndAccessibility.dietaryRestrictions,
      },
    };
  }

  /**
   * 4. Itinerary Management Adapter
   */
  public adaptForItinerary(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): ItineraryContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        activityInterests: ['sightseeing'],
        tripPace: 'balanced',
      };
    }

    const effectivePace = (tripContext?.pace as string | undefined) || context.tripPace;

    return {
      userId: context.userId,
      personalizationEnabled: true,
      activityInterests: context.activityInterests,
      tripPace: effectivePace,
      restRequirements: effectivePace === 'relaxed' ? 'frequent_breaks' : 'standard',
      currentTripPreferences: tripContext,
    };
  }

  /**
   * 5. Budget and Expense Adapter
   */
  public adaptForBudget(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): BudgetContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        spendingPreferences: [],
        currency: 'USD',
        costSensitivity: 'moderate',
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      spendingPreferences: context.budget.prioritySpending,
      explicitTripBudget: (tripContext?.budget as number | undefined) ?? context.budget.max,
      currency: context.budget.currency,
      costSensitivity: context.budget.flexibility === 'strict' ? 'high' : 'moderate',
    };
  }

  /**
   * 6. Local Discovery Adapter
   */
  public adaptForLocalDiscovery(
    context: PersonalizationContext,
    _tripContext?: Record<string, unknown>,
  ): LocalDiscoveryContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        cuisinePreferences: [],
        activityInterests: ['sightseeing'],
        accessibilityRequirements: [],
        localDiscoveryPreferences: {},
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      cuisinePreferences: (context.otherPreferences?.cuisinePreferences as string[]) || [],
      activityInterests: context.activityInterests,
      accessibilityRequirements: context.dietaryAndAccessibility.accessibilityNeeds,
      localDiscoveryPreferences: context.otherPreferences || {},
    };
  }

  /**
   * 7. Travel Companion / Local Guide Adapter
   */
  public adaptForCompanion(
    context: PersonalizationContext,
    _tripContext?: Record<string, unknown>,
  ): CompanionContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        preferredCommunicationStyle: 'friendly_concise',
        interests: [],
        languageSettings: { preferredLanguage: 'en', preferredUnits: 'metric' },
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      preferredCommunicationStyle: 'knowledgeable_guide',
      interests: context.activityInterests,
      languageSettings: {
        preferredLanguage: context.profileSummary.preferredLanguage,
        preferredUnits: context.profileSummary.preferredUnits,
      },
    };
  }

  /**
   * 8. Safety Adapter
   * CRITICAL SAFEGUARD: Exposes only explicitly declared logistical constraints (e.g. mobility needs).
   * Strictly prohibits exposing inferred sensitive or medical traits.
   */
  public adaptForSafety(
    context: PersonalizationContext,
    _tripContext?: Record<string, unknown>,
  ): SafetyContextSlice {
    return {
      userId: context.userId,
      personalizationEnabled: context.personalizationEnabled,
      explicitLogisticalConstraints: {
        accessibilityNeeds: context.dietaryAndAccessibility.accessibilityNeeds,
        dietaryRestrictions: context.dietaryAndAccessibility.dietaryRestrictions,
        allergies: context.dietaryAndAccessibility.allergies,
      },
    };
  }

  /**
   * 9. Translator Adapter
   */
  public adaptForTranslator(
    context: PersonalizationContext,
    _tripContext?: Record<string, unknown>,
  ): TranslatorContextSlice {
    return {
      userId: context.userId,
      personalizationEnabled: context.personalizationEnabled,
      preferredLanguage: context.profileSummary.preferredLanguage,
      explicitCommunicationSettings: {
        formality: 'polite',
        audioSpeed: 'normal',
      },
    };
  }

  /**
   * 10. Travel Disruption Adapter
   */
  public adaptForDisruption(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): DisruptionContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        preferredAlternativeTransport: ['flight', 'train'],
        accommodationPriorities: ['hotel'],
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      currentTripConstraints: tripContext,
      preferredAlternativeTransport: context.transportation.preferredModes,
      accommodationPriorities: context.accommodation.preferredTypes,
    };
  }

  /**
   * 11. Travel Problem Solver Adapter
   */
  public adaptForProblemSolver(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): ProblemSolverContextSlice {
    if (!context.personalizationEnabled) {
      return {
        userId: context.userId,
        personalizationEnabled: false,
        relevantRecoveryPreferences: { allowAlternateLodging: true, directTransitPreferred: false },
        relevantExplicitConstraints: { accessibilityNeeds: [], allergies: [] },
      };
    }

    return {
      userId: context.userId,
      personalizationEnabled: true,
      currentTripContext: tripContext,
      relevantRecoveryPreferences: {
        allowAlternateLodging: true,
        directTransitPreferred: context.transportation.directOnly,
      },
      relevantExplicitConstraints: {
        accessibilityNeeds: context.dietaryAndAccessibility.accessibilityNeeds,
        allergies: context.dietaryAndAccessibility.allergies,
      },
    };
  }

  /**
   * 12. Personalization Agent Adapter (Full Context)
   */
  public adaptForPersonalization(
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): PersonalizationContext {
    return {
      ...context,
      currentTripOverrides: tripContext || context.currentTripOverrides,
    };
  }

  /**
   * 13. Voice Adapter
   */
  public adaptForVoice(
    context: PersonalizationContext,
    _tripContext?: Record<string, unknown>,
  ): VoiceContextSlice {
    return {
      userId: context.userId,
      personalizationEnabled: context.personalizationEnabled,
      explicitVoicePreferences: {
        preferredVoice: 'natural',
        speechRate: 'normal',
      },
      preferredResponseStyle: 'concise',
      preferredLanguage: context.profileSummary.preferredLanguage,
    };
  }

  /**
   * Unified dispatcher for all 13 agents
   */
  public adaptForAgent(
    agentName: string,
    context: PersonalizationContext,
    tripContext?: Record<string, unknown>,
  ): AnyAgentContextSlice {
    const normalized = agentName.toLowerCase().replace(/[-_]/g, '');

    if (normalized.includes('tripplanner') || normalized.includes('planner')) {
      return this.adaptForTripPlanner(context, tripContext);
    }
    if (normalized.includes('destinationdiscovery') || normalized.includes('destination')) {
      return this.adaptForDestinationDiscovery(context, tripContext);
    }
    if (normalized.includes('booking')) {
      return this.adaptForBooking(context, tripContext);
    }
    if (normalized.includes('itinerary')) {
      return this.adaptForItinerary(context, tripContext);
    }
    if (normalized.includes('budget') || normalized.includes('expense')) {
      return this.adaptForBudget(context, tripContext);
    }
    if (normalized.includes('localdiscovery')) {
      return this.adaptForLocalDiscovery(context, tripContext);
    }
    if (normalized.includes('companion') || normalized.includes('guide')) {
      return this.adaptForCompanion(context, tripContext);
    }
    if (normalized.includes('safety')) {
      return this.adaptForSafety(context, tripContext);
    }
    if (normalized.includes('translator')) {
      return this.adaptForTranslator(context, tripContext);
    }
    if (normalized.includes('disruption')) {
      return this.adaptForDisruption(context, tripContext);
    }
    if (normalized.includes('problemsolver') || normalized.includes('problem')) {
      return this.adaptForProblemSolver(context, tripContext);
    }
    if (normalized.includes('voice')) {
      return this.adaptForVoice(context, tripContext);
    }

    // Default: Personalization Agent itself
    return this.adaptForPersonalization(context, tripContext);
  }
}

export const agentContextAdaptersService = new AgentContextAdaptersService();
