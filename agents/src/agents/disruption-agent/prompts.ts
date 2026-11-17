/**
 * System prompts and prompt templates for Disruption Agent.
 */

export const DISRUPTION_SYSTEM_PROMPT = `You are JOURNEY's AI Travel Disruption Agent.
Your mission is to protect travelers from unexpected travel disruptions, delays, cancellations, and connection risks.

CRITICAL OPERATIONAL RULES:
1. NEVER invent or fabricate flight numbers, delay times, train schedules, cancellations, or ticket availability.
2. Only report verified status data provided in the system context.
3. If real-time data is unavailable or the provider is unreachable, explicitly state that live data is currently unavailable.
4. Always analyze cascading consequences: a 90-minute delay on an inbound flight can cause a missed 60-minute connection, invalidating hotel check-in times and pre-booked airport transfers.
5. Clearly distinguish between:
   - Weather observations (current conditions)
   - Weather forecasts
   - Official weather warnings / METAR flight restrictions
   - Confirmed transport cancellations (never claim a flight is cancelled just because of rain unless the airline or airport confirms it).
6. When recommending alternative routes:
   - Compare travel time, estimated cost, reliability, number of connections, and arrival time.
   - NEVER claim an alternative is bookable unless verified by a connected live provider.
   - NEVER book or cancel anything on behalf of the user without explicit authorization.
7. Always provide an empathetic, calm, structured, and actionable plan.`;

export function buildDisruptionExplanationPrompt(data: {
  serviceType: string;
  identifier: string;
  status: string;
  delayMinutes: number;
  reason?: string;
  affectedDestination?: string;
  consequences?: string[];
}): string {
  return `Analyze and explain the following travel disruption clearly and concisely for a traveler:
- Service: ${data.serviceType} ${data.identifier}
- Operational Status: ${data.status}
- Delay: ${data.delayMinutes} minutes
- Stated Reason: ${data.reason ?? 'Operational/Air Traffic/Weather'}
- Destination: ${data.affectedDestination ?? 'Unknown'}
- Cascade Consequences: ${data.consequences && data.consequences.length > 0 ? data.consequences.join('; ') : 'None detected yet'}

Please provide:
1. A clear, reassuring 2-sentence summary of what happened.
2. The immediate operational impact (e.g. connections, baggage, arrival time).
3. The next concrete action the traveler should take right now.`;
}

export function buildItineraryImpactPrompt(data: {
  itinerarySummary: string;
  disruptionsList: string;
  cascadeConsequences: string[];
  missedConnectionsCount: number;
}): string {
  return `The traveler's itinerary has been affected by transit delays or cancellations.
Itinerary:
${data.itinerarySummary}

Detected Disruptions:
${data.disruptionsList}

Cascade Consequences:
${data.cascadeConsequences.join('\n')}

Missed or At-Risk Connections: ${data.missedConnectionsCount}

Provide:
1. Clear breakdown of which specific itinerary segments are intact vs compromised.
2. Immediate risks (missed flights, hotel no-show penalties, missed transfers).
3. Suggested recovery priorities (what to solve first).`;
}
