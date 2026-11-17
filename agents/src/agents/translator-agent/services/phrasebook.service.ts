/**
 * Travel Phrasebook Service.
 * Provides curated, verified phrasebook entries across 15 travel categories.
 */

import { phrasebookRepository } from '../repositories/phrasebook.repository.js';
import { PhrasebookCategory, PhrasebookFavorite, PhrasebookItem } from '../types.js';

export const PHRASEBOOK_CATEGORIES: Array<{
  id: PhrasebookCategory;
  title: string;
  description: string;
}> = [
  {
    id: 'greetings',
    title: 'Greetings & Basics',
    description: 'Essential hello, thank you, and courteous pleasantries',
  },
  {
    id: 'airport',
    title: 'Airport & Flight',
    description: 'Check-in, boarding gates, and flight inquiries',
  },
  {
    id: 'immigration',
    title: 'Immigration & Customs',
    description: 'Entry border control and declaration phrases',
  },
  {
    id: 'hotel',
    title: 'Hotel & Lodging',
    description: 'Check-in, room amenities, and hospitality requests',
  },
  {
    id: 'restaurant',
    title: 'Restaurant & Dining',
    description: 'Ordering food, requesting bill, and dining etiquette',
  },
  {
    id: 'allergies',
    title: 'Food Allergies & Dietary',
    description: 'Severe food allergies and ingredient cautions',
  },
  {
    id: 'shopping',
    title: 'Shopping & Payments',
    description: 'Prices, tax-free forms, and payment methods',
  },
  {
    id: 'transportation',
    title: 'Public Transit & Rail',
    description: 'Subway lines, ticket machines, and transfers',
  },
  {
    id: 'taxi',
    title: 'Taxi & Rideshare',
    description: 'Directions to driver, drop-off spots, and payment',
  },
  {
    id: 'directions',
    title: 'Navigation & Directions',
    description: 'Asking for landmarks and pedestrian directions',
  },
  {
    id: 'medical',
    title: 'Medical & Pharmacy',
    description: 'Symptoms, pharmacies, and urgent doctor visits',
  },
  {
    id: 'emergencies',
    title: 'Emergencies & SOS',
    description: 'Immediate life safety and distress calls',
  },
  {
    id: 'police',
    title: 'Police Assistance',
    description: 'Reporting theft, police boxes (Koban), and incident reports',
  },
  {
    id: 'lost_passport',
    title: 'Lost Passport & Consulate',
    description: 'Emergency travel document and embassy reporting',
  },
  {
    id: 'lost_luggage',
    title: 'Lost Luggage & Baggage',
    description: 'Airport baggage service and transit tracking',
  },
];

export const CURATED_PHRASES: PhrasebookItem[] = [
  // Greetings
  {
    id: 'ph_greet_1',
    category: 'greetings',
    language: 'JA',
    originalPhrase: 'Hello / Good afternoon',
    translation: 'こんにちは',
    transliteration: 'Konnichiwa',
    pronunciation: 'Kohn-nee-chee-wah',
    formality: 'polite',
    context: 'Daytime greeting',
    tags: ['basics', 'greeting', 'hello'],
    isCurated: true,
  },
  {
    id: 'ph_greet_2',
    category: 'greetings',
    language: 'JA',
    originalPhrase: 'Thank you very much',
    translation: 'ありがとうございます',
    transliteration: 'Arigatou gozaimasu',
    pronunciation: 'Ah-ree-gah-toh goh-zai-mahs',
    formality: 'polite',
    context: 'Expressing gratitude to staff or locals',
    tags: ['basics', 'thank you', 'gratitude'],
    isCurated: true,
  },
  {
    id: 'ph_greet_3',
    category: 'greetings',
    language: 'JA',
    originalPhrase: 'Excuse me / I am sorry',
    translation: 'すみません',
    transliteration: 'Sumimasen',
    pronunciation: 'Soo-mee-mah-sen',
    formality: 'polite',
    context: 'Before asking questions or passing through crowds',
    tags: ['basics', 'excuse me', 'polite'],
    isCurated: true,
  },

  // Restaurant & Dining
  {
    id: 'ph_rest_1',
    category: 'restaurant',
    language: 'JA',
    originalPhrase: 'Excuse me, could we order please?',
    translation: 'すみません、注文をお願いします',
    transliteration: 'Sumimasen, chuumon o onegaishimasu',
    pronunciation: 'Soo-mee-mah-sen, choo-mohn oh oh-neh-gah-ee-shee-mahs',
    formality: 'polite',
    context: 'Calling staff to the table',
    tags: ['restaurant', 'order', 'dining'],
    isCurated: true,
  },
  {
    id: 'ph_rest_2',
    category: 'restaurant',
    language: 'JA',
    originalPhrase: 'Could we have the bill please?',
    translation: 'お会計をお願いします',
    transliteration: 'O-kaikei o onegaishimasu',
    pronunciation: 'Oh-kai-kay oh oh-neh-gah-ee-shee-mahs',
    formality: 'polite',
    context: 'Paying at table or register',
    tags: ['restaurant', 'bill', 'payment'],
    isCurated: true,
  },

  // Food Allergies
  {
    id: 'ph_allergy_1',
    category: 'allergies',
    language: 'JA',
    originalPhrase: 'I have a severe peanut allergy. Does this contain peanuts?',
    translation: 'ピーナッツアレルギーがあります。入っていますか？',
    transliteration: 'Piinattsu arerugii ga arimasu. Haitte imasu ka?',
    pronunciation: 'Pee-naht-tsoo ah-reh-roo-gee gah ah-ree-mahs. High-teh ee-mahs kah?',
    formality: 'formal',
    context: 'Critical allergy caution',
    tags: ['allergy', 'peanut', 'health', 'food'],
    isCurated: true,
  },
  {
    id: 'ph_allergy_2',
    category: 'allergies',
    language: 'JA',
    originalPhrase: 'I cannot eat shellfish / crustaceans.',
    translation: '甲殻類（エビ・カニ）が食べられません。',
    transliteration: 'Koukakurui (ebi, kani) ga taberaremasen.',
    pronunciation: 'Koh-kah-koo-roo-ee (eh-bee, kah-nee) gah tah-beh-rah-reh-mah-sen',
    formality: 'polite',
    context: 'Dietary restriction',
    tags: ['allergy', 'shellfish', 'seafood'],
    isCurated: true,
  },

  // Taxi & Transit
  {
    id: 'ph_taxi_1',
    category: 'taxi',
    language: 'JA',
    originalPhrase: 'Please take me to Shinjuku Station.',
    translation: '新宿駅までお願いします。',
    transliteration: 'Shinjuku-eki made onegaishimasu.',
    pronunciation: 'Sheen-joo-koo eh-kee mah-deh oh-neh-gah-ee-shee-mahs',
    formality: 'polite',
    context: 'Instructing taxi driver',
    tags: ['taxi', 'station', 'directions'],
    isCurated: true,
  },
  {
    id: 'ph_taxi_2',
    category: 'taxi',
    language: 'JA',
    originalPhrase: 'Please drop me off here.',
    translation: 'ここで降ろしてください。',
    transliteration: 'Koko de oroshite kudasai.',
    pronunciation: 'Koh-koh deh oh-roh-shee-teh koo-dah-sigh',
    formality: 'polite',
    context: 'Reaching destination',
    tags: ['taxi', 'stop', 'drop off'],
    isCurated: true,
  },

  // Transportation
  {
    id: 'ph_trans_1',
    category: 'transportation',
    language: 'JA',
    originalPhrase: 'Where is the nearest train station?',
    translation: '最寄りの駅はどこですか？',
    transliteration: 'Moyori no eki wa doko desu ka?',
    pronunciation: 'Moh-yoh-ree noh eh-kee wah doh-koh deh-soo kah?',
    formality: 'polite',
    context: 'Asking for transit directions',
    tags: ['transit', 'station', 'directions'],
    isCurated: true,
  },

  // Hotel
  {
    id: 'ph_hotel_1',
    category: 'hotel',
    language: 'JA',
    originalPhrase: 'I have a reservation under this name.',
    translation: 'この名前で予約しています。',
    transliteration: 'Kono namae de yoyaku shite imasu.',
    pronunciation: 'Koh-noh nah-mah-eh deh yoh-yah-koo shee-teh ee-mahs',
    formality: 'polite',
    context: 'Hotel check-in',
    tags: ['hotel', 'check-in', 'reservation'],
    isCurated: true,
  },

  // Emergencies & SOS
  {
    id: 'ph_emg_1',
    category: 'emergencies',
    language: 'JA',
    originalPhrase: 'Please call an ambulance! It is an emergency!',
    translation: '救急車を呼んでください！緊急です！',
    transliteration: 'Kyuukyuusha o yonde kudasai! Kinkyuu desu!',
    pronunciation: 'Kyoo-kyoo-shah oh yohn-deh koo-dah-sigh! Keen-kyoo deh-soo!',
    formality: 'urgent',
    context: 'Life-threatening medical emergency',
    tags: ['emergency', 'ambulance', 'urgent', '119'],
    isCurated: true,
  },

  // Police Assistance
  {
    id: 'ph_police_1',
    category: 'police',
    language: 'JA',
    originalPhrase: 'Where is the nearest police box (Koban)?',
    translation: '一番近い交番はどこですか？',
    transliteration: 'Ichiban chikai kouban wa doko desu ka?',
    pronunciation: 'Ee-chee-bahn chee-kai koh-bahn wah doh-koh deh-soo kah?',
    formality: 'polite',
    context: 'Seeking local police assistance',
    tags: ['police', 'koban', 'safety', '110'],
    isCurated: true,
  },

  // Lost Passport
  {
    id: 'ph_passport_1',
    category: 'lost_passport',
    language: 'JA',
    originalPhrase: 'I lost my passport. I need to report it to the police.',
    translation: 'パスポートを紛失しました。警察に届け出たいです。',
    transliteration: 'Pasupooto o funshitsu shimashita. Keisatsu ni todokedetai desu.',
    pronunciation:
      'Pah-soo-poh-toh oh foon-shee-tsoo shee-mah-shee-tah. Kay-sah-tsoo nee toh-doh-keh-deh-tie deh-soo',
    formality: 'formal',
    context: 'Embassy and police reporting',
    tags: ['passport', 'police', 'embassy', 'loss'],
    isCurated: true,
  },
];

export class PhrasebookService {
  public getCategories(): Array<{ id: PhrasebookCategory; title: string; description: string }> {
    return PHRASEBOOK_CATEGORIES;
  }

  public getPhrases(options?: {
    category?: PhrasebookCategory;
    language?: string;
    search?: string;
    limit?: number;
  }): PhrasebookItem[] {
    let list = [...CURATED_PHRASES];

    if (options?.category) {
      list = list.filter(p => p.category === options.category);
    }

    if (options?.language) {
      const normLang = options.language.toUpperCase().split(/[-_]/)[0];
      list = list.filter(p => p.language.startsWith(normLang));
    }

    if (options?.search && options.search.trim()) {
      const q = options.search.trim().toLowerCase();
      list = list.filter(
        p =>
          p.originalPhrase.toLowerCase().includes(q) ||
          p.translation.toLowerCase().includes(q) ||
          p.transliteration?.toLowerCase().includes(q) ||
          p.tags.some(t => t.toLowerCase().includes(q)),
      );
    }

    if (options?.limit && options.limit > 0) {
      list = list.slice(0, options.limit);
    }

    return list;
  }

  public getPhrasesForDestination(destinationCountry: string, language = 'JA'): PhrasebookItem[] {
    const normDest = destinationCountry.toLowerCase();
    if (normDest.includes('japan') || normDest === 'jp') {
      return this.getPhrases({ language: 'JA', limit: 12 });
    }
    return this.getPhrases({ language, limit: 12 });
  }

  public async addFavorite(
    userId: string,
    phraseId: string,
    category: PhrasebookCategory,
  ): Promise<PhrasebookFavorite> {
    return phrasebookRepository.addFavorite(userId, phraseId, category);
  }

  public async getFavorites(userId: string): Promise<PhrasebookItem[]> {
    const favs = await phrasebookRepository.getFavoritesByUser(userId);
    const phraseIds = new Set(favs.map(f => f.phraseId));
    return CURATED_PHRASES.filter(p => phraseIds.has(p.id)).map(p => ({
      ...p,
      isFavorite: true,
    }));
  }

  public async removeFavorite(userId: string, phraseId: string): Promise<boolean> {
    return phrasebookRepository.removeFavorite(userId, phraseId);
  }
}

export const phrasebookService = new PhrasebookService();
