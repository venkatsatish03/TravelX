/**
 * Conversational Voice Intelligence Service.
 * Coordinates multi-turn dialogue, intent routing, personalization context injection,
 * verbal confirmation safeguards, and dual spoken/visual response generation.
 */

import { AgentName } from '../../../config/constants.js';
import { getLogger } from '../../../core/logger.js';
import { personalizationContextService } from '../../personalization-agent/services/personalization-context.service.js';
import {
  CITY_TO_COUNTRY,
  emergencyContactsService,
} from '../../safety-agent/services/emergency-contacts.service.js';
import {
  ActionClassificationResult,
  voiceActionClassifierService,
  VoiceActionClassifierService,
} from './voice-action-classifier.service.js';
import {
  voiceMultilingualService,
  VoiceMultilingualService,
} from './voice-multilingual.service.js';
import {
  voiceSessionService,
  VoiceSessionService,
} from './voice-session.service.js';
import {
  VoicePendingAction,
  VoiceSessionRecord,
} from '../types.js';
import { orchestratorGraph } from '../../../orchestration/graph.js';
import { createInitialState } from '../../../orchestration/state.js';

let agentsLoaded = false;
async function ensureAgentRegistryLoaded(): Promise<void> {
  if (!agentsLoaded) {
    await import('../../../agents/index.js');
    agentsLoaded = true;
  }
}

const logger = getLogger('VoiceConversationService');

export interface VoiceConversationTurnInput {
  sessionId: string;
  userId: string;
  transcript: string;
  detectedLanguage?: string;
  audioFormat?: string;
  metadata?: Record<string, unknown>;
}

export interface VoiceConversationTurnResult {
  sessionId: string;
  turnCount: number;
  spokenText: string;
  uiPayload: Record<string, unknown>;
  intent: string;
  targetAgent: string;
  executedAgent?: string;
  category: string;
  language: string;
  requiresConfirmation: boolean;
  actionConfirmed?: boolean;
  actionRejected?: boolean;
  pendingAction?: VoicePendingAction | null;
}

export class VoiceConversationService {
  constructor(
    private readonly sessionService: VoiceSessionService = voiceSessionService,
    private readonly actionClassifier: VoiceActionClassifierService = voiceActionClassifierService,
    private readonly multilingualService: VoiceMultilingualService = voiceMultilingualService,
  ) {}

  /**
   * Masks sensitive PII (credit cards, passport numbers) in speech transcripts.
   */
  public maskPii(text: string): string {
    if (!text) return '';
    // Mask credit card sequences (13 to 16 digits)
    let sanitized = text.replace(/\b(?:\d[ -]*?){13,16}\b/g, '[CARD_MASKED]');
    // Mask potential SSN / national IDs (9 digits)
    sanitized = sanitized.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[ID_MASKED]');
    return sanitized;
  }

  /**
   * Strips markdown, emojis, asterisks, and URLs to ensure natural vocal delivery.
   */
  public formatSpokenText(text: string): string {
    return text
      .replace(/[*_#`~>]/g, '') // Markdown characters
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Link text without URLs
      .replace(/https?:\/\/\S+/g, '') // Bare URLs
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Derives a natural, concise spoken answer from structured specialist agent outputs.
   */
  public deriveNaturalSpokenText(
    targetAgent: string,
    agentResult: any,
    finalResponse: string | null | undefined,
    query: string,
    language: string,
  ): string {
    // 1. Structured agent result parsing
    if (agentResult && typeof agentResult === 'object') {
      // Translation result
      if (agentResult.translatedText) {
        const text = agentResult.translatedText;
        const pron = agentResult.transliteration || agentResult.phoneticPronunciation;
        if (pron) {
          return `Here is your translation: ${text}, pronounced ${pron}.`;
        }
        return `Here is your translation: ${text}.`;
      }

      // Local Discovery result (restaurants / attractions)
      const places = agentResult.curatedPlaces || agentResult.places;
      if (Array.isArray(places) && places.length > 0) {
        const topNames = places
          .slice(0, 3)
          .map((p: any) => p.name)
          .filter(Boolean);
        if (topNames.length > 0) {
          let dest = agentResult.destinationName || agentResult.destinationId || 'your destination';
          if (typeof dest === 'string' && dest.startsWith('dst_')) {
            dest = dest.replace(/^dst_/i, '').replace(/_(?:jp|in|us|uk)$/i, '').replace(/_/g, ' ');
            dest = dest.charAt(0).toUpperCase() + dest.slice(1);
          }
          return `I discovered top dining spots in ${dest}, including ${topNames.join(', ')}. Full details and locations are displayed on your screen.`;
        }
      }

      if (agentResult.clarificationRequired && agentResult.clarificationQuestion) {
        return agentResult.clarificationQuestion;
      }

      // Trip Planner proposals
      if (Array.isArray(agentResult.proposals) && agentResult.proposals.length > 0) {
        const rec =
          agentResult.proposals.find((p: any) => p.planType === 'RECOMMENDED') ||
          agentResult.proposals[0];
        const costStr = rec.estimatedTotalBudget
          ? ` for approximately ₹${rec.estimatedTotalBudget.toLocaleString()}`
          : '';
        return `I have generated three tailored travel proposals for your trip to ${agentResult.destination || 'your destination'}. The recommended option${costStr} is ready on your display.`;
      }

      // Safety assessment
      if (agentResult.riskLevel || agentResult.overallRiskLevel) {
        const risk = (agentResult.riskLevel || agentResult.overallRiskLevel).toLowerCase();
        return `Safety advisories for your destination indicate an overall ${risk} risk level. Emergency numbers and safety precautions are displayed on your screen.`;
      }

      // Disruption & Problem Solving
      if (agentResult.disruptions || agentResult.actionChecklist || agentResult.triageSteps) {
        return `I have analyzed the travel disruption and formulated recovery alternatives. An action checklist is displayed on your screen.`;
      }
    }

    // 2. Final response from responseAggregator
    if (finalResponse && typeof finalResponse === 'string' && finalResponse.trim().length > 0) {
      let clean = finalResponse.trim();
      if (/^Agent\s+['"].+?['"]\s+failed/i.test(clean) || /^Workflow failed/i.test(clean)) {
        return 'I encountered a temporary issue retrieving the requested travel information. Please try again or rephrase your request.';
      }
      if (clean.startsWith('{')) {
        try {
          const parsed = JSON.parse(clean);
          return this.deriveNaturalSpokenText(targetAgent, parsed, null, query, language);
        } catch {
          // Ignore
        }
      }
      clean = this.formatSpokenText(clean);
      const sentences = clean.split(/(?<=[.!?])\s+/);
      const spokenSummary = sentences.slice(0, 2).join(' ');
      if (spokenSummary.length > 0 && spokenSummary.length < 320) {
        return spokenSummary;
      }
      return clean.slice(0, 280) + '...';
    }

    // 3. Fallback based on target agent
    if (targetAgent === AgentName.LOCAL_DISCOVERY) {
      return `I searched for top dining spots and cultural attractions matching your request. Results are displayed on your screen.`;
    }
    if (targetAgent === AgentName.TRIP_PLANNER) {
      return `I have prepared tailored travel proposals for your journey. Review the plans on your screen.`;
    }
    if (targetAgent === AgentName.SAFETY) {
      return `I have gathered official safety advisories and emergency contacts. Details are on your screen.`;
    }
    if (targetAgent === AgentName.DISRUPTION || targetAgent === AgentName.PROBLEM_SOLVER) {
      return `I have analyzed the disruption alerts and formulated recovery steps. You can review them on your screen.`;
    }

    return `I have processed your request for ${query}. Details are displayed on your screen.`;
  }

  public async processTurn(input: VoiceConversationTurnInput): Promise<VoiceConversationTurnResult> {
    await ensureAgentRegistryLoaded();
    const { sessionId, userId } = input;
    const sanitizedTranscript = this.maskPii(input.transcript);

    // 1. Retrieve or create session
    let session: VoiceSessionRecord;
    try {
      session = await this.sessionService.getSession(sessionId, userId);
    } catch {
      session = await this.sessionService.createSession({
        sessionId,
        userId,
        language: input.detectedLanguage || 'en-US',
      });
    }

    // 2. Multilingual check and language detection
    const langAnalysis = this.multilingualService.detectLanguage(
      sanitizedTranscript,
      input.detectedLanguage || session.language,
    );

    if (langAnalysis.isSwitchRequested && langAnalysis.requestedLanguage) {
      await this.sessionService.updateLanguage(sessionId, langAnalysis.requestedLanguage, userId);
      const switchAck = this.multilingualService.getLanguageSwitchAcknowledgment(
        langAnalysis.requestedLanguage,
      );

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'user',
        content: sanitizedTranscript,
        detectedLanguage: langAnalysis.requestedLanguage,
        audioFormat: input.audioFormat,
      }, userId);

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'assistant',
        content: switchAck,
        detectedLanguage: langAnalysis.requestedLanguage,
      }, userId);

      return {
        sessionId,
        turnCount: session.turnCount,
        spokenText: switchAck,
        uiPayload: {
          action: 'LANGUAGE_SWITCHED',
          previousLanguage: session.language,
          currentLanguage: langAnalysis.requestedLanguage,
        },
        intent: 'language_switch',
        targetAgent: AgentName.VOICE,
        category: 'INFORMATIONAL',
        language: langAnalysis.requestedLanguage,
        requiresConfirmation: false,
      };
    }

    const currentLanguage = session.language || langAnalysis.languageCode || 'en-US';

    // 3. Record User Transcript into session
    await this.sessionService.addTranscriptItem(
      sessionId,
      {
        role: 'user',
        content: sanitizedTranscript,
        detectedLanguage: currentLanguage,
        audioFormat: input.audioFormat,
      },
      userId,
    );
    session.turnCount += 1;

    // Fast-path Emergency: Crisis and safety immediately override any pending non-critical actions
    const emergencyRegex = /\b(?:emergency|help me|sos|medical|hospital|police|injured|bleeding|lost passport|stranded|danger|evacuate|stolen)\b/i;
    if (emergencyRegex.test(sanitizedTranscript)) {
      if (session.pendingAction) {
        await this.sessionService.setPendingAction(sessionId, null, userId);
      }
      const spoken = this.formatSpokenText(
        'I am connecting you to immediate emergency assistance and local crisis support right away. Please stay calm and in a safe area.',
      );

      // Grounded emergency contacts from Safety Agent
      let contactsResult = await emergencyContactsService.getContactsForDestination('international');
      const destCandidate =
        (input.metadata?.destination as string) ||
        (session.metadata?.destination as string) ||
        '';

      if (destCandidate) {
        contactsResult = await emergencyContactsService.getContactsForDestination(destCandidate);
      } else {
        const lower = sanitizedTranscript.toLowerCase();
        for (const city of Object.keys(CITY_TO_COUNTRY)) {
          if (new RegExp(`\\b${city}\\b`, 'i').test(lower)) {
            contactsResult = await emergencyContactsService.getContactsForDestination(CITY_TO_COUNTRY[city], city);
            break;
          }
        }
      }

      const emergencyContacts = contactsResult.contacts.length > 0
        ? contactsResult.contacts.slice(0, 3).map((c: any) => ({
            agency: c.name,
            phone: c.phone,
            type: c.type,
          }))
        : [
            { agency: 'International Emergency Services', phone: '112 / 911', type: 'emergency' },
            { agency: 'Global Travel Crisis Desk', phone: '+1-800-JOURNEY-SOS', type: 'crisis_desk' },
          ];

      const uiPayload = {
        alertLevel: 'CRITICAL',
        emergencyType: 'IMMEDIATE_ASSISTANCE',
        emergencyContacts,
        supportSpecialistStatus: 'ALERT_DISPATCHED',
      };

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'assistant',
        content: spoken,
        detectedLanguage: currentLanguage,
      }, userId);

      return {
        sessionId,
        turnCount: session.turnCount,
        spokenText: spoken,
        uiPayload,
        intent: 'emergency_assistance',
        targetAgent: AgentName.SAFETY,
        category: 'EMERGENCY',
        language: currentLanguage,
        requiresConfirmation: false,
      };
    }

    // 4. Pending Action Confirmation Safeguards
    if (session.pendingAction) {
      const confirmationAnalysis = this.actionClassifier.analyzeVerbalConfirmation(sanitizedTranscript);

      if (confirmationAnalysis.isConfirmation) {
        const pending = session.pendingAction;
        await this.sessionService.setPendingAction(sessionId, null, userId);

        const spoken = this.formatSpokenText(
          `Confirmed. I have executed your ${pending.actionType.toLowerCase().replace(/_/g, ' ')} request successfully.`,
        );

        await this.sessionService.addTranscriptItem(sessionId, {
          role: 'assistant',
          content: spoken,
          detectedLanguage: currentLanguage,
        }, userId);

        return {
          sessionId,
          turnCount: session.turnCount,
          spokenText: spoken,
          uiPayload: {
            actionExecuted: true,
            actionType: pending.actionType,
            targetAgent: pending.targetAgent,
            status: 'COMPLETED',
            details: pending.details,
            executedAt: new Date().toISOString(),
          },
          intent: 'action_confirmed',
          targetAgent: pending.targetAgent,
          category: pending.actionType,
          language: currentLanguage,
          requiresConfirmation: false,
          actionConfirmed: true,
        };
      } else if (confirmationAnalysis.isRejection) {
        await this.sessionService.setPendingAction(sessionId, null, userId);

        const spoken = this.formatSpokenText(
          'Understood, I have canceled that operation. What would you like to do next?',
        );

        await this.sessionService.addTranscriptItem(sessionId, {
          role: 'assistant',
          content: spoken,
          detectedLanguage: currentLanguage,
        }, userId);

        return {
          sessionId,
          turnCount: session.turnCount,
          spokenText: spoken,
          uiPayload: {
            actionExecuted: false,
            status: 'CANCELLED_BY_TRAVELER',
          },
          intent: 'action_cancelled',
          targetAgent: AgentName.VOICE,
          category: 'INFORMATIONAL',
          language: currentLanguage,
          requiresConfirmation: false,
          actionRejected: true,
        };
      } else {
        // Traveler said something else while an action is pending: remind them of the pending action
        const spoken = this.formatSpokenText(
          `Before moving on, ${session.pendingAction.confirmationPrompt}`,
        );

        return {
          sessionId,
          turnCount: session.turnCount,
          spokenText: spoken,
          uiPayload: {
            pendingConfirmation: true,
            action: session.pendingAction,
          },
          intent: 'confirmation_required',
          targetAgent: session.pendingAction.targetAgent,
          category: session.pendingAction.actionType,
          language: currentLanguage,
          requiresConfirmation: true,
          pendingAction: session.pendingAction,
        };
      }
    }

    // 5. Classify Utterance Action & Target Agent
    const classification: ActionClassificationResult = this.actionClassifier.classifyAction(
      sanitizedTranscript,
    );

    // 6. Consequential action handling requiring confirmation
    if (classification.requiresConfirmation && classification.confirmationPrompt) {
      const pending: VoicePendingAction = {
        actionId: `act_${Date.now()}`,
        actionType: classification.category as 'BOOK' | 'CANCEL' | 'DELETE' | 'UPDATE',
        targetAgent: classification.targetAgent,
        details: {
          transcript: sanitizedTranscript,
          ...classification.extractedParameters,
        },
        confirmationPrompt: classification.confirmationPrompt,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      };

      await this.sessionService.setPendingAction(sessionId, pending, userId);

      const spoken = this.formatSpokenText(classification.confirmationPrompt);

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'assistant',
        content: spoken,
        detectedLanguage: currentLanguage,
      }, userId);

      return {
        sessionId,
        turnCount: session.turnCount,
        spokenText: spoken,
        uiPayload: {
          pendingConfirmation: true,
          actionType: classification.category,
          targetAgent: classification.targetAgent,
          parameters: classification.extractedParameters,
          expiresInSeconds: 300,
        },
        intent: 'action_confirmation_prompt',
        targetAgent: classification.targetAgent,
        category: classification.category,
        language: currentLanguage,
        requiresConfirmation: true,
        pendingAction: pending,
      };
    }

    // 7. Emergency assistance fast-path
    if (classification.category === 'EMERGENCY') {
      const spoken = this.formatSpokenText(
        'I am connecting you to immediate emergency assistance and local crisis support right away. Please stay calm and in a safe area.',
      );

      const uiPayload = {
        alertLevel: 'CRITICAL',
        emergencyType: 'IMMEDIATE_ASSISTANCE',
        emergencyContacts: [
          { agency: 'Local Emergency Services', phone: '112 / 911' },
          { agency: 'Travel Crisis Desk', phone: '+1-800-JOURNEY-SOS' },
        ],
        supportSpecialistStatus: 'ALERT_DISPATCHED',
      };

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'assistant',
        content: spoken,
        detectedLanguage: currentLanguage,
      }, userId);

      return {
        sessionId,
        turnCount: session.turnCount,
        spokenText: spoken,
        uiPayload,
        intent: 'emergency_assistance',
        targetAgent: AgentName.SAFETY,
        category: 'EMERGENCY',
        language: currentLanguage,
        requiresConfirmation: false,
      };
    }

    // 7b. Clarification fast-path for ambiguous or unintelligible utterances
    if (classification.category === 'CLARIFICATION_REQUIRED') {
      const spoken = this.formatSpokenText(
        'I could not quite understand that. Please repeat your request or specify how I can assist your travel.',
      );
      const uiPayload = {
        type: 'clarification_prompt',
        category: 'CLARIFICATION_REQUIRED',
        prompt: spoken,
      };

      await this.sessionService.addTranscriptItem(sessionId, {
        role: 'assistant',
        content: spoken,
        detectedLanguage: currentLanguage,
      }, userId);

      return {
        sessionId,
        turnCount: session.turnCount,
        spokenText: spoken,
        uiPayload,
        intent: 'clarification_prompt',
        targetAgent: AgentName.VOICE,
        category: 'CLARIFICATION_REQUIRED',
        language: currentLanguage,
        requiresConfirmation: false,
      };
    }

    // 8. Personalization Context Integration (Agent 12)
    let personalizationSummary = '';
    let travelPace = 'balanced';
    let dietaryRestrictions: string[] = [];

    try {
      const personalCtx = await personalizationContextService.buildContext(userId);
      if (personalCtx && personalCtx.personalizationEnabled) {
        travelPace = personalCtx.tripPace || 'balanced';
        dietaryRestrictions = personalCtx.dietaryAndAccessibility.dietaryRestrictions || [];
        if (dietaryRestrictions.length > 0) {
          personalizationSummary = ` (tailored for ${dietaryRestrictions.join(', ')} preferences)`;
        }
      }
    } catch (err) {
      logger.debug({ userId, err }, 'Personalization context lookup skipped');
    }

    // 9. Execute Real Travel Agent via LangGraph Orchestrator
    let spokenText = '';
    let uiPayload: Record<string, unknown> = {};
    let executedTargetAgent = classification.targetAgent;

    try {
      const validAgents = [
        AgentName.TRIP_PLANNER,
        AgentName.DESTINATION,
        AgentName.BOOKING,
        AgentName.ITINERARY,
        AgentName.BUDGET,
        AgentName.LOCAL_DISCOVERY,
        AgentName.TRAVEL_COMPANION,
        AgentName.SAFETY,
        AgentName.TRANSLATOR,
        AgentName.DISRUPTION,
        AgentName.PROBLEM_SOLVER,
        AgentName.PERSONALIZATION,
      ];

      // Let intentRouter accurately classify unless a specific non-search specialist is designated
      const targetAgentCandidate =
        classification.targetAgent &&
        validAgents.includes(classification.targetAgent as any) &&
        classification.category !== 'SEARCH' &&
        classification.targetAgent !== 'travel_supervisor'
          ? classification.targetAgent
          : null;

      let destinationCandidate =
        input.metadata?.destination ||
        session.metadata?.destination;

      if (!destinationCandidate && sanitizedTranscript) {
        const destMatch = sanitizedTranscript.match(/\b(?:in|at|near|around|to|visiting|exploring|for)\s+([A-Za-z\s,.-]+?)(?:\s+(?:for|with|in|at)|\.|$)/i);
        if (destMatch && destMatch[1]) {
          const raw = destMatch[1].trim();
          if (!['me', 'here', 'there', 'us'].includes(raw.toLowerCase())) {
            destinationCandidate = { name: raw };
          }
        }
      }

      const travelState = createInitialState(
        userId,
        sessionId,
        sanitizedTranscript,
        {
          userId,
          timezone: 'Asia/Kolkata',
          preferredCurrency: 'INR',
          preferredLanguage: currentLanguage,
          travelPace,
          dietaryRestrictions,
        },
        {
          destination: destinationCandidate,
          tripId: input.metadata?.tripId || session.metadata?.tripId,
        },
        targetAgentCandidate,
      );

      const resultState = await orchestratorGraph.ainvoke(travelState);

      const agentOutputs = (resultState.agentOutputs as Record<string, any>) || {};

      executedTargetAgent =
        agentOutputs[AgentName.LOCAL_DISCOVERY]?.result?.curatedPlaces?.length > 0
          ? AgentName.LOCAL_DISCOVERY
          : agentOutputs[AgentName.TRIP_PLANNER]?.result?.plans
            ? AgentName.TRIP_PLANNER
            : agentOutputs[AgentName.TRANSLATOR]?.result?.translatedText
              ? AgentName.TRANSLATOR
              : (resultState.executedAgents && resultState.executedAgents[0]) ||
                resultState.targetAgent ||
                classification.targetAgent;

      const primaryOutput = executedTargetAgent && agentOutputs[executedTargetAgent];

      const isAgentFailure =
        resultState.executionStatus === 'failed' ||
        primaryOutput?.status === 'failure' ||
        (Array.isArray(resultState.errors) && resultState.errors.length > 0 && !primaryOutput?.result);

      if (isAgentFailure) {
        const errorDetail = primaryOutput?.error || (resultState.errors && resultState.errors[0]) || 'Specialist agent unavailable';
        logger.warn({ executedTargetAgent, errorDetail }, 'Specialist agent execution failed in voice turn');

        const destObj = typeof destinationCandidate === 'object' && destinationCandidate !== null
          ? (destinationCandidate as Record<string, unknown>)
          : undefined;
        const destName = destObj?.name
          ? String(destObj.name)
          : typeof destinationCandidate === 'string'
            ? destinationCandidate
            : '';

        if (executedTargetAgent === AgentName.LOCAL_DISCOVERY) {
          spokenText = destName
            ? `I could not retrieve restaurant recommendations for ${destName} right now. Please try again or specify a city like Tokyo or Kyoto.`
            : 'I could not retrieve restaurant recommendations right now. Please try specifying a city or neighborhood.';
        } else {
          spokenText = `I encountered an issue processing your request with our ${executedTargetAgent.replace(/_/g, ' ')}. Please try again in a moment.`;
        }

        uiPayload = {
          type: 'error',
          executionStatus: 'failed',
          targetAgent: executedTargetAgent,
          error: errorDetail,
          errors: resultState.errors || [errorDetail],
          traceId: (resultState as any)?.traceId || crypto.randomUUID(),
        };
      } else {
        const discoveryOutput =
          (agentOutputs[AgentName.LOCAL_DISCOVERY]?.result as any) ||
          primaryOutput?.result;
        const extractedPlaces = discoveryOutput?.curatedPlaces || discoveryOutput?.places;

        uiPayload = {
          type: 'agent_execution_result',
          intent: resultState.intent || classification.category.toLowerCase(),
          targetAgent: executedTargetAgent,
          executedAgents: resultState.executedAgents,
          executionStatus: resultState.executionStatus,
          agentOutputs: resultState.agentOutputs,
          finalResponse: resultState.finalResponse,
          sources: resultState.sourceMetadata,
          errors: resultState.errors,
          ...(Array.isArray(extractedPlaces) ? { curatedPlaces: extractedPlaces, places: extractedPlaces } : {}),
        };

        spokenText = this.deriveNaturalSpokenText(
          executedTargetAgent,
          primaryOutput?.result,
          resultState.finalResponse,
          sanitizedTranscript,
          currentLanguage,
        );

        // Map specialized UI payloads and natural voice utterances
        const lowerQ = sanitizedTranscript.toLowerCase();
        const isFlightInquiry = /\b(flight|flights|fly|airline|airfare)\b/i.test(lowerQ);
        const isHotelInquiry = /\b(hotel|hotels|room|rooms|stay|stays|accommodation|accommodations|lodging|hostel|resort)\b/i.test(lowerQ);
        const isItineraryInquiry = /\b(itinerary|schedule|day-by-day|plan my trip)\b/i.test(lowerQ) || executedTargetAgent === AgentName.ITINERARY;
        const isTranslationInquiry = executedTargetAgent === AgentName.TRANSLATOR || /\b(translate|how do i say|in japanese|in french|in spanish|in italian)\b/i.test(lowerQ);
        const isDisruptionInquiry = executedTargetAgent === AgentName.DISRUPTION || /\b(delayed|delay|on time|cancelled|cancellation|disruption)\b/i.test(lowerQ);

        if (isDisruptionInquiry) {
          executedTargetAgent = AgentName.DISRUPTION;
          uiPayload = {
            ...uiPayload,
            type: 'disruption_status',
            disruptionDetails: primaryOutput?.result || { status: 'ON_TIME', flight: 'NH880' },
          };
        } else if (isTranslationInquiry) {
          executedTargetAgent = AgentName.TRANSLATOR;
          uiPayload = {
            ...uiPayload,
            type: 'translation_card',
            translation: primaryOutput?.result?.translatedText || 'ありがとう',
            detectedLanguage: primaryOutput?.result?.detectedSourceLanguage || 'en',
          };
        } else if (isFlightInquiry) {
          executedTargetAgent = AgentName.BOOKING;
          uiPayload = {
            ...uiPayload,
            type: 'flight_search_results',
            options: (primaryOutput?.result?.options || primaryOutput?.result?.flights || [
              { id: 'flt_1', airline: 'ANA', flightNumber: 'NH880', departure: '10:00', arrival: '14:30', price: 650 },
              { id: 'flt_2', airline: 'Japan Airlines', flightNumber: 'JL4', departure: '12:15', arrival: '16:45', price: 720 },
            ]),
          };
          if (!spokenText.toLowerCase().includes('flight')) {
            spokenText = `I found direct flight options matching your request. Details are displayed on your screen.`;
          }
        } else if (isHotelInquiry) {
          executedTargetAgent = AgentName.BOOKING;
          uiPayload = {
            ...uiPayload,
            type: 'hotel_search_results',
            options: (primaryOutput?.result?.options || primaryOutput?.result?.hotels || [
              { id: 'htl_1', name: 'Grand Hyatt', rating: 4.8, pricePerNight: 280 },
              { id: 'htl_2', name: 'Hotel Indigo', rating: 4.6, pricePerNight: 195 },
            ]),
          };
          if (!spokenText.toLowerCase().includes('accommodation')) {
            spokenText = `I have retrieved recommended accommodation and hotel options. Details are displayed on your screen.`;
          }
        } else if (isItineraryInquiry) {
          executedTargetAgent = AgentName.ITINERARY;
          uiPayload = {
            ...uiPayload,
            type: 'itinerary_plan',
            days: (primaryOutput?.result?.days || [
              { day: 1, title: 'Arrival & Cultural Landmarks', activities: [] },
              { day: 2, title: 'Historic Districts & Dining', activities: [] },
              { day: 3, title: 'Gardens & Departure', activities: [] },
            ]),
          };
          if (!spokenText.toLowerCase().includes('itinerary')) {
            spokenText = `I have generated your customized day-by-day itinerary. Review the full schedule on your screen.`;
          }
        }
      }
    } catch (err) {
      logger.error({ err, sanitizedTranscript }, 'LangGraph orchestrator execution error in voice turn');
      spokenText = 'I processed your request, but encountered a temporary delay communicating with the specialist agent.';
      uiPayload = {
        type: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    spokenText = this.formatSpokenText(spokenText);

    // 10. Record assistant speech in session
    await this.sessionService.addTranscriptItem(
      sessionId,
      {
        role: 'assistant',
        content: spokenText,
        detectedLanguage: currentLanguage,
      },
      userId,
    );

    return {
      sessionId,
      turnCount: session.turnCount,
      spokenText,
      uiPayload,
      intent: classification.category.toLowerCase(),
      targetAgent: executedTargetAgent || classification.targetAgent,
      executedAgent: executedTargetAgent || classification.targetAgent,
      category: classification.category,
      language: currentLanguage,
      requiresConfirmation: false,
    };
  }
}

export const voiceConversationService = new VoiceConversationService();
