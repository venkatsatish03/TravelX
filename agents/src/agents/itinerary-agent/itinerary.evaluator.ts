import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { ItineraryAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { IPlace } from '../../data/models/place.types.js';

export interface ItineraryValidationContext {
  placesCatalog?: IPlace[];
  expectedBookings?: string[];
  expectedFixedEvents?: string[];
}

export class ItineraryDomainValidator implements DomainValidator<ItineraryAgentResult> {
  public readonly validatorName = 'ItineraryDomainValidator';
  private placesCatalog: Map<string, IPlace>;

  constructor(places: IPlace[] = []) {
    this.placesCatalog = new Map(places.map((p) => [p.placeId, p]));
  }

  public updatePlacesCatalog(places: IPlace[]): void {
    this.placesCatalog = new Map(places.map((p) => [p.placeId, p]));
  }

  public async validate(
    candidate: ItineraryAgentResult,
    request: AgentRequest
  ): Promise<IDeficiency[]> {
    const deficiencies: IDeficiency[] = [];
    const tripContext = request.relevantTripContext ?? {};
    const eventCriticality = tripContext.eventCriticality;

    let hasFixedEvent = false;

    // Loop through days
    for (const day of candidate.days) {
      // 1. Density Check: Max 5 activities per day
      if (day.activities.length > 5) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Day ${day.dayNumber} has ${day.activities.length} activities, exceeding the maximum comfortable pacing limit of 5 activities per day.`,
          fieldPath: `days[dayNumber=${day.dayNumber}].activities`,
          severity: 'WARNING'
        });
      }

      // Check each activity
      for (let i = 0; i < day.activities.length; i++) {
        const act = day.activities[i];
        if (!act) continue;

        if (act.isFixedEvent) hasFixedEvent = true;

        const startMins = this.parseTimeToMinutes(act.timeSlot.startTime);
        const endMins = this.parseTimeToMinutes(act.timeSlot.endTime);

        // Verify slot duration matches durationMinutes and check cross-midnight bounds
        if (endMins <= startMins) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `CROSS-MIDNIGHT UNSUPPORTED: Activity '${act.name}' on Day ${day.dayNumber} has endTime '${act.timeSlot.endTime}' <= startTime '${act.timeSlot.startTime}'. Activities spanning past 23:59 are not supported within a single calendar day plan and must be segmented across day boundaries.`,
            fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].timeSlot`,
            severity: 'BLOCKING'
          });
        } else if (endMins - startMins !== act.durationMinutes) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `Activity '${act.name}' durationMinutes (${act.durationMinutes}) does not match timeSlot span (${endMins - startMins} mins).`,
            fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].durationMinutes`,
            severity: 'WARNING'
          });
        }

        // Mobility / Accessibility validation (SRS non-negotiable requirement)
        const mobilityNeeds = tripContext.constraints?.mobilityNeeds ?? [];
        if (mobilityNeeds.includes('WHEELCHAIR_ACCESSIBLE')) {
          const place = this.placesCatalog.get(act.placeId);
          if (!place || !place.accessibilityFeatures) {
            // Missing or unknown accessibility information must not be interpreted as accessible!
            deficiencies.push({
              category: 'CONSTRAINT',
              description: `ACCESSIBILITY UNCERTAIN: Place metadata for '${act.name}' (${act.placeId}) is missing accessibility records. Cannot verify WHEELCHAIR_ACCESSIBLE compliance.`,
              fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].accessibilityFeatures`,
              severity: act.isFixedEvent || act.isLockedBooking ? 'WARNING' : 'BLOCKING'
            });
          } else if (place.accessibilityFeatures.length === 0 || !place.accessibilityFeatures.includes('WHEELCHAIR_ACCESSIBLE')) {
            if (act.isFixedEvent || act.isLockedBooking) {
              // Fixed event or locked booking has accessibility conflict: MUST NOT silently drop!
              deficiencies.push({
                category: 'CONSTRAINT',
                description: `CRITICAL ACCESSIBILITY CONFLICT: Mandatory fixed event / booking '${act.name}' (${act.placeId}) lacks WHEELCHAIR_ACCESSIBLE feature (features: [${place.accessibilityFeatures.join(', ')}]). Fixed event cannot be removed; on-site assistance must be requested.`,
                fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].accessibilityFeatures`,
                severity: 'WARNING'
              });
            } else {
              // Flexible venue lacks wheelchair accessibility: BLOCKING!
              deficiencies.push({
                category: 'CONSTRAINT',
                description: `ACCESSIBILITY VIOLATION: Venue '${act.name}' (${act.placeId}) does not support WHEELCHAIR_ACCESSIBLE (features: [${place.accessibilityFeatures.join(', ')}]). Traveler mobility constraints strictly require wheelchair accessibility.`,
                fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].accessibilityFeatures`,
                severity: 'BLOCKING'
              });
            }
          }
        }

        // Operating hours check
        const place = this.placesCatalog.get(act.placeId);
        if (place && place.openingHours) {
          const openMins = this.parseTimeToMinutes(place.openingHours.openTime);
          const closeMins = this.parseTimeToMinutes(place.openingHours.closeTime);

          // Standard non-24h places
          if (!(place.openingHours.openTime === '00:00' && place.openingHours.closeTime === '23:59')) {
            if (startMins < openMins || endMins > closeMins) {
              deficiencies.push({
                category: 'CONSTRAINT',
                description: `Activity '${act.name}' scheduled between ${act.timeSlot.startTime}-${act.timeSlot.endTime} falls outside place operating hours (${place.openingHours.openTime}-${place.openingHours.closeTime}).`,
                fieldPath: `days[${day.dayNumber}].activities[${act.activityId}].timeSlot`,
                severity: 'BLOCKING'
              });
            }
          }

          // Check daysOpen if date is parseable (skip for fixed external appointments like visa interview)
          if (!act.isFixedEvent && day.date && place.openingHours.daysOpen.length > 0) {
            const dateObj = new Date(day.date);
            if (!isNaN(dateObj.getTime())) {
              const dayOfWeek = dateObj.getDay();
              if (!place.openingHours.daysOpen.includes(dayOfWeek)) {
                deficiencies.push({
                  category: 'CONSTRAINT',
                  description: `Place '${place.name}' is closed on day of week ${dayOfWeek} (${day.date}). Allowed daysOpen: [${place.openingHours.daysOpen.join(', ')}].`,
                  fieldPath: `days[${day.dayNumber}].activities[${act.activityId}]`,
                  severity: 'BLOCKING'
                });
              }
            }
          }
        }

        // Check chronological overlap with NEXT activity
        if (i < day.activities.length - 1) {
          const nextAct = day.activities[i + 1];
          if (nextAct) {
            const nextStartMins = this.parseTimeToMinutes(nextAct.timeSlot.startTime);

            if (nextStartMins < endMins) {
              deficiencies.push({
                category: 'LOGICAL',
                description: `Time slot conflict on Day ${day.dayNumber}: '${act.name}' ends at ${act.timeSlot.endTime}, but next activity '${nextAct.name}' begins earlier at ${nextAct.timeSlot.startTime}. Overlapping activities are not permitted.`,
                fieldPath: `days[${day.dayNumber}].activities[${act.activityId}]`,
                severity: 'BLOCKING'
              });
            }

            // Check transit gap between consecutive activities
            const gapMinutes = nextStartMins - endMins;
            const leg = day.routeLegs.find((l) => l.order === i + 1) ?? day.routeLegs[i];
            if (leg) {
              if (gapMinutes < leg.estimatedDurationMinutes) {
                deficiencies.push({
                  category: 'CONSTRAINT',
                  description: `Insufficient transit time between '${act.name}' and '${nextAct.name}' on Day ${day.dayNumber}. Gap is ${gapMinutes} min, but route leg (${leg.mode}) requires at least ${leg.estimatedDurationMinutes} min.`,
                  fieldPath: `days[${day.dayNumber}].routeLegs[${leg.legId}]`,
                  severity: 'BLOCKING'
                });
              }
            }
          }
        }
      }

      // Check critical event buffer requirements (e.g. Visa Interview)
      if (eventCriticality && eventCriticality.eventType === 'VISA_INTERVIEW') {
        const minBuffer = eventCriticality.minimumArrivalBufferMinutes ?? 120;
        const interviewAct = day.activities.find((a) => a.isFixedEvent || a.name.toLowerCase().includes('visa') || a.name.toLowerCase().includes('consul'));

        if (interviewAct) {
          const interviewStartMins = this.parseTimeToMinutes(interviewAct.timeSlot.startTime);

          // Find preceding activity on that day, if any
          const actIndex = day.activities.indexOf(interviewAct);
          if (actIndex > 0) {
            const priorAct = day.activities[actIndex - 1];
            if (priorAct) {
              const priorEndMins = this.parseTimeToMinutes(priorAct.timeSlot.endTime);
              const availableBuffer = interviewStartMins - priorEndMins;

              // Preceding activity must leave adequate buffer before interview
              if (availableBuffer < 90) { // High bar: at least 90-120 min buffer for consular entry
                deficiencies.push({
                  category: 'CONSTRAINT',
                  description: `CRITICAL BUFFER DEFICIT: Preceding activity '${priorAct.name}' ends at ${priorAct.timeSlot.endTime}, leaving only ${availableBuffer} min before '${interviewAct.name}' (${interviewAct.timeSlot.startTime}). Visa interviews require at least ${minBuffer} min arrival buffer.`,
                  fieldPath: `days[${day.dayNumber}].activities[${interviewAct.activityId}]`,
                  severity: 'BLOCKING'
                });
              }
            }
          }
        }
      }
    }

    // Preservation check for fixed event if requested
    if (eventCriticality && !hasFixedEvent) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `CRITICAL OMISSION: Required fixed event '${eventCriticality.eventType}' was not scheduled in the generated itinerary! Fixed events cannot be silently omitted.`,
        fieldPath: 'days',
        severity: 'BLOCKING'
      });
    }

    return deficiencies;
  }

  private parseTimeToMinutes(timeStr?: string): number {
    if (!timeStr) return 0;
    const parts = timeStr.split(':');
    if (parts.length < 2) return 0;
    const hours = parseInt(parts[0] ?? '0', 10);
    const mins = parseInt(parts[1] ?? '0', 10);
    return isNaN(hours) || isNaN(mins) ? 0 : hours * 60 + mins;
  }
}
