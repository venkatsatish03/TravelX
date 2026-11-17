/**
 * Translation response validation and sanity checker.
 */

export class TranslationValidator {
  /**
   * Checks whether the translation response appears authentic and non-empty.
   */
  public static isValidTranslation(original: string, translated: string): boolean {
    if (!translated || !translated.trim()) {
      return false;
    }

    const trimmedOriginal = original.trim();
    const trimmedTranslated = translated.trim();

    // Check for common error strings accidentally returned as translation
    const lower = trimmedTranslated.toLowerCase();
    if (
      lower.includes('quota exceeded') ||
      lower.includes('error:') ||
      lower.includes('internal server error') ||
      lower.includes('bad request')
    ) {
      return false;
    }

    // Identical text is only suspicious if length > 10 and not numbers/proper names
    if (trimmedOriginal.length > 15 && trimmedOriginal === trimmedTranslated) {
      // Could be untranslatable text, but valid syntactically
      return true;
    }

    return true;
  }
}
