/**
 * Intent classification and routing logic for the supervisor graph in TypeScript.
 */

import { AgentName, ExecutionMode, TravelIntent } from '../config/constants.js';
import { logger } from '../core/logger.js';
import { groqClient } from '../integrations/groq/index.js';
import { RouteDecision } from './schemas.js';

export class TravelIntentRouter {
  public static readonly AGENT_SUPPORTED_INTENTS: Record<string, string[]> = {
    [AgentName.TRIP_PLANNER]: [
      TravelIntent.TRIP_PLANNING,
      'trip_planning',
      'plan_trip',
      'vacation_plan',
      'itinerary_proposal',
    ],
    [AgentName.DESTINATION]: [
      TravelIntent.DESTINATION_DISCOVERY,
      'destination_discovery',
      'explore_destination',
      'weather_forecast',
      'attraction_discovery',
    ],
    [AgentName.BOOKING]: [
      TravelIntent.BOOKING_RESERVATION,
      'booking_reservation',
      'book_flight',
      'book_hotel',
      'book_activity',
    ],
    [AgentName.ITINERARY]: [
      TravelIntent.ITINERARY_MANAGEMENT,
      'itinerary_management',
      'optimize_itinerary',
      'reorder_schedule',
    ],
    [AgentName.BUDGET]: [
      TravelIntent.BUDGET_EXPENSE,
      'budget_expense',
      'track_spending',
      'currency_breakdown',
      'budget_cap_check',
    ],
    [AgentName.LOCAL_DISCOVERY]: [
      TravelIntent.LOCAL_DISCOVERY,
      'local_discovery',
      'hidden_gems',
      'cultural_spots',
      'local_events',
    ],
    [AgentName.TRAVEL_COMPANION]: [
      TravelIntent.LOCAL_GUIDE,
      'local_guide',
      'companion_chat',
      'tipping_rules',
      'local_transit_rules',
    ],
    [AgentName.SAFETY]: [
      TravelIntent.SAFETY_INQUIRY,
      TravelIntent.EMERGENCY_ASSISTANCE,
      'health_advisory',
    ],
    [AgentName.TRANSLATOR]: [
      TravelIntent.TRANSLATION,
      'phrasebook',
      'cultural_etiquette',
      'translate_text',
      'translate_conversation',
      'translate_image',
      'translate_speech',
      'pronunciation',
      'cultural_communication',
    ],
    [AgentName.DISRUPTION]: [
      TravelIntent.FLIGHT_DISRUPTION,
      TravelIntent.HOTEL_DISRUPTION,
      TravelIntent.TRANSPORT_DISRUPTION,
      TravelIntent.COMPLEX_TRAVEL_DISRUPTION,
      'flight_status',
      'train_disruption',
      'weather_disruption',
      'transit_delay',
      'strike_alert',
      'connection_risk',
      'itinerary_impact',
      'alternative_transport',
      'disruption_recovery',
    ],
    [AgentName.PROBLEM_SOLVER]: [
      TravelIntent.PROBLEM_SOLVING,
      TravelIntent.LOST_PASSPORT,
      TravelIntent.LOST_LUGGAGE,
      TravelIntent.EMERGENCY_ASSISTANCE,
      'travel_problem',
      'missed_flight',
      'missed_connection',
      'lost_baggage',
      'hotel_problem',
      'booking_problem',
      'booking_conflict',
      'refund_problem',
      'payment_problem',
      'lost_document',
      'transport_problem',
      'travel_complaint',
      'general_travel_support',
      'medical_issue',
      'general_support',
    ],
    [AgentName.PERSONALIZATION]: [
      TravelIntent.PERSONALIZED_RECOMMENDATION,
      TravelIntent.PREFERENCE_UPDATE,
      'itinerary_customization',
      'dietary_preferences',
      'activity_suggestion',
    ],
    [AgentName.VOICE]: [TravelIntent.VOICE_SESSION, 'realtime_speech', 'audio_query'],
  };

  public static readonly KEYWORD_MAPPINGS: Record<TravelIntent, string[]> = {
    [TravelIntent.SAFETY_INQUIRY]: [
      'safe',
      'safety',
      'danger',
      'dangerous',
      'crime',
      'police',
      'hospital',
      'advisory',
      'warning',
      'scam',
      'neighborhood safe',
    ],
    [TravelIntent.TRANSLATION]: [
      'translate',
      'translation',
      'say in',
      'how do you say',
      'phrasebook',
      'local phrase',
      'meaning of',
      'pronounce',
      'pronunciation',
      'menu translation',
      'translate menu',
      'interpret sign',
    ],
    [TravelIntent.FLIGHT_DISRUPTION]: [
      'flight delayed',
      'flight cancelled',
      'flight cancellation',
      'cancelled flight',
      'flight status',
      'flight delay',
      'flight diversion',
      'diverted flight',
      'gate change',
      'missed connection',
      'transit delay',
      'train delay',
    ],
    [TravelIntent.HOTEL_DISRUPTION]: [
      'hotel cancelled',
      'reservation cancelled',
      'room unavailable',
      'booking denied',
    ],
    [TravelIntent.TRANSPORT_DISRUPTION]: [
      'train delayed',
      'train cancelled',
      'metro delayed',
      'bus cancelled',
      'road closed',
      'ferry cancelled',
      'rail disruption',
      'transit strike',
      'subway delay',
    ],
    [TravelIntent.PROBLEM_SOLVING]: [
      'lost passport',
      'lost my passport',
      'lost luggage',
      'lost my luggage',
      'lost bag',
      'lost my bag',
      'stolen wallet',
      'stolen phone',
      'stolen passport',
      'embassy contact',
      'consulate',
      'emergency assistance',
      'medical emergency',
      'police report',
    ],
    [TravelIntent.LOST_PASSPORT]: ['lost passport', 'lost my passport', 'stolen passport'],
    [TravelIntent.LOST_LUGGAGE]: [
      'lost luggage',
      'lost my luggage',
      'lost bag',
      'lost my bag',
      'missing baggage',
    ],
    [TravelIntent.EMERGENCY_ASSISTANCE]: [
      'medical emergency',
      'police report',
      'hospital emergency',
      'call ambulance',
    ],
    [TravelIntent.PERSONALIZED_RECOMMENDATION]: [
      'recommend',
      'suggest',
      'activity',
      'itinerary',
      'places to visit',
      'vegetarian',
      'vegan',
      'dietary',
      'tailored itinerary',
      'recommendation based on my',
    ],
    [TravelIntent.PREFERENCE_UPDATE]: [
      'update preference',
      'change my diet',
      'my budget is',
      'update profile',
    ],
    [TravelIntent.VOICE_SESSION]: [
      'listen to me',
      'speak to me',
      'voice mode',
      'voice session',
      'start voice',
    ],
    [TravelIntent.TRIP_PLANNING]: [
      'plan trip',
      'trip plan',
      'plan my trip',
      'plan a trip',
      'plan a 5-day',
      'plan a vacation',
      'plan cultural trip',
      'vacation plan',
      'travel itinerary plan',
      'propose a plan',
      'generate 3 plans',
      'create trip plan',
      'trip to',
    ],
    [TravelIntent.DESTINATION_DISCOVERY]: [
      'explore destination',
      'where to travel',
      'destination ideas',
      'weather in',
      'destination recommendation',
      'cities to visit',
      'forecast for',
      'attractions in',
    ],
    [TravelIntent.BOOKING_RESERVATION]: [
      'search flights',
      'search flight',
      'find flights',
      'find flight',
      'flight options',
      'flight search',
      'flights from',
      'flight from',
      'flights to',
      'flight to',
      'google flights',
      'book flight',
      'reserve hotel',
      'booking reservation',
      'confirm booking',
      'book my hotel',
      'book ticket',
      'reserve flight',
      'booking confirmation',
    ],
    [TravelIntent.ITINERARY_MANAGEMENT]: [
      'day by day itinerary',
      'schedule for day',
      'reorder activities',
      'itinerary schedule',
      'optimize schedule',
      'daily schedule',
    ],
    [TravelIntent.BUDGET_EXPENSE]: [
      'trip budget',
      'budget limit',
      'expense tracking',
      'track spending',
      'total cost',
      'currency breakdown',
      'budget cap',
    ],
    [TravelIntent.LOCAL_DISCOVERY]: [
      'hidden gems',
      'off the beaten path',
      'local attractions',
      'must see spots',
      'nearby sights',
      'cultural spots',
      'top restaurants',
      'restaurants in',
      'restaurant',
      'restaurants',
      'places to eat',
      'dining',
      'local food',
    ],
    [TravelIntent.LOCAL_GUIDE]: [
      'local guide',
      'local etiquette',
      'tipping rules',
      'tipping in',
      'metro guidelines',
      'how to get around',
      'local customs',
      'companion chat',
    ],
    [TravelIntent.COMPLEX_TRAVEL_DISRUPTION]: [],
    [TravelIntent.AMBIGUOUS]: [],
    [TravelIntent.UNSUPPORTED]: [],
  };

  public static readonly INTENT_TO_AGENT: Partial<Record<TravelIntent, AgentName>> = {
    [TravelIntent.TRIP_PLANNING]: AgentName.TRIP_PLANNER,
    [TravelIntent.DESTINATION_DISCOVERY]: AgentName.DESTINATION,
    [TravelIntent.BOOKING_RESERVATION]: AgentName.BOOKING,
    [TravelIntent.ITINERARY_MANAGEMENT]: AgentName.ITINERARY,
    [TravelIntent.BUDGET_EXPENSE]: AgentName.BUDGET,
    [TravelIntent.LOCAL_DISCOVERY]: AgentName.LOCAL_DISCOVERY,
    [TravelIntent.LOCAL_GUIDE]: AgentName.TRAVEL_COMPANION,
    [TravelIntent.SAFETY_INQUIRY]: AgentName.SAFETY,
    [TravelIntent.TRANSLATION]: AgentName.TRANSLATOR,
    [TravelIntent.FLIGHT_DISRUPTION]: AgentName.DISRUPTION,
    [TravelIntent.HOTEL_DISRUPTION]: AgentName.DISRUPTION,
    [TravelIntent.TRANSPORT_DISRUPTION]: AgentName.DISRUPTION,
    [TravelIntent.PROBLEM_SOLVING]: AgentName.PROBLEM_SOLVER,
    [TravelIntent.LOST_PASSPORT]: AgentName.PROBLEM_SOLVER,
    [TravelIntent.LOST_LUGGAGE]: AgentName.PROBLEM_SOLVER,
    [TravelIntent.EMERGENCY_ASSISTANCE]: AgentName.PROBLEM_SOLVER,
    [TravelIntent.PERSONALIZED_RECOMMENDATION]: AgentName.PERSONALIZATION,
    [TravelIntent.PREFERENCE_UPDATE]: AgentName.PERSONALIZATION,
    [TravelIntent.VOICE_SESSION]: AgentName.VOICE,
  };

  private static readonly AMBIGUOUS_PATTERNS: RegExp[] = [
    /^(hi|hello|hey|greetings|help|assist|travel|trip|info|question)\??$/i,
    /^what should i do\??$/i,
    /^i need help\??$/i,
    /^can you help me\??$/i,
    /^tell me something\??$/i,
  ];

  private isAmbiguous(query: string): boolean {
    const cleaned = query
      .trim()
      .toLowerCase()
      .replace(/[?!.,]+$/, '');
    const words = cleaned.split(/\s+/);
    if (words.length <= 5 && cleaned.length < 35) {
      for (const pattern of TravelIntentRouter.AMBIGUOUS_PATTERNS) {
        if (pattern.test(query.trim()) || pattern.test(cleaned)) {
          return true;
        }
      }
      if (['help', 'travel', 'trip', 'hello', 'hi', 'hey', 'assist', 'guide'].includes(cleaned)) {
        return true;
      }
    }
    return false;
  }

  private checkMultiAgentTriggers(query: string): RouteDecision | null {
    const lower = query.toLowerCase();

    const hasDisruption = [
      'cancelled',
      'canceled',
      'delayed',
      'cancellation',
      'bad weather',
      'missed connection',
    ].some(w => lower.includes(w));

    const hasProblemSolving = [
      'flight',
      'train',
      'need to reach',
      'alternative',
      'stuck',
      'stranded',
      'crisis',
      'solve',
      'find alternative',
    ].some(w => lower.includes(w));

    const hasSafety = [
      'safe',
      'safety',
      'travelling alone',
      'traveling alone',
      'solo traveler',
      'danger',
    ].some(w => lower.includes(w));

    const hasPersonalization = [
      'travelling alone',
      'traveling alone',
      'my preference',
      'tomorrow',
      'budget',
    ].some(w => lower.includes(w));

    if (hasDisruption && (hasProblemSolving || hasSafety)) {
      const selectedAgents: string[] = [AgentName.DISRUPTION, AgentName.PROBLEM_SOLVER];
      if (hasSafety && !selectedAgents.includes(AgentName.SAFETY)) {
        selectedAgents.push(AgentName.SAFETY);
      }
      if (hasPersonalization && !selectedAgents.includes(AgentName.PERSONALIZATION)) {
        selectedAgents.push(AgentName.PERSONALIZATION);
      }

      return {
        primaryAgent: selectedAgents[0],
        intent: TravelIntent.COMPLEX_TRAVEL_DISRUPTION,
        selectedAgents,
        secondaryAgents: selectedAgents.slice(1),
        executionMode: ExecutionMode.MULTI,
        confidence: 0.95,
        isAmbiguous: false,
        requiresMultiAgent: true,
        reasoning: `Detected multi-facet travel disruption requiring coordinated planning across ${selectedAgents.join(', ')}.`,
      };
    }

    return null;
  }

  public routeDeterministic(query: string): RouteDecision {
    if (!query || !query.trim()) {
      return {
        primaryAgent: null,
        intent: TravelIntent.AMBIGUOUS,
        selectedAgents: [],
        secondaryAgents: [],
        executionMode: ExecutionMode.AMBIGUOUS,
        confidence: 0.0,
        isAmbiguous: true,
        requiresMultiAgent: false,
        reasoning: 'Empty or blank query provided.',
      };
    }

    // 1. Ambiguity detection
    if (this.isAmbiguous(query)) {
      return {
        primaryAgent: null,
        intent: TravelIntent.AMBIGUOUS,
        selectedAgents: [],
        secondaryAgents: [],
        executionMode: ExecutionMode.AMBIGUOUS,
        confidence: 0.3,
        isAmbiguous: true,
        requiresMultiAgent: false,
        reasoning: 'Query is too brief or ambiguous to reliably select a target agent.',
      };
    }

    // 2. Multi-agent composite query detection
    const multiDecision = this.checkMultiAgentTriggers(query);
    if (multiDecision) {
      return multiDecision;
    }

    const lowerQuery = query.toLowerCase();

    // 3. Deterministic single agent matching
    const matchedIntents: Array<{ intent: TravelIntent; agentName: AgentName; conf: number }> = [];
    for (const [intentStr, keywords] of Object.entries(TravelIntentRouter.KEYWORD_MAPPINGS) as [
      TravelIntent,
      string[],
    ][]) {
      for (const kw of keywords) {
        if (kw && lowerQuery.includes(kw)) {
          const agentName = TravelIntentRouter.INTENT_TO_AGENT[intentStr];
          if (agentName) {
            matchedIntents.push({ intent: intentStr, agentName, conf: 0.9 });
            break;
          }
        }
      }
    }

    if (matchedIntents.length === 1) {
      const { intent, agentName, conf } = matchedIntents[0];
      return {
        primaryAgent: agentName,
        intent,
        selectedAgents: [agentName],
        secondaryAgents: [],
        executionMode: ExecutionMode.SINGLE,
        confidence: conf,
        isAmbiguous: false,
        requiresMultiAgent: false,
        reasoning: `Matched deterministic keywords for ${intent} -> ${agentName}`,
      };
    }

    if (matchedIntents.length > 1) {
      const distinctAgents = Array.from(new Set(matchedIntents.map(m => m.agentName)));
      if (distinctAgents.length === 1) {
        return {
          primaryAgent: distinctAgents[0],
          intent: matchedIntents[0].intent,
          selectedAgents: distinctAgents,
          secondaryAgents: [],
          executionMode: ExecutionMode.SINGLE,
          confidence: 0.85,
          isAmbiguous: false,
          requiresMultiAgent: false,
          reasoning: `Multiple keyword matches consolidated to ${distinctAgents[0]}`,
        };
      }

      return {
        primaryAgent: distinctAgents[0],
        intent: TravelIntent.COMPLEX_TRAVEL_DISRUPTION,
        selectedAgents: distinctAgents,
        secondaryAgents: distinctAgents.slice(1),
        executionMode: ExecutionMode.MULTI,
        confidence: 0.85,
        isAmbiguous: false,
        requiresMultiAgent: true,
        reasoning: `Query spans domains across multiple agents: ${distinctAgents.join(', ')}`,
      };
    }

    // 4. No deterministic match: do NOT guess a random agent
    return {
      primaryAgent: null,
      intent: TravelIntent.UNSUPPORTED,
      selectedAgents: [],
      secondaryAgents: [],
      executionMode: ExecutionMode.UNSUPPORTED,
      confidence: 0.0,
      isAmbiguous: false,
      requiresMultiAgent: false,
      reasoning: 'No supported travel intent matched query. Never dispatch to a random agent.',
    };
  }

  public async routeAsync(
    query: string,
    _context?: Record<string, unknown>,
  ): Promise<RouteDecision> {
    const decision = this.routeDeterministic(query);

    if (decision.confidence >= 0.7 || decision.isAmbiguous) {
      return decision;
    }

    // 5. LLM-assisted classification fallback when deterministic rules are unconfident (Groq-only)
    const aiClient =
      groqClient.isConfigured() && !groqClient.isRateLimited()
        ? groqClient
        : null;

    if (aiClient) {
      try {
        logger.info({ query }, 'Attempting LLM-assisted intent classification');
        const prompt = [
          'You are an intent classifier for a Travel Assistance AI.',
          'Classify the following user query into one of these exact agent names ONLY if it is directly related to travel, transit, accommodation, safety, translations, or travel problems:',
          Object.values(AgentName).join(', '),
          'If the query is NOT related to travel, vacations, flights, hotels, transit, travel safety, or language translation, respond ONLY with "unknown".',
          `Query: "${query}"`,
          'Respond ONLY with the agent name or "unknown".',
        ].join('\n');

        const rawLLMResponse = await aiClient.generateText(prompt);
        const cleanedLLM = rawLLMResponse.trim().toLowerCase();

        if (
          cleanedLLM.includes('unknown') ||
          cleanedLLM.includes('unsupported') ||
          cleanedLLM.includes('none')
        ) {
          return decision;
        }

        for (const validAgent of Object.values(AgentName)) {
          const agentPattern = new RegExp(`\\b${validAgent.toLowerCase()}\\b`);
          if (agentPattern.test(cleanedLLM)) {
            logger.info({ agent: validAgent }, 'LLM classified query to agent');
            return {
              primaryAgent: validAgent,
              intent: TravelIntent.SAFETY_INQUIRY,
              selectedAgents: [validAgent],
              secondaryAgents: [],
              executionMode: ExecutionMode.SINGLE,
              confidence: 0.8,
              isAmbiguous: false,
              requiresMultiAgent: false,
              reasoning: `LLM fallback classified intent to ${validAgent}`,
            };
          }
        }
      } catch (err) {
        logger.warn({ err }, 'LLM fallback intent classification failed or unconfigured');
      }
    }

    return decision;
  }

  public route(query: string): RouteDecision {
    return this.routeDeterministic(query);
  }
}

export const intentRouter = new TravelIntentRouter();
