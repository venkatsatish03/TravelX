import { ILocalGuide } from '../../../data/models/local-guide.types.js';
import {
  EtiquetteItem,
  TransitPassOption,
  LocalGuideAgentResult
} from '../../../shared/contracts/domain-payloads.schema.js';
import { SourceReference } from '../../../shared/contracts/agent-response.schema.js';
import {
  ILocalGuideProvider,
  LocalGuideProviderQuery,
  LocalGuideProviderResult
} from './local-guide-provider.interface.js';

export interface MockLocalGuideProviderOptions {
  providerName?: string;
  sourceType?: SourceReference['sourceType'];
  customGuides?: Record<string, ILocalGuide>;
  unavailableDestinationIds?: string[];
  simulateTimeout?: boolean;
  simulateError?: boolean;
  malformedPayloadsByDestination?: Record<string, unknown>;
  overrideVerifiedAt?: string;
  nowProvider?: () => Date;
}

function buildDefaultMockCatalog(): Record<string, ILocalGuide> {
  return {
    dst_chennai_in: {
      guideId: 'lg_mock_chennai_01',
      destinationId: 'dst_chennai_in',
      countryCode: 'IN',
      etiquetteAndRules: [
        {
          topic: 'Public Smoking Prohibition (COTPA Section 4)',
          ruleType: 'STATUTORY_LAW',
          guidanceText:
            'Smoking is prohibited by statutory law in all indoor public spaces, transit stations, beaches near civic zones, and enclosed dining venues across Tamil Nadu.',
          officialPenaltyIfApplicable: 'Statutory fine up to ₹200 per offense under COTPA 2003',
          sourceCitation: 'Cigarettes and Other Tobacco Products Act (COTPA) 2003, Section 4',
          lastVerifiedAt: '2026-10-28T00:00:00Z'
        },
        {
          topic: 'Marina Beach Evening Courtesy',
          ruleType: 'COURTESY_ADVICE',
          guidanceText:
            'Keep footwear and litter clear of shoreline walkways; photography of individuals requires verbal courtesy consent.',
          sourceCitation: 'Chennai Municipal Visitor Courtesy Advisory 2026',
          lastVerifiedAt: '2026-10-22T00:00:00Z'
        }
      ],
      tippingNorms: {
        restaurants: '5-10% customary when a service charge is absent on the itemized bill.',
        taxisAndRides: 'Round up metered fares by ₹10-20; app rides do not require mandatory tipping.',
        hotelStaff: '₹50-100 per bag for bell staff and ₹100-150/day for housekeeping.'
      },
      transitGuidance: {
        passOptions: [
          {
            passName: 'MTC ₹100 AC Bus Day Pass',
            transportModesCovered: ['RTC_BUS'],
            validityDuration: '1 Calendar Day',
            fareAmount: 100,
            currency: 'INR',
            whereToBuy: 'Authorized MTC conductors onboard and major bus terminus kiosks (CMB / Broadway)',
            validationRequirement: 'Carry photo ID matching pass issue stub and retain paper pass for onboard conductor inspection.'
          },
          {
            passName: 'CMRL Singara Chennai Smart Card (Pay-As-You-Go)',
            transportModesCovered: ['METRO', 'RTC_BUS'],
            validityDuration: 'Stored Value (Non-expiring balance)',
            fareAmount: 100,
            currency: 'INR',
            whereToBuy: 'Chennai Metro station ticket offices and authorized bank counters',
            validationRequirement: 'Tap card at entry and exit AFC gates; minimum stored balance required for gate release.'
          }
        ],
        generalAdvice:
          'Metro Rail avoids peak Anna Salai traffic delays; retain AFC card or bus ticket until exiting station concourse.'
      },
      scenarioPhrases: [
        {
          scenario: 'Requesting Receipt at Counter',
          phraseOriginal: 'தயவுசெய்து பில் கொடுங்கள்.',
          phoneticTransliteration: 'Thayavuseithu bill kodungal.',
          englishMeaning: 'Please give me the receipt / bill.'
        },
        {
          scenario: 'Asking for Accessibility Entrance',
          phraseOriginal: 'சக்கர நாற்காலி நுழைவாயில் எங்கே?',
          phoneticTransliteration: 'Sakkara naarkali nuzhaivaayil engay?',
          englishMeaning: 'Where is the wheelchair accessible entrance?'
        }
      ]
    },
    dst_goa_in: {
      guideId: 'lg_mock_goa_01',
      destinationId: 'dst_goa_in',
      countryCode: 'IN',
      etiquetteAndRules: [
        {
          topic: 'Mandatory Two-Wheeler Helmet Law',
          ruleType: 'STATUTORY_LAW',
          guidanceText:
            'Both rider and pillion passenger must wear BIS-certified helmets on all two-wheelers across Goa; white rental plates require valid license and helmet.',
          officialPenaltyIfApplicable: 'Statutory fine of ₹1,000 plus potential license suspension under Motor Vehicles Act',
          sourceCitation: 'Goa Traffic Police & Motor Vehicles Amendment Enforcement Rules 2026',
          lastVerifiedAt: '2026-10-25T00:00:00Z'
        },
        {
          topic: 'Prohibition on Glass Bottles on Beaches',
          ruleType: 'MANDATORY_REGULATION',
          guidanceText:
            'Carrying glass bottles or consuming alcohol in glass containers directly on public sands is prohibited.',
          officialPenaltyIfApplicable: 'Confiscation and tourist police spot fine up to ₹2,000',
          sourceCitation: 'Goa Tourist Places (Protection and Maintenance) Act Notification',
          lastVerifiedAt: '2026-10-20T00:00:00Z'
        },
        {
          topic: 'Church & Heritage Dress Norm',
          ruleType: 'CUSTOMARY_NORM',
          guidanceText:
            'Cover shoulders and knees before entering Old Goa basilicas and heritage churches; beachwear is inappropriate inside towns and markets.',
          sourceCitation: 'Goa Tourism Cultural Etiquette Handbook 2026',
          lastVerifiedAt: '2026-10-20T00:00:00Z'
        }
      ],
      tippingNorms: {
        restaurants: '5-10% if service charge is not already itemized.',
        taxisAndRides: 'Prepaid GoaMiles / airport counter rates are fixed; tipping ₹20-50 is optional for luggage assistance.',
        hotelStaff: '₹50-100 for porters and ₹100-200/day for resort housekeeping.'
      },
      transitGuidance: {
        passOptions: [
          {
            passName: 'Kadamba EV Shuttle Day Ticket (Panaji-Calangute)',
            transportModesCovered: ['RTC_BUS'],
            validityDuration: 'Single Corridor Day Pass',
            fareAmount: 150,
            currency: 'INR',
            whereToBuy: 'Panaji KTC Bus Stand counter and Kadamba Smart Transit app',
            validationRequirement: 'Scan QR or show stamped paper ticket to onboard KTC conductor upon boarding.'
          }
        ],
        generalAdvice:
          'Use regulated GoaMiles app or prepaid booths rather than un-metered taxis; note river ferries carry foot passengers free while vehicles pay terminal toll.'
      },
      scenarioPhrases: [
        {
          scenario: 'Asking for Metered or Fixed Taxi Fare',
          phraseOriginal: 'पणजीला जायला भाडे किती होईल?',
          phoneticTransliteration: 'Panajila jayla bhade kiti hoyil? (Konkani/Marathi)',
          englishMeaning: 'How much is the fare to Panaji?'
        },
        {
          scenario: 'Dietary Shellfish / Allergy Caution',
          phraseOriginal: 'कृपया कोळंबी किंवा मासे घालू नका.',
          phoneticTransliteration: 'Krupaya kolambi kinva maase ghaalu naka.',
          englishMeaning: 'Please do not add shrimp or fish.'
        }
      ]
    },
    dst_varanasi_in: {
      guideId: 'lg_mock_varanasi_01',
      destinationId: 'dst_varanasi_in',
      countryCode: 'IN',
      etiquetteAndRules: [
        {
          topic: 'Kashi Vishwanath Corridor Security & Camera Ban',
          ruleType: 'MANDATORY_REGULATION',
          guidanceText:
            'Mobile phones, cameras, smartwatches, and leather belts are restricted inside the inner sanctum security perimeter; deposit items at official lockers.',
          officialPenaltyIfApplicable: 'Security entry denial without priority re-entry slot',
          sourceCitation: 'Shri Kashi Vishwanath Temple Trust Security Circular 2026',
          lastVerifiedAt: '2026-10-30T00:00:00Z'
        },
        {
          topic: 'Ghat & Cremation Photography Sensitivity',
          ruleType: 'CUSTOMARY_NORM',
          guidanceText:
            'Do not photograph cremation ceremonies at Manikarnika or Harishchandra ghats; maintain quiet solemnity.',
          sourceCitation: 'Varanasi Municipal Heritage & Cultural Conduct Advisory 2026',
          lastVerifiedAt: '2026-10-18T00:00:00Z'
        }
      ],
      tippingNorms: {
        restaurants: '5-10% at sit-down dining; street food stalls do not expect tips.',
        taxisAndRides: 'Agree e-rickshaw/auto fare beforehand; rounding up by ₹10 is appreciated.',
        hotelStaff: '₹50-100 for luggage assistance at narrow alley properties.'
      },
      transitGuidance: {
        passOptions: [
          {
            passName: 'VCTSL City Electric Bus Smart Pass',
            transportModesCovered: ['RTC_BUS'],
            validityDuration: '1 Day Unlimited City Loops',
            fareAmount: 60,
            currency: 'INR',
            whereToBuy: 'Varanasi Cantt Junction Bus Bay and onboard Chalo conductor',
            validationRequirement: 'Tap Chalo smartcard or scan digital ticket upon boarding.'
          }
        ],
        generalAdvice:
          'Old City heritage lanes near Dashashwamedh Ghat are pedestrian-only during evening Arti; plan walking transfer from Godowlia intersection.'
      },
      scenarioPhrases: [
        {
          scenario: 'Asking Way to Dashashwamedh Ghat',
          phraseOriginal: 'दशाश्वमेध घाट जाने का रास्ता किधर है?',
          phoneticTransliteration: 'Dashashwamedh Ghat jaane ka raasta kidhar hai?',
          englishMeaning: 'Which way is Dashashwamedh Ghat?'
        },
        {
          scenario: 'Pure Vegetarian Food Request',
          phraseOriginal: 'क्या यह खाना शुद्ध शाकाहारी है?',
          phoneticTransliteration: 'Kya yeh khaana shuddh shaakaahaari hai?',
          englishMeaning: 'Is this food strictly vegetarian?'
        }
      ]
    },
    dst_paris_fr: {
      guideId: 'lg_mock_paris_01',
      destinationId: 'dst_paris_fr',
      countryCode: 'FR',
      etiquetteAndRules: [
        {
          topic: 'Mandatory Transit Ticket Validation Law',
          ruleType: 'STATUTORY_LAW',
          guidanceText:
            'Every Metro, RER, Bus, and Tram journey requires validated contactless Navigo tap or stamped paper ticket throughout the ride and until station exit.',
          officialPenaltyIfApplicable: 'Immediate statutory RATP/SNCF inspection fine of €35–€60 per unvalidated rider',
          sourceCitation: 'Île-de-France Mobilités & RATP Conditions of Carriage 2026',
          lastVerifiedAt: '2026-11-02T00:00:00Z'
        },
        {
          topic: 'Public Masking of Face Covering Restriction',
          ruleType: 'STATUTORY_LAW',
          guidanceText:
            'French statutory law prohibits concealing the face in public spaces except for approved medical, safety, or occupational exemptions.',
          officialPenaltyIfApplicable: 'Statutory fine up to €150 under French Law No. 2010-1192',
          sourceCitation: 'Service-Public.fr Civic Code Guidelines 2026',
          lastVerifiedAt: '2026-10-25T00:00:00Z'
        },
        {
          topic: 'Shop Greeting Courtesy ("Bonjour")',
          ruleType: 'CUSTOMARY_NORM',
          guidanceText:
            'Always greet shopkeepers, café staff, and ticket clerks with "Bonjour" (or "Bonsoir" after evening) before asking any question.',
          sourceCitation: 'Paris Je T’aime Visitor Etiquette Guide 2026',
          lastVerifiedAt: '2026-10-29T00:00:00Z'
        }
      ],
      tippingNorms: {
        restaurants: 'Statutory 15% service charge ("service compris") is included in menu prices; optional €1–€3 pourboire for table service.',
        taxisAndRides: 'Official Paris G7/metered taxis do not mandate tipping; rounding up by €1–€2 for luggage service is customary.',
        hotelStaff: '€2 per bag for bellhops and €2–€3 per night left in-room for housekeeping.'
      },
      transitGuidance: {
        passOptions: [
          {
            passName: 'Navigo Jour (Day Pass Zones 1-2)',
            transportModesCovered: ['METRO', 'RTC_BUS', 'TRAIN'],
            validityDuration: '1 Calendar Day (until 23:59)',
            fareAmount: 12.0,
            currency: 'EUR',
            whereToBuy: 'RATP station ticket machines, counters, or Île-de-France Mobilités mobile app',
            validationRequirement: 'Mandatory tap at every Metro/RER turnstile and onboard every bus/tram reader before departing station.'
          },
          {
            passName: 'Ticket Metro-Train-RER Single Ride (Digital / Navigo Easy)',
            transportModesCovered: ['METRO', 'TRAIN'],
            validityDuration: '2 Hours (within network transfer rules)',
            fareAmount: 2.5,
            currency: 'EUR',
            whereToBuy: 'Navigo Easy card reload (€2 card deposit) or Île-de-France Mobilités NFC app',
            validationRequirement: 'Validate contactless card on purple reader before entering paid transit zone; airport RER-B requires separate Airport ticket.'
          }
        ],
        generalAdvice:
          'Historic Paris Metro stations frequently have stairs without lifts; travelers with mobility needs should prioritize newer Line 14 or low-floor RATP buses.'
      },
      scenarioPhrases: [
        {
          scenario: 'Polite Greeting & Asking for Help',
          phraseOriginal: 'Bonjour, excusez-moi, pourriez-vous m’aider ?',
          phoneticTransliteration: 'Bohn-zhoor, ex-kyoo-zay mwah, poor-yay voo meh-day?',
          englishMeaning: 'Hello, excuse me, could you help me?'
        },
        {
          scenario: 'Checking Step-Free Transit Access',
          phraseOriginal: 'Y a-t-il un ascenseur pour accéder au quai ?',
          phoneticTransliteration: 'Ee ah-teel uhn ah-sahn-suhr poor ak-say-day oh kay?',
          englishMeaning: 'Is there an elevator to reach the platform?'
        },
        {
          scenario: 'Asking Vegetarian Option',
          phraseOriginal: 'Avez-vous un plat végétarien, s’il vous plaît ?',
          phoneticTransliteration: 'Ah-vay voo uhn plah vay-zhay-tah-ryehn, seel voo pleh?',
          englishMeaning: 'Do you have a vegetarian dish, please?'
        }
      ]
    }
  };
}

/**
 * Simulated mock knowledge provider for Local Guide data.
 * Tags every payload as `SIMULATED_MOCK`, never invents unknown destinations,
 * and exposes failure/timeout/staleness/malformed-data hooks for deterministic tests.
 */
export class MockLocalGuideProvider implements ILocalGuideProvider {
  public readonly providerName: string;
  private readonly sourceType: SourceReference['sourceType'];
  private readonly catalog: Record<string, ILocalGuide>;
  private readonly unavailableDestinationIds: Set<string>;
  private readonly malformedPayloadsByDestination: Record<string, unknown>;
  private simulateTimeoutFlag: boolean;
  private simulateErrorFlag: boolean;
  private overrideVerifiedAt?: string;
  private readonly nowProvider: () => Date;

  constructor(options?: MockLocalGuideProviderOptions) {
    this.providerName = options?.providerName ?? 'MockLocalGuideProvider';
    this.sourceType = options?.sourceType ?? 'SIMULATED_MOCK';
    this.catalog = {
      ...buildDefaultMockCatalog(),
      ...(options?.customGuides ?? {})
    };
    this.unavailableDestinationIds = new Set(options?.unavailableDestinationIds ?? []);
    this.malformedPayloadsByDestination = { ...(options?.malformedPayloadsByDestination ?? {}) };
    this.simulateTimeoutFlag = Boolean(options?.simulateTimeout);
    this.simulateErrorFlag = Boolean(options?.simulateError);
    this.overrideVerifiedAt = options?.overrideVerifiedAt;
    this.nowProvider = options?.nowProvider ?? (() => new Date());
  }

  public setSimulateTimeout(enabled: boolean): void {
    this.simulateTimeoutFlag = enabled;
  }

  public setSimulateError(enabled: boolean): void {
    this.simulateErrorFlag = enabled;
  }

  public setOverrideVerifiedAt(isoTimestamp?: string): void {
    this.overrideVerifiedAt = isoTimestamp;
  }

  public async fetchLocalGuide(query: LocalGuideProviderQuery): Promise<LocalGuideProviderResult> {
    const retrievedAt = query.nowIso ?? this.nowProvider().toISOString();

    if (this.simulateTimeoutFlag) {
      return {
        success: false,
        providerName: this.providerName,
        sourceType: this.sourceType,
        retrievedAt,
        errorCode: 'TIMEOUT',
        errorMessage: `Local guide upstream provider '${this.providerName}' timed out retrieving data for '${query.destinationId}'.`
      };
    }

    if (this.simulateErrorFlag || this.unavailableDestinationIds.has(query.destinationId)) {
      return {
        success: false,
        providerName: this.providerName,
        sourceType: this.sourceType,
        retrievedAt,
        errorCode: 'UNAVAILABLE',
        errorMessage: `Local guide upstream provider '${this.providerName}' is currently unavailable for '${query.destinationId}'.`
      };
    }

    if (Object.prototype.hasOwnProperty.call(this.malformedPayloadsByDestination, query.destinationId)) {
      return {
        success: true,
        rawGuidePayload: this.malformedPayloadsByDestination[query.destinationId],
        providerName: this.providerName,
        sourceType: this.sourceType,
        retrievedAt,
        errorCode: 'MALFORMED_RESPONSE'
      };
    }

    const baseGuide = this.catalog[query.destinationId];
    if (!baseGuide) {
      return {
        success: true,
        guide: undefined,
        providerName: this.providerName,
        sourceType: this.sourceType,
        retrievedAt,
        errorCode: 'NOT_FOUND'
      };
    }

    const clonedGuide: ILocalGuide = structuredClone(baseGuide);
    if (this.overrideVerifiedAt) {
      clonedGuide.etiquetteAndRules = clonedGuide.etiquetteAndRules.map((item) => ({
        ...item,
        lastVerifiedAt: this.overrideVerifiedAt!
      }));
      clonedGuide.updatedAt = this.overrideVerifiedAt;
    }

    return {
      success: true,
      guide: clonedGuide,
      providerName: this.providerName,
      sourceType: this.sourceType,
      retrievedAt,
      freshnessSeconds: 0
    };
  }

  public async getLocalCustoms(query: LocalGuideProviderQuery): Promise<EtiquetteItem[]> {
    const res = await this.fetchLocalGuide(query);
    if (!res.success || !res.guide) return [];
    return res.guide.etiquetteAndRules.filter(
      (item) => item.ruleType === 'CUSTOMARY_NORM' || item.ruleType === 'COURTESY_ADVICE'
    );
  }

  public async getVisitorRules(query: LocalGuideProviderQuery): Promise<EtiquetteItem[]> {
    const res = await this.fetchLocalGuide(query);
    if (!res.success || !res.guide) return [];
    return res.guide.etiquetteAndRules.filter(
      (item) => item.ruleType === 'STATUTORY_LAW' || item.ruleType === 'MANDATORY_REGULATION'
    );
  }

  public async getTippingGuidance(
    query: LocalGuideProviderQuery
  ): Promise<LocalGuideAgentResult['tippingNorms'] | null> {
    const res = await this.fetchLocalGuide(query);
    if (!res.success || !res.guide) return null;
    return res.guide.tippingNorms;
  }

  public async getTransitPassOptions(query: LocalGuideProviderQuery): Promise<{
    passOptions: TransitPassOption[];
    generalAdvice: string;
  } | null> {
    const res = await this.fetchLocalGuide(query);
    if (!res.success || !res.guide) return null;
    return res.guide.transitGuidance;
  }

  public async getCulturalPhrases(
    query: LocalGuideProviderQuery
  ): Promise<LocalGuideAgentResult['scenarioPhrases']> {
    const res = await this.fetchLocalGuide(query);
    if (!res.success || !res.guide) return [];
    return res.guide.scenarioPhrases;
  }
}

