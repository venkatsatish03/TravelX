/**
 * Cultural & Situational Communication Intelligence Service.
 */

import { groqContextProvider } from '../providers/groq-context.provider.js';
import { CulturalCommunicationAdvice } from '../types.js';

// Curated travel cultural baselines for instant zero-latency responses
const CURATED_CULTURAL_GUIDES: Record<string, CulturalCommunicationAdvice> = {
  'restaurant:japan': {
    situation: 'Ordering food or addressing staff at a restaurant in Japan',
    targetLanguage: 'JA',
    recommendedPhrase: 'すみません、注文をお願いします (Sumimasen, chuumon o onegaishimasu)',
    literalMeaning: 'Excuse me, order please',
    naturalMeaning: 'Excuse me, we would like to order please',
    formalityLevel: 'polite / standard customer etiquette',
    culturalContext:
      'In Japan, waitstaff do not interrupt diner conversations. You are expected to raise your hand slightly and say "Sumimasen" or press the table call button (yobidashi bell).',
    nonVerbalCues: [
      'Raise hand to shoulder height',
      'Make brief eye contact',
      'Do not snap fingers or whistle',
    ],
    phrasesToAvoid: ['Hey! (Oi!)', 'Waiter! (Kyuuji!)'],
    alternativeWording: [
      'お会計をお願いします (O-kaikei o onegaishimasu - Can we have the bill please)',
    ],
    relevantCaution:
      'Never leave cash tips on the table; tipping is not practiced in Japan and can cause confusion.',
    source: 'verified',
  },
  'taxi:japan': {
    situation: 'Requesting a taxi driver to stop or proceed to a destination in Japan',
    targetLanguage: 'JA',
    recommendedPhrase: 'ここで降ろしてください (Koko de oroshite kudasai)',
    literalMeaning: 'Please let me off here',
    naturalMeaning: 'Please drop me off here',
    formalityLevel: 'polite',
    culturalContext:
      'Japanese taxi rear doors are operated automatically by the driver from the front seat. Never attempt to manually force the door open or closed.',
    nonVerbalCues: ['Wait for the door to open automatically before entering or stepping out'],
    phrasesToAvoid: ['Stop right now!'],
    alternativeWording: [
      'あの信号の先でお願いします (Ano shingou no saki de onegaishimasu - Just past that traffic light, please)',
    ],
    relevantCaution:
      'Have your hotel name written in Japanese or show Google Maps, as many drivers do not read English street names.',
    source: 'verified',
  },
  'allergy:japan': {
    situation: 'Communicating a severe food allergy (e.g. peanuts or shellfish) in Japan',
    targetLanguage: 'JA',
    recommendedPhrase:
      'ピーナッツアレルギーがあります。入っていますか？ (Piinattsu arerugii ga arimasu. Haitte imasu ka?)',
    literalMeaning: 'I have a peanut allergy. Is it in this?',
    naturalMeaning: 'I have a severe peanut allergy. Does this contain peanuts?',
    formalityLevel: 'formal / explicit medical caution',
    culturalContext:
      'Cross-contamination and hidden ingredients (like dashi fish broth, sesame oil, or soy sauce) are common in traditional culinary preparations. Always present an allergy card.',
    nonVerbalCues: [
      'Show a printed Japanese allergy card with Kanji and bold emergency warning text',
    ],
    phrasesToAvoid: ['I cannot eat nuts (too vague, specify exact allergy)'],
    alternativeWording: [
      'これにナッツ類は使われていますか？ (Kore ni nattsu-rui wa tsukawarete imasu ka? - Are nuts used in this?)',
    ],
    relevantCaution:
      'If the restaurant staff seems hesitant or cannot confirm, politely decline to order that dish.',
    source: 'verified',
  },
};

export class CulturalContextService {
  /**
   * Retrieves curated, verified situational advice if available for a given context.
   */
  public getCuratedAdvice(
    context?: string,
    targetLanguage = 'JA',
  ): CulturalCommunicationAdvice | null {
    if (!context || context === 'general') return null;
    const country = targetLanguage.toLowerCase().startsWith('ja') ? 'japan' : targetLanguage.toLowerCase();
    const ctxKey = `${context.toLowerCase().trim()}:${country}`;
    if (CURATED_CULTURAL_GUIDES[ctxKey]) {
      return { ...CURATED_CULTURAL_GUIDES[ctxKey], source: 'verified' };
    }

    const lower = context.toLowerCase().trim();
    if (country === 'japan') {
      if (lower === 'restaurant' || lower === 'food' || lower === 'dining') {
        return { ...CURATED_CULTURAL_GUIDES['restaurant:japan'], source: 'verified' };
      }
      if (lower === 'taxi' || lower === 'cab') {
        return { ...CURATED_CULTURAL_GUIDES['taxi:japan'], source: 'verified' };
      }
      if (lower === 'allergy') {
        return { ...CURATED_CULTURAL_GUIDES['allergy:japan'], source: 'verified' };
      }
    }
    return null;
  }

  /**
   * Retrieves situational communication etiquette and cultural context advice.
   */
  public async getAdvice(
    phrase: string,
    country = 'Japan',
    context?: string,
  ): Promise<CulturalCommunicationAdvice> {
    const situation = context || phrase;
    const targetLang = country.toLowerCase() === 'japan' ? 'JA' : country;
    return this.getSituationalEtiquette(situation, targetLang);
  }

  public async getSituationalEtiquette(
    situation: string,
    targetLanguage = 'JA',
  ): Promise<CulturalCommunicationAdvice> {
    const country = targetLanguage.toLowerCase().startsWith('ja') ? 'japan' : targetLanguage.toLowerCase();
    const key = `${situation.toLowerCase().trim()}:${country}`;

    // 1. Check curated high-confidence scenarios
    if (CURATED_CULTURAL_GUIDES[key]) {
      return { ...CURATED_CULTURAL_GUIDES[key], source: 'verified' };
    }

    // Match keyword categories only when user situation explicitly centers around them
    const lowerSit = situation.toLowerCase().trim();
    if (country === 'japan') {
      if (
        lowerSit.includes('restaurant') ||
        lowerSit.includes('dining') ||
        (lowerSit.includes('order') && !lowerSit.includes('border'))
      ) {
        return { ...CURATED_CULTURAL_GUIDES['restaurant:japan'], source: 'verified' };
      }
      if (lowerSit.includes('taxi') || lowerSit.includes('cab')) {
        return { ...CURATED_CULTURAL_GUIDES['taxi:japan'], source: 'verified' };
      }
      if (lowerSit.includes('allergy') || lowerSit.includes('peanut') || lowerSit.includes('shellfish')) {
        return { ...CURATED_CULTURAL_GUIDES['allergy:japan'], source: 'verified' };
      }
    }

    // 2. Query Groq intelligence if available
    const groqAdvice = await groqContextProvider.getSituationalEtiquette(situation, targetLanguage);
    if (groqAdvice) {
      return {
        ...groqAdvice,
        source: 'generated',
      };
    }

    // 3. Fallback generic advice
    return {
      situation,
      targetLanguage,
      recommendedPhrase: 'すみません、助けていただけますか？ (Sumimasen, tasukete itadakemasu ka?)',
      literalMeaning: 'Excuse me, could you please help me?',
      naturalMeaning: 'Excuse me, could you please assist me?',
      formalityLevel: 'polite',
      culturalContext:
        'Beginning with a polite apology ("Sumimasen") is standard etiquette before asking for assistance.',
      nonVerbalCues: [
        'Slight bow',
        'Show destination or question on smartphone screen if language barrier exists',
      ],
      phrasesToAvoid: ['Speaking loudly in English'],
      alternativeWording: ['お願いします (Onegaishimasu - Please)'],
      relevantCaution:
        'Speak clearly and patiently; carry translated written cards for important medical or emergency needs.',
      source: 'verified',
    };
  }
}

export const culturalContextService = new CulturalContextService();
