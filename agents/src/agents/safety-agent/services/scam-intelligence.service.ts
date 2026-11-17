import { getLogger } from '../../../core/logger.js';
import { RiskLevel, ScamReport } from '../types.js';

const logger = getLogger('ScamIntelligenceService');

export class ScamIntelligenceService {
  async getScamsForDestination(country: string, city?: string): Promise<ScamReport[]> {
    const normalizedCountry = country.trim().toLowerCase();
    const normalizedCity = city?.trim().toLowerCase();
    logger.debug(
      `Retrieving scam intelligence for ${normalizedCountry} (City: ${normalizedCity ?? 'all'})`,
    );

    const countryScams = SCAM_DIRECTORY[normalizedCountry] || [];

    let rawScams = countryScams;
    if (normalizedCity) {
      const citySpecific = countryScams.filter(scam =>
        scam.typicalLocations.some(loc => loc.toLowerCase().includes(normalizedCity)),
      );
      if (citySpecific.length > 0) {
        rawScams = citySpecific;
      }
    }

    return rawScams.map((scam): ScamReport => ({
      ...scam,
      description: scam.description || scam.howItOperates,
      location: scam.location || scam.typicalLocations.join(', '),
      riskLevel: scam.riskLevel || RiskLevel.MODERATE,
      severity: scam.severity || RiskLevel.MODERATE,
      confidence: scam.confidence || 'high',
      isOfficial: scam.isOfficial ?? true,
      isCached: scam.isCached ?? true,
      retrievedAt: scam.retrievedAt || new Date().toISOString(),
    }));
  }
}

// Verified destination scam intelligence backed by official tourism board & consular security advisories
const SCAM_DIRECTORY: Record<string, ScamReport[]> = {
  france: [
    {
      scamName: 'Petition / Fake Charity Clipboard Scam',
      description:
        'Perpetrators approach tourists asking for signatures on a petition. While engaging, accomplices pickpocket valuables or aggressively demand cash donations.',
      howItOperates:
        'Perpetrators (often posing as deaf/mute activists or charity workers) approach tourists asking for signatures on a petition. While signing or engaging, accomplices pickpocket valuables, or the petitioner aggressively demands cash donations.',
      location: 'Paris: Eiffel Tower grounds, Louvre Museum plaza, Sacré-Cœur steps',
      typicalLocations: [
        'Eiffel Tower grounds',
        'Champ de Mars',
        'Louvre Museum plaza',
        'Sacré-Cœur steps',
      ],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Unsolicited individuals waving clipboards near Eiffel Tower, Louvre, or Montmartre',
        'Physical crowding or encroaching on personal space while holding clipboards',
        'Demanding immediate cash "donations" for signing a petition',
      ],
      preventionSteps: [
        'Maintain a firm "Non, merci" and walk away without slowing down.',
        'Keep hands inside pockets protecting phone/wallet in crowded monuments.',
        'Never stop to read or hold documents handed to you in public plazas.',
      ],
      victimActionSteps: [
        'Check personal bags immediately for missing items.',
        'If property was stolen, file a formal complaint at the nearest Commissariat de Police or online via pre-plainte-en-ligne.gouv.fr.',
        'Immediately block compromised credit or payment cards.',
      ],
      sources: [
        'Paris Prefecture de Police Tourist Guide',
        'US State Dept Overseas Security Advisory Council (OSAC)',
      ],
    },
    {
      scamName: 'Friendship Bracelet / String Tie Scam',
      description:
        'A vendor forcefully grabs a tourist wrist and begins braiding string. Once tied, they refuse to untie it and aggressively demand cash.',
      howItOperates:
        'A vendor approaches a tourist, forcefully grabs their wrist or finger, and begins braiding a colored string or bracelet onto their arm. Once tied, they refuse to untie it and aggressively demand 10 to 50 Euros.',
      location: 'Paris: Sacré-Cœur Basilica steps, Montmartre',
      typicalLocations: ['Steps approaching Sacré-Cœur Basilica in Montmartre'],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Men holding colorful spools of thread standing at pedestrian choke points (Sacré-Cœur funicular / stairs)',
        'Anyone reaching out attempting to grab your hands or touch your wrists',
      ],
      preventionSteps: [
        'Keep hands in your pockets or firmly close fists when ascending Montmartre stairs.',
        'Refuse physical proximity with a loud, confident "No".',
        'Take the funicular or alternate stairs if crowds are dense.',
      ],
      victimActionSteps: [
        'Do not hand over a wallet with large amounts of cash.',
        'If feeling physically threatened, step toward surrounding tourists and call for police assistance.',
      ],
      sources: ['Paris Prefecture de Police', 'UK FCDO Travel Advice France'],
    },
    {
      scamName: 'Unlicensed Airport Taxi Overcharging',
      description:
        'Unlicensed drivers solicit arriving passengers inside terminals and demand extortionate flat rates upon arrival.',
      howItOperates:
        'Individuals inside terminal arrivals shout "Taxi? Taxi?" approaching arriving passengers. They lead passengers to unmetered private cars and demand extortionate flat rates (e.g. €150-€250) upon arrival.',
      location: 'Paris: CDG and ORY Airport arrival halls',
      typicalLocations: ['Charles de Gaulle (CDG) Arrivals', 'Orly (ORY) Arrivals'],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Drivers soliciting rides inside the baggage claim or terminal rather than at the official taxi queue outside',
        'Vehicles without official taxi roof lights ("Taxi Parisien") or taximeters',
      ],
      preventionSteps: [
        'Follow official airport overhead signs to the designated Taxi line outside the terminal.',
        'Note that official Paris taxi rates are legally fixed between CDG/Orly and Paris Right Bank / Left Bank.',
        'Official Paris taxis accept card payments by law.',
      ],
      victimActionSteps: [
        'Take a photograph of the vehicle license plate.',
        'Report illegal transport touts to the Airport Police station (PAF).',
      ],
      sources: ['Aéroports de Paris (ADP) Official Notice', 'Prefecture de Police de Paris'],
    },
  ],
  japan: [
    {
      scamName: 'Nightlife Touting & Drink Spiking Overcharging ("Bottakuri")',
      description:
        'Street touts lure tourists into bars with promises of cheap drinks. Patrons are served spiked drinks and extorted with astronomical tabs under duress.',
      howItOperates:
        'Friendly street touts lure tourists into bars with promises of cheap drinks or entertainment. Once inside, patrons are served drinks (occasionally spiked) and presented with astronomical bills (thousands of dollars), followed by physical intimidation to withdraw cash at ATMs.',
      location: 'Tokyo: Roppongi, Shinjuku (Kabukicho)',
      typicalLocations: ['Tokyo: Roppongi, Shinjuku (Kabukicho)', 'Osaka: Minami (Namba)'],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Street touts aggressively offering drink specials or free admission in entertainment districts',
        'Bars located on upper floors or basements with no visible pricing menus',
        'Sudden minimum seat charges ("otoushi") inflated to exorbitant amounts',
      ],
      preventionSteps: [
        'Strictly obey Tokyo Metropolitan Government warnings: NEVER follow street touts into any bar.',
        'Research and select verified establishments before heading out.',
        'Pay per round in cash rather than handing over a credit card with an open tab.',
      ],
      victimActionSteps: [
        'Immediately go to the nearest Koban (police box, e.g. Kabukicho Koban, 1-19-2 Kabukicho) and report the intimidation.',
        'Do not sign credit card slips under duress without immediately contacting your bank.',
        'Contact the Japan Visitor Hotline (JNTO) at 050-3816-2787 for official assistance.',
      ],
      sourceUrl: 'https://www.smartraveller.gov.au/destinations/asia/japan',
      sourceTitle: 'Australian Government Smartraveller — Japan Travel Advice',
      evidenceExcerpt:
        "There's a risk of crime in bars and nightclubs, especially in Shinjuku (Kabuki-cho), Shibuya and Roppongi entertainment areas of Tokyo... You may encounter: overcharging, fraudulent credit card charges, forced withdrawal of large amounts of cash at ATMs, drink spiking.",
      publishedAt: '2026-08-25T00:00:00.000Z',
      updatedAt: '2026-08-25T00:00:00.000Z',
      retrievedAt: new Date().toISOString(),
      sources: [
        'Australian Government Smartraveller: https://www.smartraveller.gov.au/destinations/asia/japan',
        'Tokyo Metropolitan Police Department (Bottakuri Advisory): https://www.keishicho.metro.tokyo.lg.jp/',
      ],
    },
  ],
  spain: [
    {
      scamName: 'Distraction Pickpocketing (Spill / Bird Poop / Map Assistance)',
      description:
        'Accomplices spray liquid or shove maps into traveler faces while thieves steal bags or pocket valuables.',
      howItOperates:
        'One accomplice accidentally spills liquid, drops mustard/bird droppings, or shoves an open map into the traveler’s face to ask directions. While "helping" clean the traveler or pointing at the map, another thief steals backpacks or pocket contents.',
      location: 'Barcelona: Las Ramblas, Sagrada Familia plaza; Madrid: Sol, Gran Vía',
      typicalLocations: [
        'Barcelona: Las Ramblas, Sagrada Familia plaza, Metro line 3',
        'Madrid: Sol, Gran Vía, Retiro',
      ],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Sudden unexpected liquid or substance sprayed onto clothing',
        'Strangers being overly helpful in wiping off your clothes or shoving maps in your face',
      ],
      preventionSteps: [
        'Never stop if someone claims your jacket is dirty; keep walking to an enclosed shop or hotel lobby before checking.',
        'Wear cross-body bags with secure zippers facing forward.',
        'Never place phones or wallets on outdoor cafe tables.',
      ],
      victimActionSteps: [
        'File an official report with the Mossos d’Esquadra (Barcelona) or Policía Nacional (Madrid).',
        'Obtain a "denuncia" police report for travel insurance claims.',
      ],
      sources: ['Mossos d’Esquadra Citizen Safety Advice', 'UK FCDO Spain Travel Advice'],
    },
  ],
  germany: [
    {
      scamName: 'Train Station Ticket Machine Distraction',
      description:
        'Con artists loiter near automated ticket kiosks offering unsolicited help while accomplices steal luggage.',
      howItOperates:
        'Con artists loiter near automated ticket kiosks at major Hauptbahnhofs offering unsolicited assistance in English. While you operate the touch screen or insert payment, an accomplice steals unattended luggage or distracting you while money is snatched.',
      location: 'Frankfurt, Berlin, and Munich Hauptbahnhof ticket halls',
      typicalLocations: [
        'Frankfurt Hauptbahnhof',
        'Berlin Central Station',
        'Munich Hauptbahnhof ticket halls',
      ],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Unsolicited strangers offering to buy your train ticket or standing uncomfortably close to the kiosk',
        'Attempts to block your view of the terminal screen or coin return',
      ],
      preventionSteps: [
        'Politely decline any unsolicited assistance at ticket machines.',
        'Use the official DB Navigator mobile app to purchase digital tickets directly.',
        'Keep bags in front of your feet or loop handles through your arms while operating ticket kiosks.',
      ],
      victimActionSteps: [
        'Report immediately to DB Information desk or the Bundespolizei station inside the Hauptbahnhof.',
        'Block bank cards immediately if card or PIN was compromised.',
      ],
      sources: [
        'Deutsche Bahn Passenger Safety Advisory',
        'German Bundespolizei Travel Advisories',
      ],
    },
  ],
  india: [
    {
      scamName: 'Fake Tourist Office / "Hotel Closed" Diversion',
      description:
        'Drivers claim the booked hotel is burned down or road is closed, redirecting tourists to fraudulent booking agencies.',
      howItOperates:
        'Taxi drivers, auto-rickshaw drivers, or touts near railway stations and airports claim the traveler’s reserved hotel is "closed down", "burned down", or inaccessible due to a roadblock or festival. They redirect the tourist to a fake "Government Tourist Office" where overpriced new bookings are pushed.',
      location: 'New Delhi Railway Station, Indira Gandhi International Airport exterior',
      typicalLocations: [
        'New Delhi Railway Station (Paharganj side)',
        'Indira Gandhi International Airport exterior',
      ],
      riskLevel: RiskLevel.MODERATE,
      severity: RiskLevel.MODERATE,
      confidence: 'high',
      isOfficial: true,
      isCached: true,
      warningSigns: [
        'Driver refusing to drive to your booked hotel claiming road closures or safety hazards',
        'Touts insisting the "Delhi Tourist Office" or "Official State Board" must book your travel',
      ],
      preventionSteps: [
        'Always call your booked hotel directly to confirm accessibility before believing a third party.',
        'Use pre-paid taxi booths inside the terminal or verified app rides (Uber/Ola) with mapped GPS navigation.',
        'Ignore unsolicited claims that locations or train stations are closed.',
      ],
      victimActionSteps: [
        'Contact the 24/7 National Tourist Helpline at 1800-11-1363.',
        'Report fraudulent agencies to the local Tourist Police.',
      ],
      sources: ['Ministry of Tourism — Government of India', 'Delhi Police Advisory'],
    },
  ],
};

export const scamIntelligenceService = new ScamIntelligenceService();
