/* eslint-disable no-control-regex */
/**
 * Text normalizer and token protector for translations.
 */

export class TextNormalizer {
  /**
   * Sanitizes and normalizes input text for translation providers.
   */
  public static clean(text?: string | null): string {
    if (!text) return '';
    return text
      .trim()
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ');
  }

  /**
   * Validates if input text is non-empty and contains translatable characters.
   */
  public static isTranslatable(text?: string | null): boolean {
    if (!text) return false;
    const cleaned = text.trim();
    if (cleaned.length === 0) return false;
    // Must contain at least one letter, digit, or ideograph
    return /[\p{L}\p{N}]/u.test(cleaned);
  }

  /**
   * Replaces common abbreviations or informal phrasing to enhance translation accuracy.
   */
  public static normalizeTravelTerms(text: string): string {
    return text
      .replace(/(^|\s)w\/(?=\s|$)/gi, '$1with')
      .replace(/(^|\s)w\/o(?=\s|$)/gi, '$1without')
      .replace(/(^|\b)approx\.?(?=\s|$)/gi, '$1approximately')
      .replace(/(^|\b)dept\.?(?=\s|$)/gi, '$1department')
      .replace(/(^|\b)stn\.?(?=\s|$)/gi, '$1station')
      .replace(/(^|\b)apt\.?(?=\s|$)/gi, '$1apartment');
  }

  /**
   * Checks whether the text contains characters from multiple distinct scripts
   * (e.g. CJK/Japanese + Latin, Devanagari + Latin).
   */
  public static hasMixedLanguageOrScripts(text: string): boolean {
    let scriptCount = 0;
    if (/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(text)) scriptCount++;
    if (/[\u0900-\u097F]/.test(text)) scriptCount++;
    if (/[\uAC00-\uD7AF]/.test(text)) scriptCount++;
    if (/[\u0600-\u06FF]/.test(text)) scriptCount++;
    if (/[\u0400-\u04FF]/.test(text)) scriptCount++;
    if (/[a-zA-Z]/.test(text)) scriptCount++;
    return scriptCount > 1;
  }

  /**
   * Splits mixed-language text into distinct translatable segments preserving order and punctuation.
   * e.g. "東京駅までお願いします. Please take me to Tokyo Station." ->
   * ["東京駅までお願いします.", "Please take me to Tokyo Station."]
   */
  public static segmentMixedLanguage(text: string): string[] {
    const cleaned = this.clean(text);
    if (!cleaned) return [];

    // 1. Split on sentence boundaries across Latin, CJK, Devanagari and other punctuation
    const sentencePattern = /[^.!?。！？;؛\n]+(?:[.!?。！？;؛\n]+|$)/g;
    const rawMatches = cleaned.match(sentencePattern) || [cleaned];
    const segments: string[] = [];

    for (const match of rawMatches) {
      const trimmed = match.trim();
      if (!trimmed) continue;

      // 2. Check if a single sentence unit has an unpunctuated script transition
      // e.g. non-latin followed by latin or vice versa separated by whitespace
      const hasScriptTransition =
        /(?<=[^\x00-\x7F])\s+(?=[a-zA-Z])|(?<=[a-zA-Z])\s+(?=[^\x00-\x7F])/.test(trimmed);

      if (hasScriptTransition) {
        const subParts = trimmed
          .split(/(?<=[^\x00-\x7F])\s+(?=[a-zA-Z])|(?<=[a-zA-Z])\s+(?=[^\x00-\x7F])/)
          .map(p => p.trim())
          .filter(Boolean);
        segments.push(...subParts);
      } else {
        segments.push(trimmed);
      }
    }

    return segments.length > 0 ? segments : [cleaned];
  }
}
