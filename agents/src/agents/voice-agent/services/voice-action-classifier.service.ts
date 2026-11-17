/**
 * Voice Action Classifier and Confirmation Safeguards Service.
 * Classifies traveler voice utterances into operational intent categories
 * and enforces verbal confirmation gates for consequential actions.
 */

import { AgentName } from '../../../config/constants.js';
import { getLogger } from '../../../core/logger.js';

const logger = getLogger('VoiceActionClassifierService');

export type VoiceActionCategory =
  | 'INFORMATIONAL'
  | 'SEARCH'
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'BOOK'
  | 'CANCEL'
  | 'EMERGENCY'
  | 'CLARIFICATION_REQUIRED';

export interface ActionClassificationResult {
  category: VoiceActionCategory;
  targetAgent: string;
  confidence: number;
  requiresConfirmation: boolean;
  isConsequential: boolean;
  extractedParameters: Record<string, unknown>;
  confirmationPrompt?: string;
}

export interface VerbalConfirmationAnalysis {
  isConfirmation: boolean;
  isRejection: boolean;
  confidence: number;
}

export const TravelAgentTargets = {
  SAFETY: AgentName.SAFETY,
  TRANSLATOR: AgentName.TRANSLATOR,
  DISRUPTION: AgentName.DISRUPTION,
  PROBLEM_SOLVER: AgentName.PROBLEM_SOLVER,
  PERSONALIZATION: AgentName.PERSONALIZATION,
  VOICE: AgentName.VOICE,
  BOOKING: 'booking_agent',
  ITINERARY: 'itinerary_agent',
  DESTINATION: 'destination_agent',
  LOCAL_DISCOVERY: AgentName.LOCAL_DISCOVERY,
  SUPERVISOR: 'travel_supervisor',
} as const;

export class VoiceActionClassifierService {
  /**
   * Analyzes an utterance to see if it confirms or rejects a pending action.
   */
  public analyzeVerbalConfirmation(text: string): VerbalConfirmationAnalysis {
    const trimmed = (text || '').trim().toLowerCase();

    const rejectPatterns = [
      /^(?:no|nope|nah|cancel|stop|never mind|don't|abort|wait|hold on|non|nein|नहीं|వద్దు|வேண்டாம்)$/i,
      /(?:do not|don't|never mind|cancel that|i changed my mind|no gracias)/i,
      /(?:^|\s)(?:no|nah|nope|no gracias|non|nein|नहीं|వద్దు|வேண்டாம்)(?:$|\s)/i,
    ];

    for (const pat of rejectPatterns) {
      if (pat.test(trimmed)) {
        return { isConfirmation: false, isRejection: true, confidence: 0.98 };
      }
    }

    const confirmPatterns = [
      /^(?:yes|yep|yeah|sure|confirm|proceed|go ahead|do it|book it|cancel it|absolutely|ok|okay|please do|sí|si|oui|ja|हाँ|ha|అవును|ஆம்)$/i,
      /(?:yes please|go ahead and book|please proceed|i confirm|that sounds good|confirm booking|confirm and book|book it)/i,
      /(?:^|\s)(?:yes|sure|confirm|proceed|go ahead|sí|si|oui|ja|हाँ|ha|అవును|ஆம்)(?:$|\s)/i,
    ];

    for (const pat of confirmPatterns) {
      if (pat.test(trimmed)) {
        return { isConfirmation: true, isRejection: false, confidence: 0.98 };
      }
    }

    return { isConfirmation: false, isRejection: false, confidence: 0.5 };
  }

  /**
   * Classifies an utterance into an action category with appropriate safeguards.
   */
  public classifyAction(text: string): ActionClassificationResult {
    const trimmed = (text || '').trim().toLowerCase();

    // 1. EMERGENCY check (highest priority safety gate)
    const emergencyRegex = /\b(?:emergency|help me|sos|medical|hospital|police|injured|bleeding|lost passport|stranded|danger|evacuate|stolen)\b/i;
    if (emergencyRegex.test(trimmed)) {
      logger.warn({ text }, 'Classified emergency voice utterance; prioritizing Safety/Crisis desk');
      return {
        category: 'EMERGENCY',
        targetAgent: AgentName.SAFETY,
        confidence: 0.99,
        requiresConfirmation: false, // Emergencies execute immediately without blocking on confirmation
        isConsequential: true,
        extractedParameters: { urgency: 'CRITICAL', emergencyKeywordDetected: true },
      };
    }

    // 2. Ambiguity / Clarification check
    if (trimmed.length < 3 || /^(?:uh|um|hello\?|what\?|huh\?)$/i.test(trimmed)) {
      return {
        category: 'CLARIFICATION_REQUIRED',
        targetAgent: AgentName.VOICE,
        confidence: 0.95,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: {},
      };
    }

    // 3. CANCEL Action (Consequential safeguard)
    const cancelRegex = /\b(?:cancel\s+(?:my\s+)?(?:flight|hotel|booking|reservation|trip)|refund\s+(?:my\s+)?ticket)\b/i;
    if (cancelRegex.test(trimmed)) {
      return {
        category: 'CANCEL',
        targetAgent: TravelAgentTargets.BOOKING,
        confidence: 0.95,
        requiresConfirmation: true,
        isConsequential: true,
        extractedParameters: { operation: 'cancel_booking' },
        confirmationPrompt: 'Are you sure you want to cancel this booking? Please say yes to confirm or no to keep it.',
      };
    }

    // 4. BOOK Action (Consequential safeguard)
    const bookRegex = /\b(?:book\s+(?:this|the|a)\s+(?:flight|hotel|room|ticket|tour)|reserve\s+(?:now|this)|complete\s+booking|purchase\s+ticket)\b/i;
    if (bookRegex.test(trimmed)) {
      return {
        category: 'BOOK',
        targetAgent: TravelAgentTargets.BOOKING,
        confidence: 0.95,
        requiresConfirmation: true,
        isConsequential: true,
        extractedParameters: { operation: 'create_booking' },
        confirmationPrompt: 'I have the reservation ready. Would you like me to confirm and book it now?',
      };
    }

    // 5. DELETE Action (Consequential safeguard)
    const deleteRegex = /\b(?:delete|remove)\s+(?:item|activity|day|from itinerary|stop)\b/i;
    if (deleteRegex.test(trimmed)) {
      return {
        category: 'DELETE',
        targetAgent: TravelAgentTargets.ITINERARY,
        confidence: 0.92,
        requiresConfirmation: true,
        isConsequential: true,
        extractedParameters: { operation: 'delete_item' },
        confirmationPrompt: 'Are you sure you want to delete this from your itinerary? Say yes to proceed or no to cancel.',
      };
    }

    // 6. UPDATE Action
    const updateRegex = /\b(?:change|reschedule|update|move|modify)\b.*\b(?:dates?|time|flight|hotel|seat|destination|pace|budget|travel plan)\b/i;
    if (updateRegex.test(trimmed)) {
      return {
        category: 'UPDATE',
        targetAgent: TravelAgentTargets.ITINERARY,
        confidence: 0.90,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: { operation: 'update_travel_plan' },
      };
    }

    // 7. CREATE Action
    const createRegex = /\b(?:create|plan|build|generate|make)\b.*\b(?:itinerary|trip|packing list|travel plan)\b/i;
    if (createRegex.test(trimmed)) {
      return {
        category: 'CREATE',
        targetAgent: TravelAgentTargets.ITINERARY,
        confidence: 0.92,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: { operation: 'create_itinerary' },
      };
    }

    // 8. SEARCH Action
    const searchRegex = /\b(?:search|find|look for|recommend|suggest|what are the best|top|best|show me)\b.*\b(?:flights?|hotels?|restaurants?|places|attractions|things to do|dining|food|cafes?)\b/i;
    if (searchRegex.test(trimmed)) {
      const isDining = /\b(?:restaurants?|dining|food|cafes?|eateries|bistros?)\b/i.test(trimmed);
      const targetAgent = trimmed.includes('flight') || trimmed.includes('hotel')
        ? TravelAgentTargets.BOOKING
        : isDining
          ? TravelAgentTargets.LOCAL_DISCOVERY
          : TravelAgentTargets.DESTINATION;
      return {
        category: 'SEARCH',
        targetAgent,
        confidence: 0.91,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: { query: text },
      };
    }

    // 9. Translation inquiry
    if (/\b(?:translate|how do i say|in french|in japanese|in spanish|in hindi)\b/i.test(trimmed)) {
      return {
        category: 'INFORMATIONAL',
        targetAgent: AgentName.TRANSLATOR,
        confidence: 0.93,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: { mode: 'translation' },
      };
    }

    // 10. Disruption inquiry
    if (/\b(?:delayed|cancelled|flight status|terminal|gate change|strike|delay)\b/i.test(trimmed)) {
      return {
        category: 'INFORMATIONAL',
        targetAgent: AgentName.DISRUPTION,
        confidence: 0.93,
        requiresConfirmation: false,
        isConsequential: false,
        extractedParameters: { mode: 'disruption_check' },
      };
    }

    // Default: INFORMATIONAL general inquiry
    return {
      category: 'INFORMATIONAL',
      targetAgent: TravelAgentTargets.SUPERVISOR,
      confidence: 0.85,
      requiresConfirmation: false,
      isConsequential: false,
      extractedParameters: { query: text },
    };
  }
}

export const voiceActionClassifierService = new VoiceActionClassifierService();
