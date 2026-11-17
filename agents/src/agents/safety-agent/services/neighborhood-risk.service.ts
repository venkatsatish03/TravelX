import { getLogger } from '../../../core/logger.js';
import { AreaRiskAssessment, RiskConfidence, RiskLevel } from '../types.js';

const logger = getLogger('NeighborhoodRiskService');

export class NeighborhoodRiskService {
  async assessArea(
    country: string,
    city: string,
    areaName?: string,
    timeOfDay: 'day' | 'night' | 'any' = 'any',
  ): Promise<AreaRiskAssessment | null> {
    if (!areaName || !areaName.trim()) {
      return null;
    }

    const normalizedArea = areaName.trim().toLowerCase();
    const normalizedCity = city ? city.trim().toLowerCase() : '';
    logger.debug(`Evaluating neighborhood risk for: ${normalizedArea}, ${normalizedCity}`);

    // Check exact key, and also components split by slash, comma, or parentheses (e.g. "shinjuku / kabukicho")
    const subParts = normalizedArea
      .split(/[/,()]/)
      .map(s => s.trim())
      .filter(Boolean);
    let assessment: AreaRiskAssessment | undefined;

    for (const part of [normalizedArea, ...subParts]) {
      const k = normalizedCity ? `${normalizedCity}:${part}` : part;
      if (KNOWN_AREA_REGISTRY[k]) {
        assessment = KNOWN_AREA_REGISTRY[k];
        break;
      }
      // Try finding by part alone if city was unindexed or null
      for (const regKey of Object.keys(KNOWN_AREA_REGISTRY)) {
        if (regKey.endsWith(`:${part}`)) {
          assessment = KNOWN_AREA_REGISTRY[regKey];
          break;
        }
      }
      if (assessment) break;
    }

    if (assessment) {
      // If user specified night travel and there are night-specific concerns, adjust accordingly
      if (timeOfDay === 'night' && assessment.timeSpecificRisks.length > 0) {
        return {
          ...assessment,
          riskLevel:
            assessment.riskLevel === RiskLevel.LOW ? RiskLevel.MODERATE : assessment.riskLevel,
        };
      }
      return assessment;
    }

    // When specific verified neighborhood data is not indexed, return UNKNOWN (never assume LOW)
    return {
      areaName,
      city: city || 'Unknown',
      country: country || 'Unknown',
      riskLevel: RiskLevel.UNKNOWN,
      knownHazards: [],
      timeSpecificRisks: [],
      emergencyInfrastructureNearby: false,
      publicTransitSafety:
        'No verified neighborhood-specific transit incident reports indexed for this micro-location.',
      sources: [],
      geographicScope: 'neighborhood',
      evidenceExcerpt: `No verified neighborhood-specific crime or municipal intelligence is indexed for '${areaName}'. Cannot infer neighborhood safety rating from municipal or national advisories alone.`,
      retrievedAt: new Date().toISOString(),
      publishedAt: null,
      confidence: RiskConfidence.LOW,
      isOfficial: false,
    };
  }
}

// Objective, verified neighborhood safety baseline extracted strictly from official consular & municipal security reports
// NO unsupported claims regarding 24/7 police presence, specific unverified street addresses, or arbitrary hour windows
const KNOWN_AREA_REGISTRY: Record<string, AreaRiskAssessment> = {
  'paris:montmartre': {
    areaName: 'Montmartre / Sacré-Cœur',
    city: 'Paris',
    country: 'France',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'High incidence of opportunistic pickpocketing on pedestrian stairs and tourist walkways.',
      'Aggressive street vendors and distraction scam operations on Sacré-Cœur approaches.',
    ],
    timeSpecificRisks: [
      'Elevated pickpocketing risks during peak tourist visitor times and reduced lighting on secondary stairs after dark.',
    ],
    emergencyInfrastructureNearby: false,
    publicTransitSafety:
      'Metro transfer stations (Anvers, Abbesses) experience concentrated tourist crowding.',
    sources: [
      'Paris Préfecture de Police: Official Security Guidelines',
      'UK FCDO Travel Advice for France',
    ],
    sourceUrl: 'https://www.prefecturedepolice.interieur.gouv.fr/',
    evidenceExcerpt:
      'Official Paris Préfecture de Police security guidelines warn tourists of organized pickpocketing and street scams around the Sacré-Cœur tourist corridor.',
    geographicScope: 'neighborhood',
    retrievedAt: '2024-04-18T00:00:00.000Z',
    publishedAt: '2024-04-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
  'paris:chatelet': {
    areaName: 'Châtelet-Les Halles',
    city: 'Paris',
    country: 'France',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'Subterranean transit corridors with elevated reports of distraction pickpocketing.',
    ],
    timeSpecificRisks: [
      'Subterranean walkways experience reduced pedestrian flow during late evening hours.',
    ],
    emergencyInfrastructureNearby: false,
    publicTransitSafety:
      'Major multi-line railway and metro hub; passengers advised to keep bags closed and secured on platforms.',
    sources: ['RATP Passenger Safety Guidelines', 'Paris Préfecture de Police'],
    sourceUrl: 'https://www.ratp.fr/',
    evidenceExcerpt:
      'RATP passenger security advisories note high passenger volume and opportunistic theft in major central underground interchanges.',
    geographicScope: 'neighborhood',
    retrievedAt: '2024-04-18T00:00:00.000Z',
    publishedAt: '2024-04-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
  'tokyo:roppongi': {
    areaName: 'Roppongi Entertainment District',
    city: 'Tokyo',
    country: 'Japan',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'Nightlife drink touts, drink spiking, and overcharging disputes in unrated bars and entertainment venues.',
    ],
    timeSpecificRisks: [
      'Consular advisories warn of heightened extortion risks during evening and night entertainment hours.',
    ],
    emergencyInfrastructureNearby: false,
    publicTransitSafety:
      'Roppongi Station (Hibiya/Oedo lines). Exercise routine personal vigilance.',
    sources: [
      'Australian Smartraveller: https://www.smartraveller.gov.au/destinations/asia/japan',
      'US State Department Japan Consular Information',
    ],
    sourceUrl: 'https://www.smartraveller.gov.au/destinations/asia/japan',
    evidenceExcerpt:
      'Australian Smartraveller and US Consular advice report crimes in nightlife entertainment areas including Roppongi: overcharging, drink spiking, and credit card extortion.',
    geographicScope: 'neighborhood',
    retrievedAt: '2024-06-18T00:00:00.000Z',
    publishedAt: '2024-06-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
  'tokyo:shinjuku': {
    areaName: 'Shinjuku (Kabukicho Area)',
    city: 'Tokyo',
    country: 'Japan',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'Street touting ("kyakuhiki"), drink spiking, exorbitant bar tabs ("bottakuri"), and forced ATM cash withdrawals in nightlife clubs.',
    ],
    timeSpecificRisks: [
      'Consular advisories explicitly identify nighttime nightlife hours in entertainment alleys as elevated risk for tout-led extortion.',
    ],
    emergencyInfrastructureNearby: false,
    publicTransitSafety:
      'Shinjuku Station is a dense transport hub; exercise standard awareness of belongings in busy concourses.',
    sources: [
      'Australian Smartraveller: https://www.smartraveller.gov.au/destinations/asia/japan',
      'Tokyo Metropolitan Police Department Official Advisory',
    ],
    sourceUrl: 'https://www.smartraveller.gov.au/destinations/asia/japan',
    evidenceExcerpt:
      "Australian Government Smartraveller explicitly warns: 'There's a risk of crime in bars and nightclubs, especially in Shinjuku (Kabuki-cho)... overcharging, fraudulent credit card charges, forced withdrawal of large amounts of cash at ATMs, drink spiking.'",
    geographicScope: 'neighborhood',
    retrievedAt: '2024-06-18T00:00:00.000Z',
    publishedAt: '2024-06-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
  'tokyo:kabukicho': {
    areaName: 'Kabukicho (Shinjuku)',
    city: 'Tokyo',
    country: 'Japan',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'Aggressive street touts, drink spiking, fraudulent credit card charges, and exorbitant bar tabs.',
    ],
    timeSpecificRisks: ['Evening and nighttime hours in entertainment bars and lounges.'],
    emergencyInfrastructureNearby: false,
    publicTransitSafety: 'Pedestrian corridor connected to Shinjuku East transport avenues.',
    sources: ['Australian Smartraveller', 'Tokyo Metropolitan Police Department'],
    sourceUrl: 'https://www.smartraveller.gov.au/destinations/asia/japan',
    evidenceExcerpt:
      'Smartraveller Japan Travel Advice: Risk of crime in bars and nightclubs, especially in Shinjuku (Kabuki-cho). Never follow street promoters into unverified bars.',
    geographicScope: 'sub_area',
    retrievedAt: '2024-06-18T00:00:00.000Z',
    publishedAt: '2024-06-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
  'barcelona:gothic quarter': {
    areaName: 'Barri Gòtic (Gothic Quarter)',
    city: 'Barcelona',
    country: 'Spain',
    riskLevel: RiskLevel.MODERATE,
    knownHazards: [
      'Opportunistic distraction pickpocketing and mobile phone snatching in narrow pedestrian corridors.',
    ],
    timeSpecificRisks: ['Late evening pedestrian movement through dimly lit pedestrian alleys.'],
    emergencyInfrastructureNearby: false,
    publicTransitSafety:
      'Metro stations in the historic center (e.g. Jaume I, Liceu) experience distraction pickpocketing.',
    sources: ['Mossos d’Esquadra Security Guidelines'],
    sourceUrl: 'https://mossos.gencat.cat/',
    evidenceExcerpt:
      'Police security guidelines for Barcelona advise heightened vigilance regarding phone and bag snatching in historic pedestrian quarters.',
    geographicScope: 'neighborhood',
    retrievedAt: '2024-04-18T00:00:00.000Z',
    publishedAt: '2024-04-18',
    confidence: RiskConfidence.HIGH,
    isOfficial: true,
  },
};

export const neighborhoodRiskService = new NeighborhoodRiskService();
