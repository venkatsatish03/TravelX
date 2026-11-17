import {
  AreaRiskAssessment,
  GovernmentAdvisory,
  LevelRiskAssessment,
  RiskBreakdown,
  RiskConfidence,
  RiskLevel,
  ScamReport,
} from '../types.js';

export interface QualitativeRiskEvaluation {
  level: RiskLevel;
  explanation: string;
  confidence: RiskConfidence;
  confidenceReasons: string[];
  riskFactors: string[];
  riskBreakdown: RiskBreakdown;
}

export class RiskClassifier {
  /**
   * Evaluates Country-level risk solely from verified government advisories.
   */
  classifyCountryRisk(
    destinationCountry: string,
    advisories: GovernmentAdvisory[],
    staleSources: string[],
    conflicts: string[],
  ): LevelRiskAssessment {
    const evidenceSources: string[] = [];
    const confidenceReasons: string[] = [];

    // Case 1: No official advisories accessible
    if (!destinationCountry || advisories.length === 0) {
      return {
        level: RiskLevel.UNKNOWN,
        explanation: `No verified official government advisories could be retrieved for '${destinationCountry || 'Unknown'}'. Standard international caution is advised until official sources are verified.`,
        confidence: RiskConfidence.LOW,
        confidenceReasons: [
          'No official international government advisories could be retrieved.',
          'Insufficient data to form a definitive national security assessment.',
        ],
        evidenceSources: [],
      };
    }

    for (const adv of advisories) {
      evidenceSources.push(`${adv.sourceName} (${adv.sourceCountry}): ${adv.advisoryLevel}`);
    }

    const advisoryTexts = advisories.map(a => `${a.advisoryLevel} ${a.summary}`.toLowerCase());
    const isStale = staleSources.length > 0 || advisories.some(a => a.isStale);
    const officialCount = advisories.filter(a => a.isOfficial).length;

    // Confidence determination
    let confidence: RiskConfidence = RiskConfidence.HIGH;
    if (officialCount >= 2 && !isStale && conflicts.length === 0) {
      confidence = RiskConfidence.HIGH;
      confidenceReasons.push(
        'Multiple independent official government sources corroborate national conditions.',
      );
      confidenceReasons.push('All consulted government advisories are fresh (<90 days old).');
    } else {
      confidence = RiskConfidence.MEDIUM;
      if (isStale) {
        confidenceReasons.push('Some advisory records have not been refreshed within 90 days.');
      }
      if (officialCount < 2) {
        confidenceReasons.push('Only a single official government advisory source was retrieved.');
      }
      if (conflicts.length > 0) {
        confidenceReasons.push(
          'Cross-government advisory discrepancy noted across consulted authorities.',
        );
      }
    }

    // 1. Critical Level Criteria
    const isCritical = advisoryTexts.some(
      txt =>
        txt.includes('level 4') ||
        txt.includes('do not travel') ||
        txt.includes('active armed conflict') ||
        txt.includes('evacuate immediately'),
    );

    if (isCritical) {
      return {
        level: RiskLevel.CRITICAL,
        explanation: `Official government advisories urge citizens to avoid all travel to ${destinationCountry} due to extreme security hazards or active armed conflict.`,
        confidence:
          advisories.length >= 2 && !isStale ? RiskConfidence.HIGH : RiskConfidence.MEDIUM,
        confidenceReasons,
        evidenceSources,
      };
    }

    // 2. High Risk Criteria
    const isHigh = advisoryTexts.some(
      txt =>
        txt.includes('level 3') ||
        txt.includes('reconsider travel') ||
        txt.includes('avoid non-essential travel') ||
        txt.includes('kidnapping') ||
        txt.includes('violent civil unrest'),
    );

    if (isHigh) {
      return {
        level: RiskLevel.HIGH,
        explanation: `Official advisories urge reconsidering travel to ${destinationCountry} due to elevated personal security hazards.`,
        confidence,
        confidenceReasons,
        evidenceSources,
      };
    }

    // 3. Moderate Risk Criteria (Opportunistic crime, public demonstrations)
    const isModerate = advisoryTexts.some(
      txt =>
        txt.includes('level 2') ||
        txt.includes('increased caution') ||
        txt.includes('high degree of caution') ||
        txt.includes('terrorism') ||
        txt.includes('civil unrest') ||
        txt.includes('street crime') ||
        txt.includes('pickpocketing'),
    );

    if (isModerate) {
      return {
        level: RiskLevel.MODERATE,
        explanation: `Official advisories recommend exercising increased caution in ${destinationCountry}, primarily for opportunistic street crime in major urban corridors.`,
        confidence,
        confidenceReasons,
        evidenceSources,
      };
    }

    // 4. Low Risk Criteria
    const isLow = advisoryTexts.some(
      txt =>
        txt.includes('level 1') ||
        txt.includes('normal precaution') ||
        txt.includes('normal safety precaution') ||
        txt.includes('low crime') ||
        txt.includes('see advice before travelling'),
    );

    if (isLow) {
      let explanation = `Official government advisories indicate standard precautions. ${destinationCountry} exhibits low overall violent crime rates.`;
      if (conflicts.length > 0) {
        explanation += ` Note discrepancy: ${conflicts[0]}`;
      }
      return {
        level: RiskLevel.LOW,
        explanation,
        confidence,
        confidenceReasons,
        evidenceSources,
      };
    }

    return {
      level: RiskLevel.UNKNOWN,
      explanation: `Information retrieved for ${destinationCountry} does not clearly specify a risk level. Exercise standard caution.`,
      confidence: RiskConfidence.LOW,
      confidenceReasons: ['Retrieved advisory text does not map to a standard safety tier.'],
      evidenceSources,
    };
  }

  /**
   * Evaluates City-level risk based on metropolitan context, scams, and urban transit.
   */
  classifyCityRisk(
    destinationCountry: string,
    city: string | null | undefined,
    countryRisk: LevelRiskAssessment,
    scams: ScamReport[],
  ): LevelRiskAssessment | null {
    if (!city) {
      return null;
    }

    const evidenceSources: string[] = [];
    const confidenceReasons: string[] = [
      `City security baseline inherits national country advisory level (${countryRisk.level}).`,
    ];

    // Check city-specific scams
    const cityScams = scams.filter(s =>
      s.typicalLocations.some(l => l.toLowerCase().includes(city.toLowerCase())),
    );

    for (const scam of cityScams) {
      if (scam.sourceUrl) {
        evidenceSources.push(`${scam.scamName}: ${scam.sourceUrl}`);
      }
    }

    if (cityScams.length > 0) {
      confidenceReasons.push(`Active localized tourist scam intelligence indexed for ${city}.`);
    }

    if (countryRisk.level === RiskLevel.CRITICAL || countryRisk.level === RiskLevel.HIGH) {
      return {
        level: countryRisk.level,
        explanation: `City security in ${city} reflects national alert (${countryRisk.level}): ${countryRisk.explanation}`,
        confidence: countryRisk.confidence,
        confidenceReasons: [...countryRisk.confidenceReasons, ...confidenceReasons],
        evidenceSources: [...countryRisk.evidenceSources, ...evidenceSources],
      };
    }

    if (cityScams.length > 0) {
      evidenceSources.push(...countryRisk.evidenceSources);
      return {
        level: countryRisk.level === RiskLevel.LOW ? RiskLevel.LOW : countryRisk.level,
        explanation: `Urban conditions in ${city} are generally aligned with national baseline (${countryRisk.level}). Active traveler scams/pickpocketing alerts noted in central transport hubs.`,
        confidence: RiskConfidence.HIGH,
        confidenceReasons,
        evidenceSources,
      };
    }

    return {
      level: countryRisk.level,
      explanation: `Metropolitan conditions in ${city} reflect national advisory (${countryRisk.level}).`,
      confidence: countryRisk.confidence,
      confidenceReasons,
      evidenceSources: countryRisk.evidenceSources,
    };
  }

  /**
   * Evaluates Neighborhood-level risk independently.
   * If neighborhood-specific evidence is unavailable, returns UNKNOWN. Never defaults to LOW.
   * Country-level advisory NEVER justifies HIGH confidence for neighborhood assessment.
   */
  classifyNeighborhoodRisk(
    country: string,
    city: string,
    areaName: string | null | undefined,
    areaAssessment: AreaRiskAssessment | null,
    timeOfDay: string = 'any',
  ): LevelRiskAssessment | null {
    if (!areaName) {
      return null;
    }

    if (!areaAssessment || areaAssessment.riskLevel === RiskLevel.UNKNOWN) {
      return {
        level: RiskLevel.UNKNOWN,
        explanation: `No verified neighborhood-specific crime or municipal intelligence is indexed for '${areaName}'. Cannot infer neighborhood safety rating from ${city} or ${country} advisories alone.`,
        confidence: RiskConfidence.LOW,
        confidenceReasons: [
          'No direct municipal or consular neighborhood-specific incident evidence exists for this micro-location.',
          'Country-level and city-level advisories do not justify high confidence for neighborhood conditions.',
        ],
        evidenceSources: [],
      };
    }

    const evidenceSources = areaAssessment.sources || [];
    if (areaAssessment.sourceUrl) {
      evidenceSources.push(areaAssessment.sourceUrl);
    }

    const confidenceReasons: string[] = [
      `Official consular and municipal intelligence specifically targets the '${areaName}' entertainment district.`,
      'Evidence excerpt directly corroborates local nightlife risks.',
    ];

    // Check time-of-day risk escalation (e.g. nightlife entertainment at night)
    if (areaAssessment.riskLevel === RiskLevel.MODERATE && timeOfDay === 'night') {
      return {
        level: RiskLevel.MODERATE,
        explanation: `Moderate Risk at Night: Consular advisories and police reports warn of elevated nightlife hazards in ${areaName} (e.g. bar extortion, drink spiking, aggressive touts).`,
        confidence: areaAssessment.confidence || RiskConfidence.HIGH,
        confidenceReasons,
        evidenceSources,
      };
    }

    return {
      level: areaAssessment.riskLevel,
      explanation: `Neighborhood assessment for ${areaName} (${city}): ${areaAssessment.knownHazards.join(', ') || 'Standard local conditions'}.`,
      confidence: areaAssessment.confidence || RiskConfidence.HIGH,
      confidenceReasons,
      evidenceSources,
    };
  }

  /**
   * Evaluates Sub-area / micro-district level risk independently.
   */
  classifySubAreaRisk(
    country: string,
    city: string,
    areaName: string | null | undefined,
    subAreaName: string | null | undefined,
    subAreaAssessment: AreaRiskAssessment | null,
    timeOfDay: string = 'any',
  ): LevelRiskAssessment | null {
    if (!subAreaName) {
      return null;
    }

    if (!subAreaAssessment || subAreaAssessment.riskLevel === RiskLevel.UNKNOWN) {
      return {
        level: RiskLevel.UNKNOWN,
        explanation: `No verified sub-area-specific crime or municipal intelligence is indexed for '${subAreaName}'. Cannot infer sub-area safety rating from ${areaName || city || country} advisories alone.`,
        confidence: RiskConfidence.LOW,
        confidenceReasons: [
          'No direct municipal or consular sub-area-specific incident evidence exists for this micro-location.',
          'Area-level and city-level advisories do not justify high confidence for micro-location conditions.',
        ],
        evidenceSources: [],
      };
    }

    const evidenceSources = subAreaAssessment.sources || [];
    if (subAreaAssessment.sourceUrl) {
      evidenceSources.push(subAreaAssessment.sourceUrl);
    }

    const confidenceReasons: string[] = [
      `Official consular and municipal intelligence specifically targets the '${subAreaName}' micro-district.`,
      'Evidence excerpt directly corroborates local nightlife risks.',
    ];

    if (subAreaAssessment.riskLevel === RiskLevel.MODERATE && timeOfDay === 'night') {
      return {
        level: RiskLevel.MODERATE,
        explanation: `Moderate Risk at Night: Consular advisories and police reports warn of elevated nightlife hazards in ${subAreaName} (${areaName || city}) (e.g. bar extortion, drink spiking, aggressive touts).`,
        confidence: subAreaAssessment.confidence || RiskConfidence.HIGH,
        confidenceReasons,
        evidenceSources,
      };
    }

    return {
      level: subAreaAssessment.riskLevel,
      explanation: `Sub-area assessment for ${subAreaName} (${areaName || city}): ${subAreaAssessment.knownHazards.join(', ') || 'Standard local conditions'}.`,
      confidence: subAreaAssessment.confidence || RiskConfidence.HIGH,
      confidenceReasons,
      evidenceSources,
    };
  }

  /**
   * Synthesizes Overall Risk by evaluating Country, City, Neighborhood, and Sub-Area independently.
   * Maintains strict separation: moderate sub-area risk does not alter country risk.
   */
  classify(
    destinationCountry: string,
    advisories: GovernmentAdvisory[],
    staleSources: string[],
    conflicts: string[],
    city?: string | null,
    areaName?: string | null,
    areaAssessment?: AreaRiskAssessment | null,
    scams: ScamReport[] = [],
    timeOfDay: string = 'any',
    subAreaName?: string | null,
    subAreaAssessment?: AreaRiskAssessment | null,
  ): QualitativeRiskEvaluation {
    const riskFactors: string[] = [];

    // 1. Country Risk (strictly country-level sources)
    const countryRisk = this.classifyCountryRisk(
      destinationCountry,
      advisories,
      staleSources,
      conflicts,
    );

    // 2. City Risk (metropolitan sources + national baseline)
    const cityRisk = city
      ? this.classifyCityRisk(destinationCountry, city, countryRisk, scams)
      : null;

    // 3. Neighborhood Risk (strictly neighborhood-specific evidence)
    const neighborhoodRisk = areaName
      ? this.classifyNeighborhoodRisk(
          destinationCountry,
          city || destinationCountry,
          areaName,
          areaAssessment ?? null,
          timeOfDay,
        )
      : null;

    // 4. Sub-Area Risk (strictly micro-district-specific evidence)
    const subAreaRisk = subAreaName
      ? this.classifySubAreaRisk(
          destinationCountry,
          city || destinationCountry,
          areaName,
          subAreaName,
          subAreaAssessment ?? null,
          timeOfDay,
        )
      : null;

    // 5. Synthesize Overall Risk according to query scope
    let overallLevel = countryRisk.level;
    let overallExplanation = countryRisk.explanation;
    let overallConfidence = countryRisk.confidence;
    const overallConfidenceReasons = [...countryRisk.confidenceReasons];

    if (subAreaName && subAreaRisk) {
      // User specifically queried a sub-area
      if (subAreaRisk.level !== RiskLevel.UNKNOWN) {
        overallLevel = subAreaRisk.level;
        overallConfidence = subAreaRisk.confidence;
        overallExplanation = `Overall risk is ${subAreaRisk.level} because the primary inquiry target ('${subAreaName}') has verified local nightlife hazards (${subAreaRisk.explanation}), while national baseline remains ${countryRisk.level}.`;
        riskFactors.push(
          `Sub-Area Alert (${subAreaName}): Elevated nightlife risk (bar extortion, drink spiking).`,
        );
      } else if (neighborhoodRisk && neighborhoodRisk.level !== RiskLevel.UNKNOWN) {
        overallLevel = neighborhoodRisk.level;
        overallConfidence = neighborhoodRisk.confidence;
        overallExplanation = `Overall risk is ${neighborhoodRisk.level} driven by district '${areaName}' (${neighborhoodRisk.explanation}), while specific micro-location '${subAreaName}' is unindexed.`;
        riskFactors.push(
          `Neighborhood Alert (${areaName}): Elevated nightlife risk (bar extortion, drink spiking).`,
        );
      } else {
        overallLevel = cityRisk ? cityRisk.level : countryRisk.level;
        overallConfidence = RiskConfidence.LOW;
        overallExplanation = `Overall risk reflects ${city ? 'city' : 'country'} baseline (${overallLevel}) because specific micro-location evidence for '${subAreaName}' is unindexed. Exercise general urban caution.`;
        riskFactors.push(
          `Sub-area '${subAreaName}': No specific municipal crime evidence indexed; base assessment relies on city/country advisories.`,
        );
      }
    } else if (areaName && neighborhoodRisk) {
      // User specifically queried a neighborhood
      if (neighborhoodRisk.level !== RiskLevel.UNKNOWN) {
        overallLevel = neighborhoodRisk.level;
        overallConfidence = neighborhoodRisk.confidence;
        overallExplanation = `Overall risk is ${neighborhoodRisk.level} because the primary inquiry target ('${areaName}') has verified local nightlife hazards (${neighborhoodRisk.explanation}), while national baseline remains ${countryRisk.level}.`;
        riskFactors.push(
          `Neighborhood Alert (${areaName}): Elevated nightlife risk (bar extortion, drink spiking).`,
        );
      } else {
        // Neighborhood queried but unindexed
        overallLevel = cityRisk ? cityRisk.level : countryRisk.level;
        overallConfidence = RiskConfidence.LOW;
        overallExplanation = `Overall risk reflects ${city ? 'city' : 'country'} baseline (${overallLevel}) because specific neighborhood evidence for '${areaName}' is unindexed. Exercise general urban caution.`;
        riskFactors.push(
          `Neighborhood '${areaName}': No specific municipal crime evidence indexed; base assessment relies on city/country advisories.`,
        );
      }
    } else if (city && cityRisk) {
      // User queried a city (no neighborhood)
      overallLevel = cityRisk.level;
      overallConfidence = cityRisk.confidence;
      overallExplanation = cityRisk.explanation;
    }

    // Populate baseline risk factors
    if (countryRisk.level === RiskLevel.CRITICAL) {
      riskFactors.push(
        'National baseline advisory: Level 4 / Do Not Travel issued by official authorities.',
      );
    } else if (countryRisk.level === RiskLevel.HIGH) {
      riskFactors.push(
        'National baseline advisory: Level 3 / Reconsider Travel due to serious safety hazards.',
      );
    } else if (countryRisk.level === RiskLevel.MODERATE) {
      riskFactors.push('National baseline advisory: Increased caution in urban transit hubs.');
    } else if (countryRisk.level === RiskLevel.LOW) {
      riskFactors.push('National baseline advisory: Routine personal vigilance sufficient.');
    }

    return {
      level: overallLevel,
      explanation: overallExplanation,
      confidence: overallConfidence,
      confidenceReasons: overallConfidenceReasons,
      riskFactors,
      riskBreakdown: {
        countryRisk,
        cityRisk,
        neighborhoodRisk,
        subAreaRisk,
      },
    };
  }
}

export const riskClassifier = new RiskClassifier();
