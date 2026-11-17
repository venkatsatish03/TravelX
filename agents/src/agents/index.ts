/**
 * Specialized Agents package and central bootstrap registration for JOURNEY AI Engine in TypeScript.
 */

import { AgentName, TravelIntent } from '../config/constants.js';
import { AgentRegistry, agentRegistry } from '../orchestration/registry.js';
import { SpecialistAgentAdapter } from './specialist-adapter.js';

// Specialist Agents (Agents 1-7)
import { tripPlannerAgent } from './trip-planner/trip-planner.agent.js';
import { destinationAgent } from './destination-agent/destination.agent.js';
import { bookingAgent } from './booking-agent/booking.agent.js';
import { itineraryAgent } from './itinerary-agent/itinerary.agent.js';
import { budgetAgent } from './budget-agent/budget.agent.js';
import { discoveryAgent } from './local-discovery-agent/discovery.agent.js';
import { localGuideAgent } from './travel-companion-agent/local-guide.agent.js';

// Enterprise Platform Agents (Agents 8-13)
import { SafetyAgent } from './safety-agent/agent.js';
import { TranslatorAgent } from './translator-agent/agent.js';
import { DisruptionAgent } from './disruption-agent/agent.js';
import { ProblemSolverAgent } from './problem-solver-agent/agent.js';
import { PersonalizationAgent } from './personalization-agent/agent.js';
import { VoiceAgent } from './voice-agent/agent.js';

// Exports for all agents
export * from './trip-planner/index.js';
export { DestinationAgent, destinationAgent } from './destination-agent/destination.agent.js';
export { BookingAgent, bookingAgent } from './booking-agent/booking.agent.js';
export { ItineraryAgent, itineraryAgent } from './itinerary-agent/itinerary.agent.js';
export { BudgetAgent, budgetAgent } from './budget-agent/budget.agent.js';
export { DiscoveryAgent as LocalDiscoveryAgent, DiscoveryAgent, discoveryAgent } from './local-discovery-agent/discovery.agent.js';
export { LocalGuideAgent, localGuideAgent } from './travel-companion-agent/local-guide.agent.js';
export * from './safety-agent/agent.js';
export * from './translator-agent/agent.js';
export * from './disruption-agent/index.js';
export * from './problem-solver-agent/agent.js';
export * from './personalization-agent/agent.js';
export * from './voice-agent/index.js';
export * from './specialist-adapter.js';

export function registerDefaultAgents(registry: AgentRegistry = agentRegistry): void {
  // Agent 1: Trip Planner
  registry.register(
    new SpecialistAgentAdapter(
      tripPlannerAgent,
      AgentName.TRIP_PLANNER,
      'Synthesizes comprehensive multi-day travel proposals balancing budget caps, flight/hotel/activity curation, and approval gates.',
      [TravelIntent.TRIP_PLANNING, 'trip_planning', 'plan_trip', 'vacation_plan', 'itinerary_proposal'],
    ),
  );

  // Agent 2: Destination Discovery
  registry.register(
    new SpecialistAgentAdapter(
      destinationAgent,
      AgentName.DESTINATION,
      'Explores destinations, evaluates live weather forecasts, seasonality, and safety advisories for travel planning.',
      [TravelIntent.DESTINATION_DISCOVERY, 'destination_discovery', 'explore_destination', 'weather_forecast', 'attraction_discovery'],
    ),
  );

  // Agent 3: Booking
  registry.register(
    new SpecialistAgentAdapter(
      bookingAgent,
      AgentName.BOOKING,
      'Executes and verifies bookings for flights, hotels, and activities with explicit approval gates and zero fake inventory.',
      [TravelIntent.BOOKING_RESERVATION, 'booking_reservation', 'book_flight', 'book_hotel', 'book_activity'],
    ),
  );

  // Agent 4: Itinerary Management
  registry.register(
    new SpecialistAgentAdapter(
      itineraryAgent,
      AgentName.ITINERARY,
      'Constructs day-by-day chronological itineraries with realistic transit buffers, opening hours, and geographic clustering.',
      [TravelIntent.ITINERARY_MANAGEMENT, 'itinerary_management', 'optimize_itinerary', 'reorder_schedule'],
    ),
  );

  // Agent 5: Budget and Expense
  registry.register(
    new SpecialistAgentAdapter(
      budgetAgent,
      AgentName.BUDGET,
      'Monitors travel expenditure against allocated budget caps, tracks multi-currency conversions, and warns of financial overruns.',
      [TravelIntent.BUDGET_EXPENSE, 'budget_expense', 'track_spending', 'currency_breakdown', 'budget_cap_check'],
    ),
  );

  // Agent 6: Local Discovery
  registry.register(
    new SpecialistAgentAdapter(
      discoveryAgent,
      AgentName.LOCAL_DISCOVERY,
      'Discovers authentic off-the-beaten-path hidden gems, curated culinary spots, and neighborhood cultural experiences.',
      [TravelIntent.LOCAL_DISCOVERY, 'local_discovery', 'hidden_gems', 'cultural_spots', 'local_events'],
    ),
  );

  // Agent 7: Travel Companion / Local Guide
  registry.register(
    new SpecialistAgentAdapter(
      localGuideAgent,
      AgentName.TRAVEL_COMPANION,
      'Serves as real-time local companion for navigation, transit rules, cultural etiquette, tipping norms, and localized advice.',
      [TravelIntent.LOCAL_GUIDE, 'local_guide', 'companion_chat', 'tipping_rules', 'local_transit_rules'],
    ),
  );

  // Agent 8: Safety
  registry.register(new SafetyAgent());

  // Agent 9: Translator
  registry.register(new TranslatorAgent());

  // Agent 10: Travel Disruption
  registry.register(new DisruptionAgent());

  // Agent 11: Travel Problem Solver
  registry.register(new ProblemSolverAgent());

  // Agent 12: Personalization
  registry.register(new PersonalizationAgent());

  // Agent 13: Voice
  registry.register(new VoiceAgent());
}

// Auto-register foundational agents
registerDefaultAgents(agentRegistry);
