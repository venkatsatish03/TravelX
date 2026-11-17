import { getLogger } from '../../../core/logger.js';
import { EmergencyContact } from '../types.js';

const logger = getLogger('EmergencyContactsService');

export const CITY_TO_COUNTRY: Record<string, string> = {
  tokyo: 'japan',
  osaka: 'japan',
  kyoto: 'japan',
  yokohama: 'japan',
  nagoya: 'japan',
  sapporo: 'japan',
  fukuoka: 'japan',
  kobe: 'japan',
  nara: 'japan',
  hiroshima: 'japan',
  paris: 'france',
  nice: 'france',
  lyon: 'france',
  marseille: 'france',
  toulouse: 'france',
  bordeaux: 'france',
  london: 'uk',
  manchester: 'uk',
  edinburgh: 'uk',
  birmingham: 'uk',
  glasgow: 'uk',
  liverpool: 'uk',
  'new york': 'usa',
  'new york city': 'usa',
  nyc: 'usa',
  'los angeles': 'usa',
  chicago: 'usa',
  'san francisco': 'usa',
  miami: 'usa',
  seattle: 'usa',
  boston: 'usa',
  'las vegas': 'usa',
  washington: 'usa',
  'washington dc': 'usa',
  madrid: 'spain',
  barcelona: 'spain',
  seville: 'spain',
  valencia: 'spain',
  malaga: 'spain',
  berlin: 'germany',
  munich: 'germany',
  frankfurt: 'germany',
  hamburg: 'germany',
  cologne: 'germany',
  delhi: 'india',
  'new delhi': 'india',
  mumbai: 'india',
  bangalore: 'india',
  bengaluru: 'india',
  chennai: 'india',
  kolkata: 'india',
  hyderabad: 'india',
};

export const COUNTRY_ALIASES: Record<string, { key: string; country: string }> = {
  japan: { key: 'japan', country: 'Japan' },
  jp: { key: 'japan', country: 'Japan' },
  jpn: { key: 'japan', country: 'Japan' },
  nippon: { key: 'japan', country: 'Japan' },
  nihon: { key: 'japan', country: 'Japan' },
  france: { key: 'france', country: 'France' },
  fr: { key: 'france', country: 'France' },
  fra: { key: 'france', country: 'France' },
  uk: { key: 'uk', country: 'United Kingdom' },
  'united kingdom': { key: 'uk', country: 'United Kingdom' },
  'great britain': { key: 'uk', country: 'United Kingdom' },
  britain: { key: 'uk', country: 'United Kingdom' },
  england: { key: 'uk', country: 'United Kingdom' },
  scotland: { key: 'uk', country: 'United Kingdom' },
  wales: { key: 'uk', country: 'United Kingdom' },
  gbr: { key: 'uk', country: 'United Kingdom' },
  usa: { key: 'usa', country: 'United States' },
  'united states': { key: 'usa', country: 'United States' },
  'united states of america': { key: 'usa', country: 'United States' },
  us: { key: 'usa', country: 'United States' },
  america: { key: 'usa', country: 'United States' },
  spain: { key: 'spain', country: 'Spain' },
  es: { key: 'spain', country: 'Spain' },
  esp: { key: 'spain', country: 'Spain' },
  españa: { key: 'spain', country: 'Spain' },
  espana: { key: 'spain', country: 'Spain' },
  germany: { key: 'germany', country: 'Germany' },
  de: { key: 'germany', country: 'Germany' },
  deu: { key: 'germany', country: 'Germany' },
  deutschland: { key: 'germany', country: 'Germany' },
  india: { key: 'india', country: 'India' },
  in: { key: 'india', country: 'India' },
  ind: { key: 'india', country: 'India' },
  bharat: { key: 'india', country: 'India' },
};

export function normalizeDestinationCountry(input?: string): {
  country: string;
  normalizedKey: string;
  isKnown: boolean;
} {
  if (!input || !input.trim()) {
    return { country: 'Unknown', normalizedKey: 'unknown', isKnown: false };
  }

  const raw = input.trim().toLowerCase();

  // 1. Direct match on Country Aliases
  if (COUNTRY_ALIASES[raw]) {
    return {
      country: COUNTRY_ALIASES[raw].country,
      normalizedKey: COUNTRY_ALIASES[raw].key,
      isKnown: true,
    };
  }

  // 2. Direct match on City
  if (CITY_TO_COUNTRY[raw]) {
    const key = CITY_TO_COUNTRY[raw];
    const countryName = COUNTRY_ALIASES[key]?.country || key;
    return { country: countryName, normalizedKey: key, isKnown: true };
  }

  // 3. Match parts (e.g. "Tokyo, Japan" or "Paris - France")
  const parts = raw.split(/[,;\-/]+/).map(p => p.trim()).filter(Boolean);
  // Check parts from right to left (country usually follows city)
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (COUNTRY_ALIASES[part]) {
      return {
        country: COUNTRY_ALIASES[part].country,
        normalizedKey: COUNTRY_ALIASES[part].key,
        isKnown: true,
      };
    }
    if (CITY_TO_COUNTRY[part]) {
      const key = CITY_TO_COUNTRY[part];
      const countryName = COUNTRY_ALIASES[key]?.country || key;
      return { country: countryName, normalizedKey: key, isKnown: true };
    }
  }

  // 4. Word boundary scan across whole text (only for distinctive aliases / country names, not 2-letter codes)
  for (const [alias, info] of Object.entries(COUNTRY_ALIASES)) {
    if (alias.length <= 2) continue; // Skip 2-letter codes like 'in', 'us', 'fr', 'de', 'es', 'jp' in general sentence scan
    const re = new RegExp(`\\b${alias}\\b`, 'i');
    if (re.test(raw)) {
      return { country: info.country, normalizedKey: info.key, isKnown: true };
    }
  }
  for (const [city, countryKey] of Object.entries(CITY_TO_COUNTRY)) {
    if (city.length <= 2) continue;
    const re = new RegExp(`\\b${city}\\b`, 'i');
    if (re.test(raw)) {
      const countryName = COUNTRY_ALIASES[countryKey]?.country || countryKey;
      return { country: countryName, normalizedKey: countryKey, isKnown: true };
    }
  }

  return { country: input.trim(), normalizedKey: raw, isKnown: false };
}

export function getLocalizedEmergencyGuidance(locationOrText?: string): {
  country: string | null;
  emergencyNotice: string;
  immediateActionNotice: string;
} {
  const norm = normalizeDestinationCountry(locationOrText);

  if (norm.isKnown) {
    switch (norm.normalizedKey) {
      case 'japan':
        return {
          country: 'Japan',
          emergencyNotice:
            'In Japan, dial 110 for Police (Keisatsu) and 119 for Ambulance or Fire emergency (Kyukyu/Shobou). For 24/7 multilingual tourist assistance, call the JNTO Japan Visitor Hotline at 050-3816-2787 (official tourism support, not an emergency police dispatch). In an immediate life-safety crisis, dial 110 or 119 directly before seeking consular support.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN JAPAN: Dial 110 for Police or 119 for Ambulance/Fire immediately. For non-life-threatening traveler assistance, contact the JNTO Visitor Hotline (050-3816-2787).',
        };
      case 'france':
        return {
          country: 'France',
          emergencyNotice:
            'In France, dial 17 for Police Nationale, 15 for SAMU (Medical Emergency), 18 for Sapeurs-Pompiers (Fire), or 112 for the European Emergency Number. In an immediate life-safety crisis, dial 17, 15, or 112 directly.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN FRANCE: Dial 17 for Police, 15 for SAMU, or 112 for European Emergency dispatch.',
        };
      case 'uk':
        return {
          country: 'United Kingdom',
          emergencyNotice:
            'In the United Kingdom, dial 999 for emergency services (Police, Ambulance, Fire), 101 for non-emergency police assistance, or 111 for urgent NHS medical advice.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN THE UK: Dial 999 immediately. Use 101 for non-emergency police reporting and 111 for non-emergency NHS triage.',
        };
      case 'usa':
        return {
          country: 'United States',
          emergencyNotice:
            'In the United States, dial 911 for emergency services (Police, Ambulance, Fire) or 311 for non-emergency municipal support.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN THE US: Dial 911 immediately. Use 311 for non-emergency municipal support.',
        };
      case 'spain':
        return {
          country: 'Spain',
          emergencyNotice:
            'In Spain, dial 112 for general emergencies, 091 for Policía Nacional, or +34 902 102 112 for the SATE Tourist Police Assistance Service.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN SPAIN: Dial 112 for unified emergency response or 091 for Policía Nacional.',
        };
      case 'germany':
        return {
          country: 'Germany',
          emergencyNotice:
            'In Germany, dial 110 for Police (Polizei) and 112 for Fire and Medical Emergencies (Feuerwehr/Rettungsdienst). For non-emergency on-call medical care, dial 116117.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN GERMANY: Dial 110 for Police or 112 for Fire/Ambulance dispatch.',
        };
      case 'india':
        return {
          country: 'India',
          emergencyNotice:
            'In India, dial 112 for unified national emergency response, 100 for Police, 108 for Ambulance, or 1800-11-1363 for the 24/7 Incredible India Tourist Helpline.',
          immediateActionNotice:
            'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY IN INDIA: Dial 112 for unified emergency response, 100 for Police, or 108 for Ambulance dispatch.',
        };
    }
  }

  return {
    country: null,
    emergencyNotice:
      'Destination country undetermined from context. In an immediate life-safety crisis, check local telecom notices, emergency signage, or hotel reception for local emergency dispatch numbers (or dial international emergency 112 where available), or contact your nearest embassy/consulate directly.',
    immediateActionNotice:
      'IN CASE OF IMMEDIATE LIFE-THREATENING EMERGENCY: Please consult local emergency signage, hotel front desk, or telecom operator to dial local police/ambulance dispatch directly.',
  };
}

export class EmergencyContactsService {
  async getContactsForDestination(
    country: string,
    city?: string,
    travelerNationality?: string,
  ): Promise<{ contacts: EmergencyContact[]; immediateActionNotice?: string }> {
    const rawLoc = city ? `${city}, ${country}` : country;
    const resolved = normalizeDestinationCountry(rawLoc);
    const normalizedCountry = resolved.isKnown ? resolved.normalizedKey : country.trim().toLowerCase();

    logger.debug(
      `Retrieving verified emergency contacts for ${normalizedCountry} (resolved from: '${country}', City: '${city ?? 'N/A'}')`,
    );

    const standardContacts = EMERGENCY_DIRECTORY[normalizedCountry];
    if (!standardContacts || standardContacts.length === 0) {
      return {
        contacts: [],
        immediateActionNotice:
          'Standard emergency contacts are not pre-indexed for this country. In an emergency, check local telecommunication emergency notices, hotel reception, or station signage immediately, or dial 112 where available.',
      };
    }

    const contacts: EmergencyContact[] = [...standardContacts];

    // If traveler nationality is specified and differs from destination country, resolve embassy
    if (travelerNationality && travelerNationality.trim().toLowerCase() !== normalizedCountry) {
      const embassy = this.resolveEmbassy(
        travelerNationality.trim().toLowerCase(),
        normalizedCountry,
      );
      if (embassy) {
        contacts.push(embassy);
      }
    }

    const guidance = getLocalizedEmergencyGuidance(normalizedCountry);

    return {
      contacts,
      immediateActionNotice: guidance.immediateActionNotice,
    };
  }

  private resolveEmbassy(nationality: string, destinationCountry: string): EmergencyContact | null {
    const key = `${nationality}->${destinationCountry}`;
    const embassy = EMBASSY_DIRECTORY[key];
    if (!embassy) {
      return null;
    }

    return {
      type: 'embassy',
      name: embassy.name,
      number: embassy.phone,
      isOfficial: true,
      verifiedAt: '2026-01-15T00:00:00.000Z',
      notes: embassy.notes,
      address: embassy.address,
    };
  }
}

// Verified emergency numbers directory from official government records
const EMERGENCY_DIRECTORY: Record<string, EmergencyContact[]> = {
  france: [
    {
      type: 'police',
      name: 'Police Nationale',
      number: '17',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Standard French Police emergency response',
    },
    {
      type: 'ambulance',
      name: 'SAMU (Medical Emergency)',
      number: '15',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Paramedic and emergency ambulance service',
    },
    {
      type: 'fire',
      name: 'Sapeurs-Pompiers',
      number: '18',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'helpline',
      name: 'European Emergency General Number',
      number: '112',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Multilingual operator reachable across EU/EEA',
    },
    {
      type: 'tourist_police',
      name: 'Paris Tourist Police Reception (Prefecture de Police)',
      number: '+33 1 53 71 53 71',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      address: '1 Rue de Lutèce, 75004 Paris',
    },
  ],
  japan: [
    {
      type: 'police',
      name: 'Japan Police Dispatch (Keisatsu)',
      number: '110',
      country: 'Japan',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['Japanese', 'English translation available'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      sourceUrl: 'https://www.npa.go.jp/english/',
      notes: 'Toll-free police dispatch. English-speaking operators available 24/7.',
    },
    {
      type: 'ambulance',
      name: 'Japan Emergency Medical Dispatch (Kyukyu)',
      number: '119',
      country: 'Japan',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['Japanese', 'Multilingual translation available in major prefectures'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      sourceUrl: 'https://www.fdma.go.jp/en/',
      notes: 'Toll-free emergency medical and ambulance services.',
    },
    {
      type: 'fire',
      name: 'Japan Fire Emergency Dispatch (Shobou)',
      number: '119',
      country: 'Japan',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['Japanese', 'Multilingual translation available in major prefectures'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      sourceUrl: 'https://www.fdma.go.jp/en/',
      notes: 'Toll-free emergency fire department dispatch.',
    },
    {
      type: 'tourist_assistance',
      name: 'Japan National Tourism Organization (JNTO) Japan Visitor Hotline',
      number: '050-3816-2787',
      country: 'Japan',
      coverageScope: 'National tourist assistance',
      operatingHours: '24/7, 365 days',
      languages: ['English', 'Chinese', 'Korean', 'Japanese'],
      isOfficial: true,
      verifiedAt: '2026-11-09T00:00:00.000Z',
      sourceUrl: 'https://faq.japan-travel.jnto.go.jp/en/plan/hotline/',
      notes:
        'Official 24/7 multilingual visitor hotline (English, Chinese, Korean, Japanese) for tourist guidance, accident assistance, and natural disaster emergencies. Operated by Japan National Tourism Organization (official tourism assistance, not a police agency).',
    },
  ],
  uk: [
    {
      type: 'police',
      name: 'Emergency Services (Police, Ambulance, Fire)',
      number: '999',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Direct emergency line across England, Scotland, Wales, and Northern Ireland',
    },
    {
      type: 'helpline',
      name: 'Non-Emergency Police Support',
      number: '101',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Report theft or incident when danger is not immediate',
    },
    {
      type: 'helpline',
      name: 'NHS Medical Advice Line',
      number: '111',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Urgent medical triage when not life-threatening',
    },
  ],
  'united kingdom': [
    {
      type: 'police',
      name: 'Emergency Services (Police, Ambulance, Fire)',
      number: '999',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'helpline',
      name: 'Non-Emergency Police Support',
      number: '101',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  spain: [
    {
      type: 'helpline',
      name: 'European Emergency Number',
      number: '112',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Standard Spanish emergency services dispatch',
    },
    {
      type: 'police',
      name: 'Policía Nacional',
      number: '091',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'tourist_police',
      name: 'SATE (Tourist Police Assistance Service)',
      number: '+34 902 102 112',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'English telephone reporting for foreign tourists',
    },
  ],
  germany: [
    {
      type: 'police',
      name: 'Polizei (German Police Emergency)',
      number: '110',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Direct emergency line for police assistance across Germany',
    },
    {
      type: 'ambulance',
      name: 'Feuerwehr und Rettungsdienst (Fire & Emergency Medical Services)',
      number: '112',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'European emergency number for fire and life-threatening medical emergencies',
    },
    {
      type: 'helpline',
      name: 'Ärztlicher Bereitschaftsdienst (On-Call Medical Helpline)',
      number: '116117',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Non-emergency medical care outside regular doctor office hours',
    },
  ],
  india: [
    {
      type: 'helpline',
      name: 'National Emergency Response Support System',
      number: '112',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Unified pan-India emergency number',
    },
    {
      type: 'police',
      name: 'Police Control Room',
      number: '100',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'ambulance',
      name: 'Medical Ambulance Emergency',
      number: '108',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'tourist_police',
      name: 'Incredible India Tourist Helpline (24/7 Toll Free)',
      number: '1800-11-1363',
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Multi-lingual tourist support and advisory',
    },
  ],
  usa: [
    {
      type: 'police',
      name: 'Emergency Services (Police, Ambulance, Fire)',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish', 'Multilingual tele-interpreter'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Unified nationwide emergency line for life-threatening emergencies.',
    },
    {
      type: 'ambulance',
      name: 'Emergency Medical Services (EMS)',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish', 'Multilingual translation available'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Paramedic and emergency ambulance response.',
    },
    {
      type: 'fire',
      name: 'Fire Department Dispatch',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'helpline',
      name: 'Non-Emergency Municipal / Community Support',
      number: '311',
      country: 'United States',
      coverageScope: 'Major Municipalities',
      operatingHours: '24/7 in major metropolitan areas',
      languages: ['English', 'Spanish'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Non-emergency city services and reporting.',
    },
  ],
  'united states': [
    {
      type: 'police',
      name: 'Emergency Services (Police, Ambulance, Fire)',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish', 'Multilingual tele-interpreter'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Unified nationwide emergency line for life-threatening emergencies.',
    },
    {
      type: 'ambulance',
      name: 'Emergency Medical Services (EMS)',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish', 'Multilingual translation available'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Paramedic and emergency ambulance response.',
    },
    {
      type: 'fire',
      name: 'Fire Department Dispatch',
      number: '911',
      country: 'United States',
      coverageScope: 'National',
      operatingHours: '24/7',
      languages: ['English', 'Spanish'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      type: 'helpline',
      name: 'Non-Emergency Municipal / Community Support',
      number: '311',
      country: 'United States',
      coverageScope: 'Major Municipalities',
      operatingHours: '24/7 in major metropolitan areas',
      languages: ['English', 'Spanish'],
      isOfficial: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      notes: 'Non-emergency city services and reporting.',
    },
  ],
};

const EMBASSY_DIRECTORY: Record<
  string,
  { name: string; phone: string; address: string; notes: string }
> = {
  'us->france': {
    name: 'Embassy of the United States in Paris',
    phone: '+33 1 43 12 22 22',
    address: '2 Avenue Gabriel, 75008 Paris, France',
    notes: '24/7 emergency consular assistance for US citizens',
  },
  'india->france': {
    name: 'Embassy of India in Paris',
    phone: '+33 1 40 50 70 70',
    address: '13-15 Rue Alfred Dehodencq, 75016 Paris, France',
    notes: '24/7 consular emergency helpline for Indian nationals',
  },
  'uk->france': {
    name: 'British Embassy Paris',
    phone: '+33 1 44 51 31 00',
    address: '35 Rue du Faubourg Saint-Honoré, 75008 Paris, France',
    notes: 'Consular emergency support for British nationals',
  },
  'us->japan': {
    name: 'Embassy of the United States in Tokyo',
    phone: '+81 3 3224 5000',
    address: '1-10-5 Akasaka, Minato-ku, Tokyo 107-8420, Japan',
    notes: 'American Citizen Services emergency line',
  },
  'india->japan': {
    name: 'Embassy of India in Tokyo',
    phone: '+81 3 3262 2391',
    address: '2-2-11 Kudan-Minami, Chiyoda-ku, Tokyo 102-0074, Japan',
    notes: 'Emergency consular assistance for Indian citizens',
  },
  'uk->japan': {
    name: 'British Embassy Tokyo',
    phone: '+81 3 5275 3200',
    address: 'No 1 Ichiban-cho, Chiyoda-ku, Tokyo 102-8381, Japan',
    notes: 'Consular emergency assistance for British nationals',
  },
};

export const emergencyContactsService = new EmergencyContactsService();
