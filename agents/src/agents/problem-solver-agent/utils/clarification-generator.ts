/**
 * Clarification generator for identifying missing critical details in travel problem inquiries.
 */

import { ProblemCategory, ProblemSubtype } from '../types.js';

export interface ClarificationCheckResult {
  isMissing: boolean;
  missingFields: string[];
  questions: string[];
}

export class ClarificationGenerator {
  public static check(
    category: ProblemCategory,
    subtype: ProblemSubtype,
    text: string,
    context?: {
      location?: string;
      bookingReferences?: string[];
      itinerary?: Record<string, unknown>;
    },
  ): ClarificationCheckResult {
    const lower = text.toLowerCase();
    const missingFields: string[] = [];
    const questions: string[] = [];

    const hasFlightCode = /\b([A-Z0-9]{2}\s?\d{2,4})\b/i.test(text);
    const hasTrainCode = /\b(\d{5}|nozomi\s?\d+|shinkansen|eurostar\s?\d+)\b/i.test(text);
    const hasLocation = Boolean(
      context?.location ||
      /\b(in|at|from|to|near)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/.test(text) ||
      /(tokyo|osaka|paris|london|new york|hyderabad|mumbai|delhi|bangalore|rome|singapore)/i.test(
        text,
      ),
    );
    const hasBookingRef = Boolean(
      (context?.bookingReferences && context.bookingReferences.length > 0) ||
      /\b(booking|pnr|reservation|ticket|ref|confirmation)\s*(?:is|#|no|number|code)?\s*[:=]?\s*([A-Z0-9]{5,8})\b/i.test(
        text,
      ),
    );

    if (category === 'flight') {
      if (!hasFlightCode) {
        missingFields.push('flight_number');
        questions.push('Could you provide your flight number (e.g., NH880, AI101, BA12)?');
      }
      if (!hasBookingRef) {
        missingFields.push('pnr_or_booking_reference');
        questions.push('Do you have your 6-character airline booking reference (PNR)?');
      }
    } else if (category === 'accommodation') {
      const hasHotelName = /(hotel|hostel|resort|inn|airbnb|stay|suite)/i.test(lower);
      if (!hasHotelName && !hasBookingRef) {
        missingFields.push('hotel_name_or_booking_id');
        questions.push('What is the name of your hotel or your accommodation reservation number?');
      }
      if (/(stranded|tonight|reservation not found|overbook|denied|no room)/i.test(lower)) {
        if (!/(alternative|another room|safe lodging|friend|other hotel)/i.test(lower)) {
          missingFields.push('alternative_stay_status');
          questions.push('Did the property front desk offer any alternative room or partner hotel relocation?');
        }
      }
    } else if (category === 'baggage') {
      const hasTag = /\b(tag|pir|baggage tag|property irregularity report)\b/i.test(lower);
      if (!hasTag) {
        missingFields.push('baggage_claim_or_pir_number');
        questions.push(
          'Did the baggage service desk provide a Property Irregularity Report (PIR) code or baggage tag number?',
        );
      }
    } else if (category === 'transportation') {
      if (!hasTrainCode && !hasLocation) {
        missingFields.push('service_or_route_identifier');
        questions.push(
          'What is the train number, transport operator, or your origin and destination stations?',
        );
      }
    } else if (category === 'safety') {
      if (!hasLocation) {
        missingFields.push('current_location');
        questions.push(
          'What is your immediate current location or nearest landmark so we can identify local emergency dispatch?',
        );
      }
    } else if (category === 'documents') {
      const hasNationality =
        /(us|usa|american|indian|british|uk|japanese|australian|canadian|french|german)/i.test(
          lower,
        );
      if (!hasNationality) {
        missingFields.push('traveler_nationality');
        questions.push(
          'What is your nationality or passport issuing country so we can identify the relevant embassy and consular protocols?',
        );
      }
    }

    return {
      isMissing: missingFields.length > 0,
      missingFields,
      questions,
    };
  }
}
