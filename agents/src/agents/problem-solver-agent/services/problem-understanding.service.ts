/**
 * Problem Understanding Service.
 * Combines classification, severity evaluation, missing data analysis, and guardrail enforcement.
 */

import { PiiSanitizer } from '../utils/pii-sanitizer.js';
import { ClarificationGenerator } from '../utils/clarification-generator.js';
import { ProblemUnderstanding } from '../types.js';
import { getLocalizedEmergencyGuidance } from '../../safety-agent/services/emergency-contacts.service.js';
import { problemClassifierService } from './problem-classifier.service.js';
import { problemSeverityService } from './problem-severity.service.js';

export interface UnderstandProblemParams {
  userId: string;
  description: string;
  userLocation?: string;
  travelDateTime?: string;
  bookingReferences?: string[];
  itinerary?: Record<string, unknown>;
  conversationHistory?: Array<Record<string, unknown>>;
}

export class ProblemUnderstandingService {
  public async understand(params: UnderstandProblemParams): Promise<ProblemUnderstanding> {
    const sanitizedDescription = PiiSanitizer.sanitize(params.description);

    // 1. Classify Category and Subtype
    const classification =
      await problemClassifierService.classifyWithAiEnrichment(sanitizedDescription);
    const category = classification.category;
    const subtype = classification.subtype;

    // 2. Evaluate Severity & Urgency
    const hasSafeLodgingExplicitlyDenied = /(no safe (place|accommodation|lodging)|nowhere safe to stay|nowhere to stay|no alternative (room|accommodation|lodging)|no accommodation.*arranged|without safe lodging|without shelter|no relocation|without relocation|no place to stay|no other room)/i.test(sanitizedDescription);
    const hasSafeLodgingTonight = !hasSafeLodgingExplicitlyDenied && /(safe accommodation|safe lodging|safe place to stay|have a place to stay|confirmed alternative room|alternative room provided|booked another place|staying with friend|place to sleep|safe alternative accommodation|i am safe)/i.test(sanitizedDescription);
    const alternativeRoomOffered = !hasSafeLodgingExplicitlyDenied && /(provided a (confirmed )?alternative room|hotel offered alternative|offered another room|offered an? alternative|downgraded to|given alternative|substitute room|relocation offered|hotel-funded relocation)/i.test(sanitizedDescription);
    const relocationOffered = !hasSafeLodgingExplicitlyDenied && /(relocation offered|hotel-funded relocation|relocated to sister property|partner hotel|arranged alternative (hotel|room))/i.test(sanitizedDescription);
    const alternativeRoomConfirmed = !hasSafeLodgingExplicitlyDenied && (alternativeRoomOffered || relocationOffered || /(confirmed alternative room|provided a (confirmed )?alternative room|alternative room.*tonight|alternative lodging is (confirmed|secured|available)|safe alternative accommodation)/i.test(sanitizedDescription));
    const isNightTime = /(11:30\s*(?:pm)?|midnight|late at night|late arrival|\b(?:1[0-2]|[8-9]):[0-5][0-9]\s*pm|\b[0-4]:[0-5][0-9]\s*am|\b[1-4]\s*am|at night)\b/i.test(sanitizedDescription);
    const cannotAffordAlternative = /(cannot afford|no money|out of cash|broke|zero funds|no funds|insufficient funds|cannot afford another)/i.test(sanitizedDescription);
    const isStranded = /(stranded|nowhere to stay|no safe place|no place to stay|on the street|sleep on street|middle of (the )?night)/i.test(sanitizedDescription);

    const severityEval = problemSeverityService.evaluate(category, subtype, sanitizedDescription, {
      departureInHours: undefined,
      isStranded,
      hasSafeLodgingTonight,
      alternativeRoomOffered: alternativeRoomOffered || relocationOffered,
      isNightTime,
      cannotAffordAlternative,
    });

    // 3. Clarification & Missing Info Check
    const clarification = ClarificationGenerator.check(category, subtype, sanitizedDescription, {
      location: params.userLocation,
      bookingReferences: params.bookingReferences,
      itinerary: params.itinerary,
    });

    // 4. Identify Recommended Specialized Agents
    const specialistAgents: string[] = [];
    if (category === 'flight' || category === 'transportation') {
      specialistAgents.push('disruption_agent');
    }
    if (category === 'safety' || severityEval.urgency === 'CRITICAL') {
      specialistAgents.push('safety_agent');
    }
    if (category === 'general' && subtype === 'language_barrier') {
      specialistAgents.push('translator_agent');
    }
    if (params.itinerary) {
      specialistAgents.push('itinerary_agent');
    }

    // 5. Identify Affected Segments if Itinerary exists
    const affectedSegments: string[] = [];
    if (
      params.itinerary &&
      Array.isArray((params.itinerary as { segments?: unknown[] }).segments)
    ) {
      const segs = (params.itinerary as { segments: Array<{ segmentId?: string; type?: string }> })
        .segments;
      for (const seg of segs) {
        if (
          (category === 'flight' && seg.type === 'flight') ||
          (category === 'transportation' && seg.type === 'train') ||
          (category === 'accommodation' && seg.type === 'hotel')
        ) {
          if (seg.segmentId) affectedSegments.push(seg.segmentId);
        }
      }
    }

    // 6. User Impact Summary
    let userImpact = 'Travel disruption may affect your schedule.';
    if (category === 'safety' || (severityEval.urgency === 'CRITICAL' && category !== 'accommodation')) {
      userImpact =
        'CRITICAL: Immediate health or personal safety is prioritized. Action required immediately.';
    } else if (category === 'accommodation') {
      if (subtype === 'incorrect_room_category') {
        userImpact = alternativeRoomConfirmed
          ? 'Your hotel provided an alternative room, but its category differs from the original booking. Verify that the replacement meets your requirements.'
          : 'Your assigned room category differs from your confirmed reservation. Request immediate room adjustment or category downgrade compensation.';
      } else if (subtype === 'hotel_reservation_not_found') {
        userImpact = alternativeRoomConfirmed
          ? 'Your hotel cannot locate your reservation, but safe alternative accommodation is secured.'
          : hasSafeLodgingTonight
            ? 'Your hotel cannot locate your confirmed reservation, but you have safe lodging and financial fallback while the booking discrepancy is investigated.'
            : 'Your hotel cannot locate your confirmed reservation, and you may be left without accommodation.';
      } else if (subtype === 'accommodation_overbooking') {
        userImpact = relocationOffered || alternativeRoomConfirmed
          ? "The hotel has offered relocation. Confirm the replacement property's location, room category, and any additional costs."
          : 'The hotel is overbooked and unable to honor your reservation tonight without immediate alternative lodging.';
      } else if (subtype === 'room_unavailable') {
        userImpact = alternativeRoomConfirmed
          ? 'Your original room is currently unavailable, but an alternative room has been provided. Verify that it meets your needs.'
          : 'Your booked room is unavailable upon check-in, leaving you without confirmed lodging.';
      } else if (subtype === 'unexpected_charges') {
        userImpact =
          'There is an unexpected fee or discrepancy in your hotel bill. Request an itemized invoice and dispute unauthorized charges.';
      } else if (subtype === 'checkin_denied') {
        userImpact = alternativeRoomConfirmed
          ? 'Check-in was denied at the hotel, but safe alternative accommodation is secured.'
          : 'Check-in was denied by the property, and immediate alternative accommodation is required.';
      } else {
        userImpact = alternativeRoomConfirmed
          ? 'Hotel issue encountered, but alternative lodging is currently secured.'
          : 'Lack of confirmed lodging may leave traveler without accommodation tonight.';
      }
    } else if (category === 'flight') {
      userImpact =
        'Flight schedule deviation may cause missed onward connections or lodging delays.';
    } else if (category === 'baggage') {
      userImpact =
        'Missing luggage may temporarily leave traveler without personal necessities and clothing.';
    } else if (category === 'documents') {
      userImpact =
        'Loss of travel documents prevents international transit or border clearance until replaced.';
    } else if (category === 'financial') {
      userImpact =
        'Inability to execute payments restricts local transportation and lodging transactions.';
    }

    // 7. Immediate Actions
    const immediateActions: string[] = [];
    if (severityEval.immediateActionRequired && category === 'safety') {
      immediateActions.push(
        'Dial local emergency dispatch immediately (112 / 911 / 110 / 119 depending on jurisdiction).',
      );
      immediateActions.push('Move to a safe, well-lit public area or security desk.');
    } else if (category === 'accommodation') {
      if (subtype === 'incorrect_room_category') {
        if (alternativeRoomConfirmed) {
          immediateActions.push(
            'Verify that the alternative room matches the agreed category, capacity, and essential amenities.',
          );
          immediateActions.push(
            'Confirm that no unexpected additional charges have been applied.',
          );
          immediateActions.push('Keep written confirmation of the room change.');
          immediateActions.push(
            'Contact the original booking provider if the replacement does not meet the agreed reservation terms.',
          );
        } else {
          immediateActions.push(
            'Present your original booking confirmation showing the booked room category and amenities to the front desk.',
          );
          immediateActions.push(
            'Request immediate reassignment to your booked category or written confirmation of the category discrepancy.',
          );
          immediateActions.push(
            'Document the room category difference with photographs and note the front desk agent\'s name.',
          );
          immediateActions.push(
            'Contact your booking provider to request a partial refund or category downgrade compensation.',
          );
        }
      } else if (subtype === 'hotel_reservation_not_found') {
        if (alternativeRoomConfirmed) {
          immediateActions.push(
            'Secure written confirmation that the original property could not locate your booking reference.',
          );
          immediateActions.push(
            'Proceed to your confirmed alternative lodging to ensure safe check-in.',
          );
          immediateActions.push(
            'Retain receipts, booking vouchers, and confirmation emails for reimbursement processing.',
          );
          immediateActions.push(
            'Contact the original booking platform or travel agency to cancel the unfulfilled reservation and claim a full refund.',
          );
        } else if (hasSafeLodgingTonight) {
          immediateActions.push(
            'Present your digital booking confirmation, voucher, and payment receipt to the reception supervisor.',
          );
          immediateActions.push(
            'Ask the front desk manager to search under your surname, first name, and external booking reference.',
          );
          immediateActions.push(
            'Contact the booking platform immediately via chat or phone to open an urgent booking investigation.',
          );
          immediateActions.push(
            'Utilize your available backup lodging funds if needed while the booking provider resolves the discrepancy.',
          );
        } else {
          immediateActions.push(
            'Present your digital and printed booking voucher, confirmation number, and payment receipt to the reception supervisor.',
          );
          immediateActions.push(
            'Ask the front desk manager to search under your surname, first name, and third-party booking reference.',
          );
          immediateActions.push(
            'Request a written statement from the property stating that the reservation could not be honored.',
          );
          immediateActions.push(
            'Remain in the hotel lobby while booking an immediate same-day fallback room or contacting emergency support.',
          );
        }
      } else if (subtype === 'accommodation_overbooking') {
        if (relocationOffered || alternativeRoomConfirmed) {
          immediateActions.push(
            'Confirm the replacement property\'s name, exact location, room category, and transportation arrangements provided by the hotel.',
          );
          immediateActions.push(
            'Obtain written confirmation that the host hotel covers all relocation room costs and transportation.',
          );
          immediateActions.push(
            'Ensure no extra charges or resort fees will be billed at the replacement property.',
          );
          immediateActions.push(
            'Contact your booking agent to log the involuntary relocation and request applicable inconvenience compensation.',
          );
        } else {
          immediateActions.push(
            'Request a written statement from hotel management confirming that the property is overbooked and unable to accommodate you.',
          );
          immediateActions.push(
            'Demand that the property arrange and fund equivalent alternative accommodation and taxi transfer under hospitality industry standards.',
          );
          immediateActions.push(
            'Do not leave reception without written proof of the overbooking or confirmed alternative lodging details.',
          );
          immediateActions.push(
            'Contact your booking platform or credit card concierge immediately to initiate emergency hotel rebooking.',
          );
        }
      } else if (subtype === 'unexpected_charges') {
        immediateActions.push(
          'Request an itemized billing folio from the front desk detailing all room charges, taxes, and incidental fees.',
        );
        immediateActions.push(
          'Dispute any unauthorized or duplicate charges with the front desk manager before checkout.',
        );
        immediateActions.push(
          'Keep signed copies of all dispute statements and receipts for credit card chargeback protection.',
        );
      } else {
        if (alternativeRoomConfirmed) {
          immediateActions.push(
            'Verify that your alternative accommodation arrangements and check-in details are confirmed.',
          );
          immediateActions.push(
            'Retain all communication records and receipts from the property.',
          );
        } else {
          immediateActions.push(
            'Ask the hotel receptionist for a written statement confirming the reservation issue.',
          );
          immediateActions.push(
            'Do not leave reception before obtaining booking reference confirmation or alternative room assignment.',
          );
        }
      }
    } else if (category === 'flight') {
      immediateActions.push(
        'Remain at the airline service counter or contact airline customer support before leaving airside.',
      );
      immediateActions.push('Do not discard your boarding passes or baggage claim stubs.');
    } else if (category === 'baggage') {
      immediateActions.push(
        'Locate the Baggage Service Desk in the baggage claim hall before exiting customs.',
      );
      immediateActions.push(
        'Request and complete a Property Irregularity Report (PIR) and keep your physical baggage claim tags.',
      );
    } else if (category === 'documents') {
      immediateActions.push(
        'File a police lost/stolen report at the nearest police station to obtain a stamped case reference.',
      );
      immediateActions.push(
        'Contact your home country embassy or consulate for an Emergency Travel Document (ETD).',
      );
    } else if (category === 'financial') {
      immediateActions.push(
        'Log into your mobile banking app to check if your card was blocked for international fraud prevention.',
      );
      immediateActions.push(
        'Notify your bank of your current travel destination to unlock foreign transaction permissions.',
      );
    } else {
      immediateActions.push(
        'Review available options and confirm which course of action you prefer.',
      );
    }

    // 8. Potential Resolutions
    const potentialResolutions: string[] = [];
    if (category === 'flight') {
      potentialResolutions.push(
        'Request immediate complimentary rebooking on the next available flight.',
      );
      potentialResolutions.push(
        'Evaluate multimodal ground transport alternatives (e.g. high-speed rail).',
      );
      potentialResolutions.push(
        'Claim statutory delay compensation and airline duty-of-care meal/hotel vouchers.',
      );
    } else if (category === 'accommodation') {
      potentialResolutions.push(
        'Request hotel to transfer booking to a nearby sister property at hotel expense.',
      );
      potentialResolutions.push(
        'Book immediate same-day fallback room and initiate refund dispute.',
      );
    } else if (category === 'baggage') {
      potentialResolutions.push(
        'Submit airline baggage tracking and schedule hotel luggage courier delivery.',
      );
      potentialResolutions.push(
        'Claim immediate necessity emergency purchase reimbursement from airline.',
      );
    } else if (category === 'documents') {
      potentialResolutions.push(
        'Secure an emergency consular appointment for same-day passport replacement.',
      );
      potentialResolutions.push(
        'Notify airline of passport loss to arrange travel document verification exception.',
      );
    } else if (category === 'safety') {
      potentialResolutions.push(
        'Connect with local embassy crisis unit and dispatch nearest medical/police support.',
      );
    } else {
      potentialResolutions.push(
        'Coordinate with relevant support provider to resolve discrepancy.',
      );
    }

    // 9. Mandatory Guardrail Notices
    let legalDisclaimer: string | undefined;
    if (
      category === 'documents' ||
      subtype === 'visa_uncertainty' ||
      subtype === 'immigration_questioning'
    ) {
      legalDisclaimer =
        'LEGAL & IMMIGRATION NOTICE: JOURNEY provides operational travel guidance and official directory resources. We do not provide definitive legal or visa determinations. Always consult official immigration authorities or diplomatic consular missions.';
    }

    let emergencyNotice: string | undefined;
    if (category === 'safety' || severityEval.urgency === 'CRITICAL') {
      const guidance = getLocalizedEmergencyGuidance(params.userLocation || sanitizedDescription);
      emergencyNotice = `CRITICAL LIFE-SAFETY ALERT: ${guidance.emergencyNotice}`;
    }

    return {
      category,
      subtype,
      description: sanitizedDescription,
      affectedSegments,
      userLocation: params.userLocation,
      urgency: severityEval.urgency,
      severity: severityEval.severity,
      severityScore: severityEval.score,
      userImpact,
      requiredInformation: clarification.missingFields,
      isInformationMissing: clarification.isMissing,
      clarificationQuestions: clarification.questions,
      specialistAgents,
      immediateActions,
      potentialResolutions,
      confidence: classification.confidence,
      evidence: [...classification.reasons, ...severityEval.factors],
      legalDisclaimer,
      emergencyNotice,
    };
  }
}

export const problemUnderstandingService = new ProblemUnderstandingService();
