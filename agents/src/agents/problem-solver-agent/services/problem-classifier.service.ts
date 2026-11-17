/**
 * Problem Classification Service.
 * Robustly classifies traveler problems into categories and subtypes with mixed/unknown support.
 * Deterministic keyword & regex rules with Groq AI enrichment.
 */

import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/index.js';
import { ProblemCategory, ProblemSubtype } from '../types.js';

const logger = getLogger('ProblemClassifierService');

export interface ClassificationResult {
  category: ProblemCategory;
  subtype: ProblemSubtype;
  confidence: number;
  isMixed: boolean;
  detectedCategories: ProblemCategory[];
  reasons: string[];
}

export class ProblemClassifierService {
  private readonly CATEGORY_RULES: Record<
    Exclude<ProblemCategory, 'mixed' | 'unknown'>,
    { keywords: string[]; patterns: RegExp[]; subtypes: Record<string, string[]> }
  > = {
    safety: {
      keywords: [
        'emergency',
        'accident',
        'injured',
        'injury',
        'bleeding',
        'hospital',
        'ambulance',
        'doctor',
        'police',
        'stolen',
        'theft',
        'robbery',
        'mugged',
        'attacked',
        'assault',
        'harassed',
        'harassment',
        'unsafe',
        'danger',
        'threat',
        'earthquake',
        'tsunami',
        'flood',
        'fire',
        'lost person',
        'separated',
      ],
      patterns: [
        /\b(call (police|ambulance|911|112|119))\b/i,
        /\b(medical emergency|in danger|felt threatened)\b/i,
        /\b(robbed|mugged|pickpocketed|stolen wallet)\b/i,
      ],
      subtypes: {
        medical_emergency: [
          'medical emergency',
          'injured',
          'injury',
          'hospital',
          'ambulance',
          'bleeding',
          'heart attack',
        ],
        accident: ['car accident', 'bus accident', 'traffic accident', 'crash'],
        theft: ['stolen', 'theft', 'robbed', 'mugged', 'pickpocketed'],
        harassment: ['harassed', 'stalked', 'threatened', 'assaulted'],
        unsafe_accommodation: ['unsafe hotel', 'unsafe room', 'break-in', 'lock broken'],
        lost_person: ['lost child', 'separated from group', 'missing friend'],
        natural_disaster: ['earthquake', 'tsunami', 'typhoon', 'hurricane', 'flood', 'volcano'],
        urgent_assistance: ['help urgent', 'need police', 'danger'],
      },
    },
    flight: {
      keywords: [
        'flight',
        'flight cancelled',
        'flight cancellation',
        'flight delay',
        'airline',
        'airplane',
        'plane',
        'boarding',
        'gate',
        'terminal',
        'takeoff',
        'landing',
        'connecting flight',
        'connection missed',
        'overbooked',
        'denied boarding',
        'boarding pass',
        'check-in',
        'layover',
      ],
      patterns: [
        /\b(?:flight\s+(?:[a-z0-9]+\s+)*?(?:cancelled|delayed|missed|diverted)|cancelled\s+flight)\b/i,
        /\b(missed\s+(?:my\s+)?flight)\b/i,
        /\b(connecting\s+flight|connection\s+missed)\b/i,
        /\b(denied\s+boarding|bumped\s+from\s+flight)\b/i,
      ],
      subtypes: {
        missed_flight: [
          'missed flight',
          'missed my flight',
          'arrived late at gate',
          'missed the plane',
        ],
        flight_cancellation: [
          'flight cancelled',
          'cancelled flight',
          'flight was cancelled',
          'cancelled',
          'cancellation',
        ],
        flight_delay: ['flight delayed', 'delayed', 'delay', 'ground hold', 'diverted'],
        denied_boarding: ['denied boarding', 'denied entry at gate', 'boarding denied'],
        overbooking: ['flight overbooked', 'overbooking', 'bumped from flight'],
        name_mismatch: ['wrong name', 'name mismatch', 'misspelled name on ticket'],
        seat_issue: ['wrong seat', 'seat reassigned', 'no seat together'],
        missed_connection: [
          'missed connection',
          'missed connecting flight',
          'missed my connecting flight',
          'missed my connection',
          'connecting flight',
          'connection too tight',
        ],
        checkin_failure: ['check-in failed', 'cannot check in online', 'checkin error'],
        boarding_pass_unavailable: [
          'no boarding pass',
          'cannot print boarding pass',
          'lost boarding pass',
        ],
      },
    },
    accommodation: {
      keywords: [
        'hotel',
        'hostel',
        'airbnb',
        'resort',
        'motel',
        'room',
        'reservation',
        'check-in',
        'checkout',
        'overbooking',
        'overbooked',
        'relocation',
        'bed',
        'reception',
        'front desk',
      ],
      patterns: [
        /\b(?:cannot\s+(?:find|locate)\s+(?:[a-z0-9]+\s+)*?reservation|reservation\s+(?:cannot\s+be\s+found|not\s+found|missing))\b/i,
        /\b(hotel\s+(?:is\s+)?(?:cancelled|not found|overbooked|denied))\b/i,
        /\b(hotel\s+overbooking|overbooked\s+hotel|relocation\s+offered)\b/i,
        /\b(no\s+reservation\s+found|room\s+not\s+ready)\b/i,
        /\b(check-in\s+denied|wrong\s+room)\b/i,
        /\b(?:hotel\s+check-in|miss(?:ed)?\s+(?:my\s+)?(?:hotel|check-in))\b/i,
      ],
      subtypes: {
        hotel_reservation_not_found: [
          'reservation not found',
          'reservation is not found',
          'reservation cannot be found',
          'cannot be found',
          'cannot find my confirmed reservation',
          'cannot find confirmed reservation',
          'cannot find my reservation',
          'cannot find reservation',
          'cannot locate reservation',
          'cannot locate your reservation',
          'cannot locate your confirmed reservation',
          'reservation missing',
          'missing reservation',
          'no booking found',
          'hotel has no record',
          'no record of my reservation',
          'booking not found',
          'no available rooms',
        ],
        accommodation_overbooking: [
          'hotel overbooked',
          'overbooked',
          'overbooking',
          'hotel relocation',
          'relocation offered',
          'hotel-funded relocation',
          'no rooms left',
          'sold out despite booking',
        ],
        room_unavailable: ['room not ready', 'room unavailable', 'maintenance issue'],
        incorrect_room_category: [
          'wrong room',
          'booked suite got standard',
          'standard room instead of',
          'twin beds instead of king',
          'room-category discrepancy',
          'room category discrepancy',
          'room category differs',
          'room category',
          'room discrepancy',
          'category discrepancy',
          'category difference',
          'different room category',
          'wrong category',
          'incorrect room',
          'room downgrade',
          'different room',
          'confirmed alternative room',
        ],
        checkin_denied: ['check-in denied', 'denied check-in', 'refused entry'],
        unexpected_charges: ['unexpected fee', 'resort fee dispute', 'charged twice by hotel'],
        accommodation_cancellation: [
          'hotel cancelled',
          'reservation cancelled by host',
          'host cancelled airbnb',
        ],
      },
    },
    baggage: {
      keywords: [
        'baggage',
        'luggage',
        'suitcase',
        'bag',
        'bags',
        'carousel',
        'lost luggage',
        'lost baggage',
        'damaged bag',
        'broken suitcase',
        'missing bag',
      ],
      patterns: [
        /\b(baggage|luggage|suitcase)\s+(?:lost|delayed|damaged|missing|stolen)\b/i,
        /\b(baggage|luggage|suitcase)\s+(?:was\s+)?(?:not\s+(?:on|found)|missing|lost|delayed|damaged)\b/i,
        /\b(carousel|baggage\s+claim|pir|property irregularity)\b/i,
      ],
      subtypes: {
        lost_baggage: ['lost luggage', 'lost baggage', 'lost bag', 'bag never arrived'],
        delayed_baggage: ['delayed bag', 'luggage arriving tomorrow', 'delayed baggage'],
        damaged_baggage: ['damaged bag', 'broken suitcase', 'ripped luggage', 'cracked bag'],
        missing_luggage: ['missing luggage', 'missing bag', 'cannot find bag'],
        incorrect_delivery: ['wrong bag delivered', 'bag delivered to wrong address'],
        tracking_unavailable: ['cannot track bag', 'baggage tracking not working'],
      },
    },
    transportation: {
      keywords: [
        'train',
        'metro',
        'bus',
        'subway',
        'shinkansen',
        'rail',
        'taxi',
        'cab',
        'uber',
        'driver',
        'rental car',
        'car rental',
        'ferry',
      ],
      patterns: [
        /\b(train|bus|metro|shinkansen)\s+(?:cancelled|delayed|missed|strike)\b/i,
        /\b(rental\s+car\s+breakdown|taxi\s+unavailable|driver\s+cancelled)\b/i,
      ],
      subtypes: {
        missed_train: ['missed train', 'missed shinkansen', 'missed the rail'],
        train_cancellation: ['train cancelled', 'shinkansen suspended', 'rail cancelled'],
        bus_cancellation: ['bus cancelled', 'coach cancelled'],
        metro_interruption: ['metro line suspended', 'subway down', 'metro strike'],
        taxi_unavailable: ['no taxi available', 'cannot find cab', 'no rides'],
        driver_cancellation: ['driver cancelled', 'uber driver cancelled'],
        wrong_pickup_location: ['wrong pickup', 'driver went to wrong terminal'],
        vehicle_breakdown: ['rental car broke down', 'flat tire', 'engine overheated'],
      },
    },
    documents: {
      keywords: [
        'passport',
        'visa',
        'consulate',
        'embassy',
        'immigration',
        'border',
        'customs',
        'travel document',
        'entry permit',
        'expired passport',
        'eta',
        'esta',
      ],
      patterns: [
        /\b(lost\s+(?:my\s+)?passport|stolen\s+passport|damaged\s+passport)\b/i,
        /\b(visa\s+(?:rejected|expired|missing|uncertainty))\b/i,
        /\b(immigration\s+(?:issue|questioning|detained))\b/i,
      ],
      subtypes: {
        lost_passport: [
          'lost passport',
          'lost my passport',
          'passport stolen',
          'cannot find passport',
        ],
        lost_visa: ['lost visa', 'visa document misplaced'],
        damaged_travel_documents: ['damaged passport', 'torn visa page', 'water damaged passport'],
        visa_uncertainty: ['visa uncertainty', 'do i need visa', 'transit visa required'],
        immigration_questioning: [
          'held at immigration',
          'immigration questioning',
          'secondary inspection',
        ],
        missing_travel_docs: [
          'missing document',
          'missing health form',
          'missing return ticket proof',
        ],
        expired_documents: ['expired passport', 'less than 6 months validity', 'visa expired'],
      },
    },
    financial: {
      keywords: [
        'credit card',
        'debit card',
        'atm',
        'payment',
        'charge',
        'charged',
        'transaction',
        'duplicate charge',
        'refund',
        'currency',
        'cash',
        'exchange',
        'bank',
        'blocked card',
      ],
      patterns: [
        /\b(card\s+(?:blocked|declined|swallowed|frozen))\b/i,
        /\b(charged\s+twice|duplicate\s+payment|refund\s+pending)\b/i,
        /\b(atm\s+did\s+not\s+dispense|payment\s+failed)\b/i,
      ],
      subtypes: {
        payment_failure: ['payment failed', 'card declined', 'transaction rejected'],
        duplicate_payment: ['charged twice', 'duplicate charge', 'double billing'],
        unexpected_hotel_charge: [
          'unexpected charge',
          'extra charge on card',
          'unauthorized hotel fee',
        ],
        refund_pending: ['refund pending', 'where is my refund', 'refund not received'],
        charged_unconfirmed: ['money deducted but no booking', 'charged but unconfirmed'],
        currency_issue: ['atm error', 'currency conversion dispute', 'no cash accepted'],
        card_blocked: ['card blocked', 'bank froze my card', 'atm swallowed card'],
      },
    },
    general: {
      keywords: [
        'lost phone',
        'phone stolen',
        'internet',
        'wifi',
        'sim card',
        'esim',
        'roaming',
        'translator',
        'language barrier',
        'directions',
        'lost',
        'cannot find hotel',
        'missed tour',
      ],
      patterns: [
        /\b(lost\s+(?:my\s+)?phone|no\s+internet|no\s+wifi|cannot\s+connect)\b/i,
        /\b(language\s+barrier|cannot\s+speak|do\s+not\s+understand)\b/i,
        /\b(cannot\s+find\s+my\s+way|lost\s+in\s+city)\b/i,
      ],
      subtypes: {
        lost_phone: ['lost phone', 'lost my phone', 'stolen phone', 'phone misplaced'],
        no_internet: ['no internet', 'no wifi', 'esim not working', 'no mobile data'],
        language_barrier: [
          'language barrier',
          'cannot communicate',
          'cannot read signs',
          'nobody speaks english',
        ],
        unable_to_locate_accommodation: [
          'cannot find hotel',
          'lost looking for hotel',
          'wrong address',
        ],
        missed_activity: ['missed tour', 'missed excursion', 'museum ticket missed'],
        docs_inaccessible: ['cannot access email', 'tickets on dead phone'],
        unexpected_itinerary_change: ['change of plans', 'schedule conflict'],
      },
    },
  };

  public classify(text: string): ClassificationResult {
    const cleanText = text.toLowerCase();
    const scores: Record<string, number> = {};
    const detectedCategories: ProblemCategory[] = [];

    for (const [category, rule] of Object.entries(this.CATEGORY_RULES)) {
      let score = 0;

      for (const pattern of rule.patterns) {
        if (pattern.test(cleanText)) {
          score += 5;
        }
      }

      for (const kw of rule.keywords) {
        if (cleanText.includes(kw)) {
          score += 2;
        }
      }

      if (score > 0) {
        scores[category] = score;
        if (score >= 4) {
          detectedCategories.push(category as ProblemCategory);
        }
      }
    }

    // Determine primary category
    const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);

    if (sorted.length === 0 || sorted[0][1] < 2) {
      return {
        category: 'unknown',
        subtype: 'unknown_subtype',
        confidence: 0.3,
        isMixed: false,
        detectedCategories: [],
        reasons: ['No recognized travel problem indicators detected in text.'],
      };
    }

    const primaryCategory = sorted[0][0] as ProblemCategory;
    const primaryScore = sorted[0][1];
    const isMixed =
      detectedCategories.length > 1 &&
      sorted.length > 1 &&
      sorted[0][1] >= 5 &&
      sorted[1][1] >= 4 &&
      sorted[0][1] - sorted[1][1] <= 4;

    // Detect subtype within primary category
    const catRule =
      this.CATEGORY_RULES[primaryCategory as Exclude<ProblemCategory, 'mixed' | 'unknown'>];
    let detectedSubtype: ProblemSubtype = 'general_inquiry';

    if (catRule) {
      let bestSubScore = 0;
      for (const [subtype, triggers] of Object.entries(catRule.subtypes)) {
        for (const trig of triggers) {
          if (cleanText.includes(trig)) {
            const subScore = trig.split(' ').length * 2;
            if (subScore > bestSubScore) {
              bestSubScore = subScore;
              detectedSubtype = subtype as ProblemSubtype;
            }
          }
        }
      }

      // Default subtype if none specific matched
      if (detectedSubtype === 'general_inquiry') {
        const defaultSubtypes: Record<string, ProblemSubtype> = {
          flight: 'flight_delay',
          accommodation: 'general_inquiry',
          baggage: 'lost_baggage',
          transportation: 'missed_train',
          documents: 'lost_passport',
          financial: 'payment_failure',
          safety: 'urgent_assistance',
          general: 'language_barrier',
        };
        detectedSubtype = defaultSubtypes[primaryCategory] ?? 'general_inquiry';
      }
    }

    const normalizedCategory: ProblemCategory = isMixed ? 'mixed' : primaryCategory;
    const confidence = Math.min(0.95, Math.max(0.65, primaryScore / 10));

    return {
      category: normalizedCategory,
      subtype: detectedSubtype,
      confidence,
      isMixed,
      detectedCategories: detectedCategories.length > 0 ? detectedCategories : [primaryCategory],
      reasons: [
        `Identified ${primaryCategory} problem indicators with score ${primaryScore}.`,
        ...(isMixed
          ? [`Multiple overlapping domains detected: ${detectedCategories.join(', ')}.`]
          : []),
      ],
    };
  }

  public async classifyWithAiEnrichment(text: string): Promise<ClassificationResult> {
    const base = this.classify(text);

    // If deterministic rules already achieved high confidence, return immediately
    if (base.confidence >= 0.65 && base.category !== 'unknown') {
      return base;
    }

    // Only attempt Groq AI enrichment with a strict 2000ms timeout
    const aiClient =
      groqClient.isConfigured() && !groqClient.isRateLimited()
        ? groqClient
        : null;

    if (aiClient) {
      try {
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('AI classification timeout')), 2000),
        );

        const prompt = `Classify this traveler problem into a JSON object:
Category options: flight, accommodation, baggage, transportation, documents, financial, safety, general, mixed, unknown.
Text: "${text.replace(/"/g, "'")}"
Output strictly valid JSON with keys: category, subtype, confidence, summary`;

        const aiPromise = aiClient.generateText(
          prompt,
          'You are an expert travel problem triage specialist.',
        );
        const raw = await Promise.race([aiPromise, timeoutPromise]);
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as {
            category?: string;
            subtype?: string;
            confidence?: number;
          };
          if (parsed.category && parsed.category in this.CATEGORY_RULES) {
            return {
              category: base.isMixed ? 'mixed' : (parsed.category as ProblemCategory),
              subtype: (parsed.subtype as ProblemSubtype) || base.subtype,
              confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.9,
              isMixed: base.isMixed,
              detectedCategories: base.detectedCategories,
              reasons: [...base.reasons, 'Enriched by AI classification analysis.'],
            };
          }
        }
      } catch (err) {
        logger.debug(`AI classification skipped: ${(err as Error).message}`);
      }
    }

    return base;
  }
}

export const problemClassifierService = new ProblemClassifierService();
