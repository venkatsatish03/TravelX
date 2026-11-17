import { ValidationError } from '../../../core/errors.js';

/**
 * Language normalization, script detection, and ISO code utilities.
 */

// DeepL Supported Source Languages (subset of standard ISO codes)
export const DEEPL_SOURCE_LANGUAGES = [
  'AR',
  'BG',
  'CS',
  'DA',
  'DE',
  'EL',
  'EN',
  'ES',
  'ET',
  'FI',
  'FR',
  'HU',
  'ID',
  'IT',
  'JA',
  'KO',
  'LT',
  'LV',
  'NB',
  'NL',
  'PL',
  'PT',
  'RO',
  'RU',
  'SK',
  'SL',
  'SV',
  'TR',
  'UK',
  'ZH',
] as const;

// DeepL Supported Target Languages (requires region codes for EN and PT)
export const DEEPL_TARGET_LANGUAGES = [
  'AR',
  'BG',
  'CS',
  'DA',
  'DE',
  'EL',
  'EN-GB',
  'EN-US',
  'ES',
  'ET',
  'FI',
  'FR',
  'HU',
  'ID',
  'IT',
  'JA',
  'KO',
  'LT',
  'LV',
  'NB',
  'NL',
  'PL',
  'PT-BR',
  'PT-PT',
  'RO',
  'RU',
  'SK',
  'SL',
  'SV',
  'TR',
  'UK',
  'ZH',
  'ZH-HANS',
  'ZH-HANT',
] as const;

export const LANGUAGE_NAME_MAP: Record<string, { name: string; nativeName: string }> = {
  en: { name: 'English', nativeName: 'English' },
  'en-us': { name: 'English (US)', nativeName: 'English (US)' },
  'en-gb': { name: 'English (UK)', nativeName: 'English (UK)' },
  ja: { name: 'Japanese', nativeName: '日本語' },
  fr: { name: 'French', nativeName: 'Français' },
  es: { name: 'Spanish', nativeName: 'Español' },
  de: { name: 'German', nativeName: 'Deutsch' },
  it: { name: 'Italian', nativeName: 'Italiano' },
  zh: { name: 'Chinese (Simplified)', nativeName: '中文' },
  ko: { name: 'Korean', nativeName: '한국어' },
  pt: { name: 'Portuguese', nativeName: 'Português' },
  'pt-br': { name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)' },
  ru: { name: 'Russian', nativeName: 'Русский' },
  ar: { name: 'Arabic', nativeName: 'العربية' },
  hi: { name: 'Hindi', nativeName: 'हिन्दी' },
  th: { name: 'Thai', nativeName: 'ไทย' },
  vi: { name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  nl: { name: 'Dutch', nativeName: 'Nederlands' },
  tr: { name: 'Turkish', nativeName: 'Türkçe' },
  pl: { name: 'Polish', nativeName: 'Polski' },
  sv: { name: 'Swedish', nativeName: 'Svenska' },
  id: { name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
};

export class LanguageUtils {
  /**
   * Checks if a target language is natively supported by DeepL.
   */
  public static isDeepLSupportedTargetLanguage(lang?: string): boolean {
    if (!lang) return false;
    const normalized = this.normalizeTargetLanguage(lang);
    return (DEEPL_TARGET_LANGUAGES as readonly string[]).includes(normalized);
  }

  /**
   * Normalizes arbitrary user/locale input to canonical target language code.
   * Handles country codes, common abbreviations, and full language names.
   * e.g. "jp" -> "JA", "japan" -> "JA", "en" -> "EN-US", "kr" -> "KO", "cn" -> "ZH"
   */
  public static normalizeTargetLanguage(lang?: string): string {
    if (!lang || !lang.trim()) return 'EN-US';
    const clean = lang.trim().toLowerCase();

    // English variants
    if (
      clean === 'en' ||
      clean === 'english' ||
      clean === 'en-us' ||
      clean === 'us' ||
      clean === 'usa' ||
      clean === 'american'
    ) {
      return 'EN-US';
    }
    if (clean === 'en-gb' || clean === 'british' || clean === 'uk_en') {
      return 'EN-GB';
    }

    // Japanese
    if (clean === 'ja' || clean === 'jp' || clean === 'japan' || clean === 'japanese') {
      return 'JA';
    }

    // Korean
    if (clean === 'ko' || clean === 'kr' || clean === 'korea' || clean === 'korean' || clean === 'kor') {
      return 'KO';
    }

    // Chinese variants
    if (
      clean === 'zh-tw' ||
      clean === 'zh-hant' ||
      clean === 'tw' ||
      clean === 'taiwan' ||
      clean === 'traditional chinese' ||
      clean === 'hongkong' ||
      clean === 'hk'
    ) {
      return 'ZH-HANT';
    }
    if (
      clean === 'zh' ||
      clean === 'cn' ||
      clean === 'china' ||
      clean === 'chinese' ||
      clean === 'zh-cn' ||
      clean === 'zh-hans' ||
      clean === 'simplified chinese' ||
      clean === 'mandarin'
    ) {
      return 'ZH';
    }

    // Portuguese variants
    if (clean === 'pt' || clean === 'portuguese' || clean === 'pt-br' || clean === 'br' || clean === 'brazil') {
      return 'PT-BR';
    }
    if (clean === 'pt-pt' || clean === 'portugal') {
      return 'PT-PT';
    }

    // European languages
    if (clean === 'fr' || clean === 'french' || clean === 'france') return 'FR';
    if (clean === 'es' || clean === 'spanish' || clean === 'spain') return 'ES';
    if (clean === 'de' || clean === 'german' || clean === 'germany') return 'DE';
    if (clean === 'it' || clean === 'italian' || clean === 'italy') return 'IT';
    if (clean === 'ru' || clean === 'russian' || clean === 'russia') return 'RU';
    if (clean === 'nl' || clean === 'dutch' || clean === 'netherlands') return 'NL';
    if (clean === 'pl' || clean === 'polish' || clean === 'poland') return 'PL';
    if (clean === 'sv' || clean === 'swedish' || clean === 'sweden') return 'SV';
    if (clean === 'tr' || clean === 'turkish' || clean === 'turkey') return 'TR';
    if (clean === 'id' || clean === 'indonesian' || clean === 'indonesia') return 'ID';
    if (clean === 'ar' || clean === 'arabic') return 'AR';
    if (clean === 'uk' || clean === 'ukrainian' || clean === 'ukraine') return 'UK';

    // Asian & other languages
    if (clean === 'hi' || clean === 'hindi' || clean === 'india') return 'HI';
    if (clean === 'th' || clean === 'thai' || clean === 'thailand') return 'TH';
    if (clean === 'vi' || clean === 'vietnamese' || clean === 'vietnam') return 'VI';

    // Strip regional suffix for standard target codes unless specified
    const base = clean.split(/[-_]/)[0];
    return base.toUpperCase();
  }

  /**
   * Checks if an input source language indicates automatic detection.
   */
  public static isAutoDetectSource(lang?: string | null): boolean {
    if (!lang) return true;
    const clean = lang.trim().toLowerCase();
    return clean === '' || clean === 'auto' || clean === 'detect';
  }

  /**
   * Normalizes arbitrary user/locale input to canonical DeepL source language code.
   * Returns undefined only if auto-detection is requested.
   */
  public static normalizeSourceLanguage(lang?: string | null): string | undefined {
    if (this.isAutoDetectSource(lang)) return undefined;
    const clean = lang!.trim().toLowerCase();

    // Map common names and aliases to ISO 2-letter codes
    if (clean === 'en' || clean === 'english' || clean === 'en-us' || clean === 'en-gb' || clean === 'us' || clean === 'uk') return 'EN';
    if (clean === 'ja' || clean === 'jp' || clean === 'japan' || clean === 'japanese') return 'JA';
    if (clean === 'ko' || clean === 'kr' || clean === 'korea' || clean === 'korean' || clean === 'kor') return 'KO';
    if (
      clean === 'zh' ||
      clean === 'cn' ||
      clean === 'china' ||
      clean === 'chinese' ||
      clean === 'zh-cn' ||
      clean === 'zh-hans' ||
      clean === 'mandarin' ||
      clean === 'simplified chinese' ||
      clean === 'zh-tw' ||
      clean === 'zh-hant' ||
      clean === 'tw' ||
      clean === 'taiwan' ||
      clean === 'traditional chinese' ||
      clean === 'hongkong' ||
      clean === 'hk'
    ) {
      return 'ZH';
    }
    if (clean === 'pt' || clean === 'portuguese' || clean === 'pt-br' || clean === 'pt-pt' || clean === 'br' || clean === 'brazil') return 'PT';
    if (clean === 'fr' || clean === 'french' || clean === 'france') return 'FR';
    if (clean === 'es' || clean === 'spanish' || clean === 'spain') return 'ES';
    if (clean === 'de' || clean === 'german' || clean === 'germany') return 'DE';
    if (clean === 'it' || clean === 'italian' || clean === 'italy') return 'IT';
    if (clean === 'ru' || clean === 'russian' || clean === 'russia') return 'RU';
    if (clean === 'nl' || clean === 'dutch' || clean === 'netherlands') return 'NL';
    if (clean === 'pl' || clean === 'polish' || clean === 'poland') return 'PL';
    if (clean === 'sv' || clean === 'swedish' || clean === 'sweden') return 'SV';
    if (clean === 'tr' || clean === 'turkish' || clean === 'turkey') return 'TR';
    if (clean === 'id' || clean === 'indonesian' || clean === 'indonesia') return 'ID';
    if (clean === 'ar' || clean === 'arabic') return 'AR';
    if (clean === 'uk' || clean === 'ukrainian' || clean === 'ukraine') return 'UK';
    if (clean === 'bg' || clean === 'bulgarian') return 'BG';
    if (clean === 'cs' || clean === 'czech') return 'CS';
    if (clean === 'da' || clean === 'danish') return 'DA';
    if (clean === 'el' || clean === 'greek') return 'EL';
    if (clean === 'et' || clean === 'estonian') return 'ET';
    if (clean === 'fi' || clean === 'finnish') return 'FI';
    if (clean === 'hu' || clean === 'hungarian') return 'HU';
    if (clean === 'lt' || clean === 'lithuanian') return 'LT';
    if (clean === 'lv' || clean === 'latvian') return 'LV';
    if (clean === 'nb' || clean === 'norwegian') return 'NB';
    if (clean === 'ro' || clean === 'romanian') return 'RO';
    if (clean === 'sk' || clean === 'slovak') return 'SK';
    if (clean === 'sl' || clean === 'slovenian') return 'SL';

    const base = clean.split(/[-_]/)[0].toUpperCase();
    return base;
  }

  /**
   * Validates explicit source language against supported catalogue.
   * Auto-detection (omitted or auto/detect) returns undefined.
   * Invalid explicit language throws ValidationError.
   */
  public static validateSourceLanguage(lang?: string | null): string | undefined {
    if (this.isAutoDetectSource(lang)) return undefined;
    const normalized = this.normalizeSourceLanguage(lang);
    if (!normalized || !(DEEPL_SOURCE_LANGUAGES as readonly string[]).includes(normalized)) {
      throw new ValidationError(
        `Unsupported or invalid source language '${lang}'. Supported source languages: ${DEEPL_SOURCE_LANGUAGES.join(', ')}`,
        { sourceLanguage: lang, supportedLanguages: DEEPL_SOURCE_LANGUAGES },
      );
    }
    return normalized;
  }

  /**
   * Validates target language against supported catalogue.
   * Unsupported target language throws ValidationError.
   */
  public static validateTargetLanguage(lang?: string | null): string {
    if (!lang || !lang.trim()) {
      throw new ValidationError('Target language is required and cannot be empty.');
    }
    const normalized = this.normalizeTargetLanguage(lang);
    if (!this.isDeepLSupportedTargetLanguage(normalized)) {
      throw new ValidationError(
        `Unsupported or invalid target language '${lang}'. Supported target languages: ${DEEPL_TARGET_LANGUAGES.join(', ')}`,
        { targetLanguage: lang, supportedLanguages: DEEPL_TARGET_LANGUAGES },
      );
    }
    return normalized;
  }

  /**
   * Validates both source and target languages.
   */
  public static validateLanguages(
    sourceLanguage?: string | null,
    targetLanguage?: string | null,
  ): { sourceLanguage?: string; targetLanguage: string } {
    const validSource = this.validateSourceLanguage(sourceLanguage);
    const validTarget = this.validateTargetLanguage(targetLanguage);
    return { sourceLanguage: validSource, targetLanguage: validTarget };
  }

  /**
   * Detects script type from text.
   */
  public static detectScript(
    text: string,
  ): 'japanese' | 'korean' | 'chinese' | 'arabic' | 'cyrillic' | 'devanagari' | 'latin' | 'other' {
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) {
      return 'japanese'; // Hiragana or Katakana
    }
    if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) {
      return 'korean'; // Hangul
    }
    // Japanese-specific Kokuji and Shinjitai kanji (e.g. 駅, 込, 峠, 畑, 枠, 円, 気, etc.)
    if (/[\u99C5\u8FBC\u5CE0\u7551\u67A0\u5186\u6C17\u50CD\u54B2\u96EB\u8FBB]/.test(text)) {
      return 'japanese';
    }
    if (/[\u4E00-\u9FFF]/.test(text)) {
      // Kanji / Hanzi - if accompanied by kana it's Japanese, otherwise Chinese
      return /[\u3040-\u309F\u30A0-\u30FF]/.test(text) ? 'japanese' : 'chinese';
    }
    if (/[\u0600-\u06FF]/.test(text)) {
      return 'arabic';
    }
    if (/[\u0400-\u04FF]/.test(text)) {
      return 'cyrillic';
    }
    if (/[\u0900-\u097F]/.test(text)) {
      return 'devanagari';
    }
    if (/^[A-Za-z\s\d.,!?'"\-()]+$/.test(text)) {
      return 'latin';
    }
    return 'other';
  }

  /**
   * Fast offline heuristic language detection for common phrases when remote API is unreachable.
   */
  public static detectLanguageHeuristic(text: string): string {
    const script = this.detectScript(text);
    if (script === 'japanese') return 'JA';
    if (script === 'korean') return 'KO';
    if (script === 'chinese') return 'ZH';
    if (script === 'arabic') return 'AR';
    if (script === 'cyrillic') return 'RU';
    if (script === 'devanagari') return 'HI';

    const lower = text.toLowerCase().trim();
    // French markers
    if (/\b(bonjour|merci|s'il vous plaît|oui|non|gare|hôtel|combien|où est)\b/.test(lower))
      return 'FR';
    // Spanish markers
    if (/\b(hola|gracias|por favor|dónde está|cuánto|baño|estación|sí)\b/.test(lower)) return 'ES';
    // German markers
    if (/\b(hallo|danke|bitte|wo ist|bahnhof|flughafen|wie viel|ja|nein)\b/.test(lower))
      return 'DE';
    // Italian markers
    if (/\b(ciao|grazie|per favore|dove si trova|stazione|quanto costa)\b/.test(lower)) return 'IT';

    return 'EN';
  }

  public static getLanguageMetadata(code: string) {
    const norm = code.toLowerCase();
    const entry = LANGUAGE_NAME_MAP[norm] || LANGUAGE_NAME_MAP[norm.split(/[-_]/)[0]];
    return entry || { name: code.toUpperCase(), nativeName: code.toUpperCase() };
  }
}
