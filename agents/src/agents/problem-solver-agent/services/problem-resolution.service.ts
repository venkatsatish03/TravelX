/**
 * Problem Resolution Service.
 * Generates realistic, actionable, ranked resolution options for traveler crises.
 * Strictly enforces confirmation guardrails for financial, booking, or messaging actions.
 * Evidence-based recommendations with honest source types and jurisdiction-aware rights.
 */

import {
  ProblemUnderstanding,
  ResolutionOption,
  SpecialistCoordinationResult,
} from '../types.js';

export class ProblemResolutionService {
  private detectFlightJurisdiction(understanding: ProblemUnderstanding): {
    jurisdictionName: string;
    rightsExplanation: string;
  } {
    const text = `${understanding.description} ${understanding.userLocation || ''} ${understanding.evidence.join(' ')}`.toLowerCase();

    if (
      /(eu|europe|uk|london|paris|frankfurt|amsterdam|heathrow|charles de gaulle|lhr|cdg|fra|ams|ryanair|easyjet|lufthansa|british airways|air france)/i.test(
        text,
      )
    ) {
      return {
        jurisdictionName: 'EU/UK Regulation (EU261/UK261)',
        rightsExplanation:
          'Under EU261/UK261 regulations, passengers experiencing flight cancellations or delays over 3 hours are entitled to carrier duty of care (meals/lodging) and potential statutory compensation (€250–€600), unless caused by extraordinary circumstances beyond carrier control.',
      };
    }

    if (
      /(us|usa|united states|new york|chicago|los angeles|jfk|lax|ord|sfo|delta|united airlines|american airlines)/i.test(
        text,
      )
    ) {
      return {
        jurisdictionName: 'US DOT Regulations (14 CFR Parts 259/260)',
        rightsExplanation:
          'Under US Department of Transportation rules, passengers are guaranteed a prompt full cash refund if the carrier cancels or significantly changes a flight and the traveler declines rebooking. Note: Cash compensation for delays is not mandated by US federal law.',
      };
    }

    if (
      /(india|delhi|mumbai|bangalore|hyderabad|chennai|kolkata|del|bom|blr|hyd|air india|indigo|spicejet)/i.test(
        text,
      )
    ) {
      return {
        jurisdictionName: 'DGCA Passenger Charter (CAR Section 3, Series M, Part IV)',
        rightsExplanation:
          'Under DGCA India guidelines, passengers affected by cancellations are entitled to alternate flights or full ticket refund, plus statutory compensation if notice was less than 24 hours, excluding force majeure events.',
      };
    }

    if (
      /(japan|tokyo|osaka|kyoto|haneda|narita|kansai|hnd|nrt|kix|ana|jal|all nippon|shinkansen)/i.test(
        text,
      )
    ) {
      return {
        jurisdictionName: 'Japan MLIT & Airline Conditions of Carriage',
        rightsExplanation:
          'Under Japanese domestic carriage guidelines, passengers experiencing carrier-fault cancellations are entitled to rebooking on the next available service or a full ticket refund without cancellation penalty fees.',
      };
    }

    return {
      jurisdictionName: 'International Aviation Framework (IATA/Montreal Convention)',
      rightsExplanation:
        'Statutory passenger rights vary by operating carrier and departure jurisdiction: EU261 covers EU/UK routes, US DOT mandates refunds for cancellations, DGCA applies to Indian flights, and Japan conditions govern domestic carriage. Compensation is contingent on carrier evaluation of disruption causes.',
    };
  }

  public generateOptions(
    understanding: ProblemUnderstanding,
    _specialistData?: Record<string, SpecialistCoordinationResult>,
  ): ResolutionOption[] {
    const options: ResolutionOption[] = [];
    const category = understanding.category;

    const isFlight =
      category === 'flight' ||
      (category === 'mixed' && /(flight|airline|plane|delayed|cancelled)/i.test(understanding.description));
    const isAccommodation =
      category === 'accommodation' ||
      (category === 'mixed' && /(hotel|hostel|room|reservation)/i.test(understanding.description));
    const isBaggage =
      category === 'baggage' ||
      (category === 'mixed' && /(baggage|luggage|suitcase)/i.test(understanding.description));
    const isDocuments =
      category === 'documents' ||
      (category === 'mixed' && /(passport|visa|embassy|consulate)/i.test(understanding.description));
    const isSafety =
      category === 'safety' ||
      (category === 'mixed' && /(emergency|police|ambulance|hospital)/i.test(understanding.description));

    if (isFlight) {
      const jurisdiction = this.detectFlightJurisdiction(understanding);

      options.push({
        optionId: 'opt-flight-rebook',
        description: 'Request Airline Rebooking on Next Operating Flight',
        action: 'request_airline_rebooking',
        expectedOutcome:
          'Inquire with carrier customer service to transfer ticket reservation to the earliest available flight operated by the carrier or alliance partner. Rebooking waiver depends on airline tariffs and seat availability.',
        estimatedTime: '20-45 minutes',
        estimatedCost: '$0.00 (Carrier duty of care, subject to fare rules)',
        isEstimatedCost: true,
        risks: [
          'Limited seat availability during peak travel periods',
          'Possible layover addition',
        ],
        dependencies: ['Airline customer service desk or phone agent availability'],
        sources: [`Carrier Conditions of Carriage`, jurisdiction.jurisdictionName],
        sourceType: 'official_reference',
        confidence: 0.78,
        requiresConfirmation: true,
        status: 'recommended',
      });

      options.push({
        optionId: 'opt-flight-multimodal',
        description: 'Switch to High-Speed Ground Rail Corridor',
        action: 'book_highspeed_rail',
        expectedOutcome:
          'Depart via express train service bypassing flight congestion or runway delays.',
        estimatedTime: '2.5 - 3.5 hours',
        estimatedCost: 'Estimated $100 - $160 per passenger',
        isEstimatedCost: true,
        risks: ['Self-funded if airline rebooking refund is delayed', 'Luggage transfer required'],
        dependencies: ['High-speed rail ticket counter / digital portal'],
        sources: ['Corridor Schedule Integrator'],
        sourceType: 'ai_recommendation',
        confidence: 0.75,
        requiresConfirmation: true,
        status: 'available',
      });

      options.push({
        optionId: 'opt-flight-refund-claim',
        description: `Submit Involuntary Refund & Disruption Claim (${jurisdiction.jurisdictionName})`,
        action: 'submit_refund_claim',
        expectedOutcome: `${jurisdiction.rightsExplanation} Formal carrier evaluation is required; payouts and statutory compensation are not guaranteed.`,
        estimatedTime: '7-14 business days',
        estimatedCost: '$0.00 filing fee (statutory payout subject to airline approval)',
        isEstimatedCost: true,
        risks: ['Requires purchasing separate replacement ticket out-of-pocket'],
        dependencies: ['Flight cancellation notice or boarding denial certificate'],
        sources: [jurisdiction.jurisdictionName, 'Airline Passenger Charter'],
        sourceType: 'official_reference',
        confidence: 0.76,
        requiresConfirmation: true,
        status: 'available',
      });
    }

    if (isAccommodation) {
      options.push({
        optionId: 'opt-hotel-relocation',
        description: 'Request Hotel Courtesy Relocation to Nearby Partner Property',
        action: 'request_hotel_relocation',
        expectedOutcome:
          'Request front desk management to arrange alternative lodging under customary hospitality relocation practices. Room provision is subject to hotel discretion, occupancy, and manager authority.',
        estimatedTime: '30-60 minutes',
        estimatedCost: 'Subject to hotel discretion (may incur room rate difference)',
        isEstimatedCost: true,
        risks: ['Alternative property may be in a different area or lower rating tier'],
        dependencies: ['Hotel Duty Manager on premises'],
        sources: ['Hospitality Industry Relocation Standards'],
        sourceType: 'ai_recommendation',
        confidence: 0.75,
        requiresConfirmation: true,
        status: 'recommended',
      });

      options.push({
        optionId: 'opt-hotel-immediate-booking',
        description: 'Search and Book Nearby Same-Day Alternative Lodging Independently',
        action: 'book_alternative_hotel',
        expectedOutcome:
          'Identify and book an available room at a nearby property based on public aggregator listings. Retain all booking receipts to dispute original charge or claim reimbursement.',
        estimatedTime: '15-20 minutes',
        estimatedCost: 'Estimated $120 - $220/night',
        isEstimatedCost: true,
        risks: ['Temporary out-of-pocket payment before refund settlement'],
        dependencies: ['Current vacancy at nearby lodging facilities'],
        sources: ['Public Accommodation Directory Listings'],
        sourceType: 'ai_recommendation',
        confidence: 0.74,
        requiresConfirmation: true,
        status: 'available',
      });
    }

    if (isBaggage) {
      options.push({
        optionId: 'opt-baggage-pir-filing',
        description: 'File Official Property Irregularity Report (PIR) with Airline',
        action: 'file_baggage_pir',
        expectedOutcome:
          'Generate unique baggage file reference (e.g., HDN12345) for WorldTracer automated courier tracking.',
        estimatedTime: '15-30 minutes',
        estimatedCost: '$0.00',
        isEstimatedCost: false,
        risks: ['Requires waiting in airport baggage service queue'],
        dependencies: ['Physical baggage claim stubs from check-in'],
        sources: ['WorldTracer Airline Network Protocol'],
        sourceType: 'official_reference',
        confidence: 0.8,
        requiresConfirmation: true,
        status: 'recommended',
      });

      options.push({
        optionId: 'opt-baggage-emergency-essentials',
        description: 'Purchase Emergency Toiletries & Clothing for Airline Reimbursement',
        action: 'emergency_essentials_claim',
        expectedOutcome:
          'Buy immediate essential hygiene products and clothes. Airlines may reimburse reasonable emergency expenses under Montreal Convention Article 22 guidelines upon review of itemized receipts.',
        estimatedTime: 'Same day',
        estimatedCost: 'Estimated $75 - $150 out-of-pocket (reimbursable with receipts)',
        isEstimatedCost: true,
        risks: ['Receipts must be itemized and strictly for essential necessities'],
        dependencies: ['Airline PIR reference number'],
        sources: ['Montreal Convention 1999 Article 22'],
        sourceType: 'official_reference',
        confidence: 0.75,
        requiresConfirmation: true,
        status: 'available',
      });
    }

    if (isDocuments) {
      options.push({
        optionId: 'opt-docs-police-report',
        description: 'File Police Report at Nearest Police Koban/Station',
        action: 'file_police_report',
        expectedOutcome:
          'Obtain an official stamped Police Loss Certificate required by both embassies and travel insurance.',
        estimatedTime: '45-60 minutes',
        estimatedCost: '$0.00',
        isEstimatedCost: false,
        risks: ['Local language communication at neighborhood precinct'],
        dependencies: ['Physical visit to local police station'],
        sources: ['Local Police Jurisdiction Directory'],
        sourceType: 'official_reference',
        confidence: 0.8,
        requiresConfirmation: true,
        status: 'recommended',
      });

      options.push({
        optionId: 'opt-docs-emergency-travel-doc',
        description: 'Apply for Emergency Travel Document (ETD) at Consulate',
        action: 'request_consular_appointment',
        expectedOutcome:
          'Obtain temporary one-way travel passport or emergency document allowing repatriation.',
        estimatedTime: '24-48 hours (same-day in documented emergencies)',
        estimatedCost: 'Estimated $100 - $150 standard consular fee',
        isEstimatedCost: true,
        risks: ['Embassy hours of operation (weekdays / emergency consular duty officer)'],
        dependencies: ['Police report reference', 'Passport photo', 'Proof of citizenship'],
        sources: ['Official Diplomatic Consular Missions Directory'],
        sourceType: 'official_reference',
        confidence: 0.75,
        requiresConfirmation: true,
        status: 'available',
      });
    }

    if (isSafety) {
      options.push({
        optionId: 'opt-safety-emergency-dispatch',
        description: 'Connect Directly with Local Emergency Services',
        action: 'contact_emergency_services',
        expectedOutcome:
          'Immediate local police or ambulance dispatch to traveler coordinate location.',
        estimatedTime: 'Immediate (3-10 minutes)',
        estimatedCost: '$0.00',
        isEstimatedCost: false,
        risks: ['Emergency telephone lines priority handling'],
        dependencies: ['Active local telephone or mobile cellular connection'],
        sources: ['Official Emergency Contacts Directory'],
        sourceType: 'official_reference',
        confidence: 0.95,
        requiresConfirmation: false,
        status: 'recommended',
      });
    }

    if (options.length === 0) {
      // General / Transport / Financial fallback
      options.push({
        optionId: 'opt-general-provider-support',
        description: 'Contact Verified Provider Customer Service Channel',
        action: 'contact_provider_support',
        expectedOutcome: 'Direct escalation with customer support agent to rectify issue.',
        estimatedTime: '15-30 minutes',
        estimatedCost: '$0.00',
        isEstimatedCost: false,
        risks: ['Hold times during peak hours'],
        dependencies: ['Booking identifier or customer profile'],
        sources: ['Verified Provider Customer Service Directory'],
        sourceType: 'ai_recommendation',
        confidence: 0.75,
        requiresConfirmation: true,
        status: 'recommended',
      });

      options.push({
        optionId: 'opt-general-human-agent',
        description: 'Record Case in JOURNEY Priority Crisis Queue',
        action: 'escalate_to_human_agent',
        expectedOutcome:
          'Log crisis details internally into JOURNEY operations tracking queue. Note: Live concierge desk is not integrated; case remains logged internally for review.',
        estimatedTime: 'Immediate logging',
        estimatedCost: '$0.00 (Logged internally)',
        isEstimatedCost: false,
        risks: ['External human crisis desk is not integrated in reference mode'],
        dependencies: ['JOURNEY internal tracking system'],
        sources: ['JOURNEY Internal Problem Tracking'],
        sourceType: 'ai_recommendation',
        confidence: 0.7,
        requiresConfirmation: true,
        status: 'available',
      });
    }

    return options;
  }
}

export const problemResolutionService = new ProblemResolutionService();
