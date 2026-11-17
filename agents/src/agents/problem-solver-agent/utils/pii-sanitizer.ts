/**
 * Utility for scrubbing and redacting personally identifiable information (PII),
 * credit card numbers, CVVs, and raw passport identifiers from logs and event records.
 */

export class PiiSanitizer {
  // Matches 13 to 19 digit card numbers (Visa, MC, Amex, Discover, RuPay, etc.)
  private static readonly CARD_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;

  // Matches 3-4 digit CVV/CVC codes preceded by relevant keywords
  private static readonly CVV_REGEX = /\b(cvv|cvc|security code|cid)\s*[:=]?\s*(\d{3,4})\b/gi;

  // Matches passport numbers like "A12345678" or "passport: ABC12345"
  private static readonly PASSPORT_EXPLICIT_REGEX =
    /\b(passport(?:\s+no|\s+number)?\s*[:=]?\s*)([A-Z0-9]{6,12})\b/gi;

  public static sanitize(text: string): string {
    if (!text) return text;

    let sanitized = text;

    // Redact credit card numbers
    sanitized = sanitized.replace(this.CARD_REGEX, match => {
      const digitsOnly = match.replace(/\D/g, '');
      if (digitsOnly.length >= 13 && digitsOnly.length <= 19) {
        return `[CARD_REDACTED_***${digitsOnly.slice(-4)}]`;
      }
      return match;
    });

    // Redact CVV
    sanitized = sanitized.replace(this.CVV_REGEX, '$1: [CVV_REDACTED]');

    // Redact explicit passport references
    sanitized = sanitized.replace(this.PASSPORT_EXPLICIT_REGEX, (_match, prefix, num) => {
      const visible = num.length > 3 ? num.slice(0, 2) + '***' + num.slice(-2) : '***';
      return `${prefix}[PASSPORT_${visible}]`;
    });

    return sanitized;
  }

  public static sanitizeObject<T>(obj: T): T {
    if (!obj || typeof obj !== 'object') {
      if (typeof obj === 'string') {
        return PiiSanitizer.sanitize(obj) as unknown as T;
      }
      return obj;
    }

    if (Array.isArray(obj)) {
      return obj.map(item => PiiSanitizer.sanitizeObject(item)) as unknown as T;
    }

    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.includes('cardnumber') ||
        lowerKey.includes('pan') ||
        lowerKey.includes('cvv') ||
        lowerKey.includes('password') ||
        lowerKey.includes('secret')
      ) {
        result[key] = '[SENSITIVE_REDACTED]';
      } else {
        result[key] = PiiSanitizer.sanitizeObject(value);
      }
    }
    return result as T;
  }
}
