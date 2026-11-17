/**
 * Pronunciation & Romanization service.
 */

import { groqContextProvider } from '../providers/groq-context.provider.js';
import { PronunciationResult } from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';

// Common Japanese Hiragana/Katakana to Romaji mapping table
const KANA_TO_ROMAJI: Record<string, string> = {
  あ: 'a',
  い: 'i',
  う: 'u',
  え: 'e',
  お: 'o',
  か: 'ka',
  き: 'ki',
  く: 'ku',
  け: 'ke',
  こ: 'ko',
  さ: 'sa',
  し: 'shi',
  す: 'su',
  せ: 'se',
  そ: 'so',
  た: 'ta',
  ち: 'chi',
  つ: 'tsu',
  て: 'te',
  と: 'to',
  な: 'na',
  に: 'ni',
  ぬ: 'nu',
  ね: 'ne',
  の: 'no',
  は: 'ha',
  ひ: 'hi',
  ふ: 'fu',
  へ: 'he',
  ほ: 'ho',
  ま: 'ma',
  み: 'mi',
  む: 'mu',
  め: 'me',
  も: 'mo',
  や: 'ya',
  ゆ: 'yu',
  よ: 'yo',
  ら: 'ra',
  り: 'ri',
  る: 'ru',
  れ: 're',
  ろ: 'ro',
  わ: 'wa',
  を: 'wo',
  ん: 'n',
  が: 'ga',
  ぎ: 'gi',
  ぐ: 'gu',
  げ: 'ge',
  ご: 'go',
  ざ: 'za',
  じ: 'ji',
  ず: 'zu',
  ぜ: 'ze',
  ぞ: 'zo',
  だ: 'da',
  ぢ: 'ji',
  づ: 'zu',
  で: 'de',
  ど: 'do',
  ば: 'ba',
  び: 'bi',
  ぶ: 'bu',
  べ: 'be',
  ぼ: 'bo',
  ぱ: 'pa',
  ぴ: 'pi',
  ぷ: 'pu',
  ぺ: 'pe',
  ぽ: 'po',
};

// Common travel phrase phonetic mappings for instant zero-latency responses
const CURATED_PRONUNCIATION_MAP: Record<
  string,
  { romanization: string; ipa: string; syllables: string[] }
> = {
  こんにちは: {
    romanization: 'Konnichiwa',
    ipa: 'ko̞ɲɲiʨiɰᵝa̠',
    syllables: ['Kon', 'ni', 'chi', 'wa'],
  },
  'こんにちは。': {
    romanization: 'Konnichiwa',
    ipa: 'ko̞ɲɲiʨiɰᵝa̠',
    syllables: ['Kon', 'ni', 'chi', 'wa'],
  },
  '最寄りの駅はどこですか？': {
    romanization: 'Moyori no eki wa doko desu ka?',
    ipa: 'mo̞jo̞ɾi no̞ e̞kʲi ɰᵝa̠ do̞ko̞ de̞sɨᵝ ka̠',
    syllables: ['Mo', 'yo', 'ri', 'no', 'e', 'ki', 'wa', 'do', 'ko', 'de', 'su', 'ka'],
  },
  最寄りの駅はどこですか: {
    romanization: 'Moyori no eki wa doko desu ka?',
    ipa: 'mo̞jo̞ɾi no̞ e̞kʲi ɰᵝa̠ do̞ko̞ de̞sɨᵝ ka̠',
    syllables: ['Mo', 'yo', 'ri', 'no', 'e', 'ki', 'wa', 'do', 'ko', 'de', 'su', 'ka'],
  },
  '一番近い駅はどこですか？': {
    romanization: 'Ichiban chikai eki wa doko desu ka?',
    ipa: 'it͡ɕibaɴ t͡ɕikai eki ɰᵝa̠ do̞ko̞ de̞sɨᵝ ka̠',
    syllables: ['I', 'chi', 'ban', 'chi', 'kai', 'e', 'ki', 'wa', 'do', 'ko', 'de', 'su', 'ka'],
  },
  一番近い駅はどこですか: {
    romanization: 'Ichiban chikai eki wa doko desu ka?',
    ipa: 'it͡ɕibaɴ t͡ɕikai eki ɰᵝa̠ do̞ko̞ de̞sɨᵝ ka̠',
    syllables: ['I', 'chi', 'ban', 'chi', 'kai', 'e', 'ki', 'wa', 'do', 'ko', 'de', 'su', 'ka'],
  },
  新宿駅までお願いします: {
    romanization: 'Shinjuku-eki made onegaishimasu',
    ipa: 'ɕiɲdʑɯᵝkɯᵝe̞kʲi ma̠de̞ o̞ne̞ɡa̠iɕi ma̠sɨᵝ',
    syllables: ['Shin', 'ju', 'ku', 'e', 'ki', 'ma', 'de', 'o', 'ne', 'gai', 'shi', 'ma', 'su'],
  },
  ありがとうございます: {
    romanization: 'Arigatou gozaimasu',
    ipa: 'a̠ɾʲiɡa̠to̞ː ɡo̞za̠ima̠sɨᵝ',
    syllables: ['A', 'ri', 'ga', 'tou', 'go', 'zai', 'ma', 'su'],
  },
  すみません: {
    romanization: 'Sumimasen',
    ipa: 'sɨᵝmʲima̠se̞ɴ',
    syllables: ['Su', 'mi', 'ma', 'sen'],
  },
  '英語を話せますか？': {
    romanization: 'Eigo o hanasemasu ka?',
    ipa: 'eːɡo o hanasemasu ka',
    syllables: ['Ei', 'go', 'o', 'ha', 'na', 'se', 'ma', 'su', 'ka'],
  },
  'Où est la gare la plus proche ?': {
    romanization: 'Où est la gare la plus proche ?',
    ipa: 'u ɛ la ɡaʁ la ply pʁɔʃ',
    syllables: ['Où', 'est', 'la', 'gare', 'la', 'plus', 'proche'],
  },
  'Merci beaucoup': {
    romanization: 'Merci beaucoup',
    ipa: 'mɛʁ.si bo.ku',
    syllables: ['Mer', 'ci', 'beau', 'coup'],
  },
  '¿Dónde está la estación de tren más cercana?': {
    romanization: '¿Dónde está la estación de tren más cercana?',
    ipa: 'ˈdonde esˈta la estaˈsjon de tɾen mas seɾˈkana',
    syllables: [
      'Dón',
      'de',
      'es',
      'tá',
      'la',
      'es',
      'ta',
      'ción',
      'de',
      'tren',
      'más',
      'cer',
      'ca',
      'na',
    ],
  },
  'Muchas gracias': {
    romanization: 'Muchas gracias',
    ipa: 'ˈmutʃas ˈɣɾasjas',
    syllables: ['Mu', 'chas', 'gra', 'cias'],
  },
};

export class PronunciationService {
  /**
   * Generates pronunciation guides, romanization, and phonetic syllables.
   */
  public async getPronunciationGuide(
    text: string,
    targetLanguage = 'JA',
  ): Promise<PronunciationResult> {
    const cleanText = text.trim();
    const normalizedLang = LanguageUtils.normalizeTargetLanguage(targetLanguage);

    // 1. Check curated high-frequency dictionary
    const cached = CURATED_PRONUNCIATION_MAP[cleanText];
    if (cached) {
      return {
        originalText: cleanText,
        language: normalizedLang,
        romanization: cached.romanization,
        ipaPhonetics: cached.ipa,
        syllables: cached.syllables,
        audioAvailable: false,
        formalityAlternatives: {
          formal: cleanText,
          informal: cleanText,
        },
      };
    }

    // 2. Query Groq intelligence if available
    const groqGuide = await groqContextProvider.getPronunciation(cleanText, normalizedLang);
    if (groqGuide && groqGuide.transliteration) {
      return {
        originalText: cleanText,
        language: normalizedLang,
        romanization: groqGuide.transliteration,
        ipaPhonetics: groqGuide.phonetics,
        syllables:
          groqGuide.syllables.length > 0
            ? groqGuide.syllables
            : this.deriveSyllables(groqGuide.transliteration),
        audioAvailable: false,
        formalityAlternatives: {
          formal: cleanText,
          informal: cleanText,
        },
      };
    }

    // 3. Fallback deterministic transliteration
    const fallbackRoman = this.fallbackTransliteration(cleanText, normalizedLang);
    const syllables = this.deriveSyllables(fallbackRoman);

    return {
      originalText: cleanText,
      language: normalizedLang,
      romanization: fallbackRoman,
      ipaPhonetics: fallbackRoman,
      syllables,
      audioAvailable: false,
    };
  }

  private fallbackTransliteration(text: string, _language: string): string {
    const script = LanguageUtils.detectScript(text);

    if (script === 'japanese') {
      let romaji = '';
      for (const char of text) {
        romaji += KANA_TO_ROMAJI[char] ? KANA_TO_ROMAJI[char] + ' ' : char;
      }
      return romaji.trim().replace(/\s+/g, ' ') || text;
    }

    // For Latin scripts, text is already in Latin alphabet
    return text;
  }

  private deriveSyllables(text: string): string[] {
    const words = text.split(/[\s,.-]+/).filter(Boolean);
    const syllables: string[] = [];
    for (const word of words) {
      if (word.length <= 3) {
        syllables.push(word);
      } else {
        // Simple 2-3 char chunking for reading assistance
        for (let i = 0; i < word.length; i += 3) {
          syllables.push(word.slice(i, i + 3));
        }
      }
    }
    return syllables.slice(0, 16);
  }
}

export const pronunciationService = new PronunciationService();
