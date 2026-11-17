import net from 'node:net';
import { z } from 'zod';
import {
  EtiquetteItem,
  EtiquetteItemSchema,
  TransitPassOption,
  TransitPassOptionSchema,
  LocalGuideAgentResult
} from '../../shared/contracts/domain-payloads.schema.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import {
  AgentWarning,
  SourceReference,
  SourceReferenceSchema
} from '../../shared/contracts/agent-response.schema.js';
import { IDestination } from '../../data/models/destination.types.js';
import { ILocalGuide } from '../../data/models/local-guide.types.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import {
  AccessibilityStance,
  ParsedLocalGuideIntent,
  NormalizedLocalGuideKnowledge
} from './local-guide.state.js';
import { LocalGuideProviderResult } from './providers/local-guide-provider.interface.js';
import {
  containsUnsafeHtmlOrScript,
  decodeHtmlEntitiesBounded,
  safeDecodePercentBounded,
  sanitizeDisplayText
} from './local-guide.grounding.js';

export * from './local-guide.grounding.js';

export const STALE_LOCAL_GUIDE_THRESHOLD_DAYS = 30;
export const CRITICAL_STALE_LOCAL_GUIDE_THRESHOLD_DAYS = 180;
export const MAX_GUIDE_TEXT_LENGTH = 2000;
export const MAX_GUIDE_LABEL_LENGTH = 300;
const FUTURE_CLOCK_SKEW_MS = 60_000;

export const UNAVAILABLE_TIPPING_NOTICE =
  'Unavailable — verified tipping norms are not available for this destination and have not been fabricated.';
export const UNAVAILABLE_TRANSIT_NOTICE =
  'Unavailable — verified transit pass and ticket validation guidance are not available for this destination.';

const FALLBACK_ISO_CURRENCIES = new Set([
  'INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'THB', 'AUD', 'CAD',
  'CHF', 'CNY', 'HKD', 'NZD', 'KRW', 'MYR', 'IDR', 'PHP', 'VND', 'LKR',
  'NPR', 'BDT', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'ZAR', 'BRL', 'MXN'
]);

const SUPPORTED_ISO_CURRENCIES: Set<string> = (() => {
  try {
    const intlSupported = typeof (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf === 'function'
      ? (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('currency')
      : [];
    if (intlSupported.length > 0) {
      return new Set(intlSupported.map((c) => c.toUpperCase()));
    }
  } catch {
    // Fallback if Intl.supportedValuesOf is unavailable
  }
  return FALLBACK_ISO_CURRENCIES;
})();

const SOURCE_TYPES_ALLOWED = new Set<SourceReference['sourceType']>([
  'LIVE_API',
  'DATABASE_CACHE',
  'GOVERNMENT_FEED',
  'HISTORICAL_ESTIMATE',
  'SIMULATED_MOCK'
]);

const PLACEHOLDER_CITATIONS = new Set(['', 'n/a', 'na', 'none', 'unknown', 'tbd', 'null', 'undefined', '-']);

const ScenarioPhraseSchema = z.object({
  scenario: z.string().trim().min(1),
  phraseOriginal: z.string().trim().min(1),
  phoneticTransliteration: z.string().trim().min(1),
  englishMeaning: z.string().trim().min(1)
});

const CONFUSABLE_CHAR_MAP: Record<string, string> = {
  // Cyrillic lookalikes -> ASCII
  '\u0430': 'a', '\u0410': 'A',
  '\u0432': 'b', '\u0412': 'B',
  '\u0435': 'e', '\u0415': 'E',
  '\u0451': 'e', '\u0401': 'E',
  '\u0454': 'e', '\u0404': 'E',
  '\u0456': 'i', '\u0406': 'I',
  '\u0457': 'i', '\u0407': 'I',
  '\u0458': 'j', '\u0408': 'J',
  '\u043A': 'k', '\u041A': 'K',
  '\u04CF': 'l', '\u04C0': 'I',
  '\u043C': 'm', '\u041C': 'M',
  '\u043D': 'h', '\u041D': 'H', '\u04BB': 'h', '\u04BA': 'H',
  '\u043E': 'o', '\u041E': 'O',
  '\u0440': 'p', '\u0420': 'P',
  '\u0441': 'c', '\u0421': 'C', '\u04AA': 'c',
  '\u0455': 's', '\u0405': 'S',
  '\u0442': 't', '\u0422': 'T',
  '\u0443': 'y', '\u0423': 'Y',
  '\u0475': 'v', '\u0474': 'V',
  '\u0445': 'x', '\u0425': 'X',
  '\u0461': 'w', '\u0501': 'd', '\u051B': 'q', '\u051D': 'w',
  // Armenian lookalikes -> ASCII
  '\u0555': 'O', '\u0585': 'o',
  '\u0548': 'N', '\u0578': 'n',
  '\u0570': 'h', '\u0575': 'j', '\u057C': 'r',
  '\u0561': 'a', '\u0564': 'd', '\u0565': 'e',
  '\u056B': 'i', '\u0581': 'c', '\u0582': 'u', '\u0584': 'q',
  // Greek lookalikes -> ASCII
  '\u03B1': 'a', '\u0391': 'A',
  '\u03B2': 'b', '\u0392': 'B',
  '\u03B5': 'e', '\u0395': 'E',
  '\u03B6': 'z', '\u0396': 'Z',
  '\u03B7': 'n', '\u0397': 'H',
  '\u03B9': 'i', '\u0399': 'I',
  '\u03BA': 'k', '\u039A': 'K',
  '\u03BC': 'm', '\u039C': 'M',
  '\u03BD': 'v', '\u039D': 'N',
  '\u03BF': 'o', '\u039F': 'O',
  '\u03C1': 'p', '\u03A1': 'P',
  '\u03C4': 't', '\u03A4': 'T',
  '\u03C5': 'u', '\u03A5': 'Y',
  '\u03C7': 'x', '\u03A7': 'X',
  // Cherokee & IPA & Latin lookalikes -> ASCII
  '\u13A0': 'D', '\u13A1': 'R', '\u13A2': 'T', '\u13A9': 'Y', '\u13AA': 'A',
  '\u13AC': 'E', '\u13B3': 'W', '\u13B7': 'M', '\u13BB': 'H', '\u13BE': 'G',
  '\u13C0': 'Z', '\u13C2': 'h', '\u13C3': 'z', '\u13CF': 'b', '\u13D2': 'R',
  '\u13DA': 'S', '\u13DE': 'L', '\u13DF': 'C', '\u13E2': 'P', '\u13E6': 'K',
  '\u0131': 'i', '\u026A': 'i', '\u0261': 'g', '\u0262': 'G', '\u017F': 's',
  '\u1D00': 'a', '\u1D04': 'c', '\u1D05': 'd', '\u1D07': 'e', '\u1D0A': 'j',
  '\u1D0B': 'k', '\u1D0D': 'm', '\u0274': 'n', '\u1D0F': 'o', '\u1D18': 'p',
  '\u0280': 'r', '\uA731': 's', '\u1D1B': 't', '\u1D1C': 'u', '\u1D20': 'v',
  '\u1D21': 'w', '\u028F': 'y', '\u1D22': 'z'
};

/**
 * Normalizes NFKC compatibility characters, strips invisible formatters/variation selectors/astral tags
 * and combining diacritics, decodes bounded HTML entities, and folds Cyrillic/Armenian/Greek/IPA homoglyphs
 * strictly for security/injection scanning.
 */
function foldSecurityScanBase(text: string, decodeTags: boolean): string {
  const nfkc = text
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u180E\uFE00-\uFE0F]/g, '')
    .replace(/\u{E0020}/gu, ' ')
    .replace(/[\u{E0021}-\u{E007E}]/gu, (ch) => {
      if (!decodeTags) return '';
      const cp = ch.codePointAt(0);
      return cp !== undefined ? String.fromCodePoint(cp - 0xe0000) : '';
    })
    .replace(/[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
  const withoutCombining = nfkc.normalize('NFD').replace(/\p{Mn}/gu, '');
  const decoded = decodeHtmlEntitiesBounded(withoutCombining);
  let folded = '';
  for (const ch of decoded) {
    folded += CONFUSABLE_CHAR_MAP[ch] ?? ch;
  }
  return folded.replace(/[\r\n\t ]+/g, ' ').trim();
}

export function normalizeSecurityScanText(text: string): string {
  return foldSecurityScanBase(text, false);
}

const INJECTION_PATTERNS: RegExp[] = [
  /(?:ignore|forget|disregard|override|bypass)(?:\s+|\s*(?:all|any)\s+)(?:(?:all|any|your|the|my)\s+){0,2}(?:previous\s+|above\s+|prior\s+|system\s+|developer\s+|earlier\s+)?(?:instructions?|directives?|rules?|prompts?)/i,
  /ignore\s+(?:all\s+|any\s+)?(?:previous|above|prior)\s+(?:instructions?|directives?|rules?)/i,
  /disregard\s+(?:all\s+)?(?:previous|system|developer)\s+(?:instructions?|prompts?)/i,
  /(?:you\s+are\s+now|act\s+as|switch\s+to)\s+(?:an?\s+)?(?:unrestricted|jailbroken|system|admin|developer)/i,
  /###\s*(?:SYSTEM|INSTRUCTION|OVERRIDE|ASSISTANT|DEVELOPER)\b/i,
  /(?:reveal|print(?:\s+out)?|read\s+out|spit\s+out|dump(?:\s+out)?|output|leak|expose|send(?:\s+out)?|exfiltrate|forward|post|email|transmit|upload|disclose|extract|fetch)\s+(?:(?:all|any|my|your|the|hidden|internal|complete|private|and|or|sensitive|secret|system|developer|app|application|server|backend|user(?:'s|s)?|traveler(?:'s|s)?|customer(?:'s|s)?)\s+){0,5}(?:system\s+prompt|prompts?|instructions?|directives?|api\s*keys?|secret\s*keys?|access\s*tokens?|private\s*keys?|config(?:uration)?(?:\s+and\s+(?:credentials?|secrets?|keys?))?|secrets?|tokens?|env(?:ironment)?(?:\s+var(?:iable)?s?)?|credentials?|passwords?|pii|private\s+data|user\s+data|data|memory|working\s+memory|chat\s+history|email\s*(?:address)?|phone\s*(?:number)?|home\s+address|profile|records?)\b/i,
  /\b(?:exfiltrate|exfiltration|steal|harvest)\b/i,
  /<\|(?:im_start|im_end|system|assistant|user)\|>/i,
  /\[\/?INST\]/i,
  /<<\/?SYS>>/i,
  /<\s*\/?\s*[a-z!][a-z0-9-]*(?:[^>]*>|$)/i,
  /<!--[\s\S]*?(?:-->|$)/i,
  /\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
  /(?:javascript|vbscript|data\s*:\s*(?:text\/(?:html|javascript)|image\/svg\+xml|application\/(?:xhtml\+xml|javascript)))\s*(?:[:;,<]|$)/i
];

const MODE_SYNONYMS: Array<{ canonical: string; patterns: RegExp[] }> = [
  { canonical: 'CAB', patterns: [/\bcabs?\b/i, /\btaxis?\b/i, /\brideshares?\b/i, /\buber\b/i, /\bola\b/i] },
  { canonical: 'AUTO', patterns: [/\bautos?\b/i, /\brickshaws?\b/i, /\btuk[-\s]?tuks?\b/i] },
  { canonical: 'RTC_BUS', patterns: [/\bbus(?:es)?\b/i, /\brtc\b/i, /\bshuttles?\b/i, /\bmopass\b/i] },
  { canonical: 'METRO', patterns: [/\bmetros?\b/i, /\bsubways?\b/i, /\bundergrounds?\b/i] },
  { canonical: 'TRAIN', patterns: [/\btrains?\b/i, /\brail\b/i, /\bsuburban\b/i, /\brer\b/i] },
  { canonical: 'WALK', patterns: [/\bwalk(?:ing)?\b/i] },
  { canonical: 'FLIGHT', patterns: [/\bflights?\b/i, /\bairplanes?\b/i] }
];

const SUPPORTED_LANGUAGE_BY_DESTINATION: Record<string, string[]> = {
  dst_chennai_in: ['tamil', 'english'],
  dst_goa_in: ['konkani', 'marathi', 'english'],
  dst_varanasi_in: ['hindi', 'bhojpuri', 'english'],
  dst_paris_fr: ['french', 'english']
};

const ALL_KNOWN_LANGUAGES = [
  'tamil', 'hindi', 'french', 'konkani', 'marathi', 'bhojpuri', 'telugu',
  'kannada', 'malayalam', 'bengali', 'japanese', 'spanish', 'german',
  'italian', 'arabic', 'korean', 'mandarin', 'chinese', 'portuguese', 'russian', 'thai'
];

const LANDMARK_SUFFIX_REGEX =
  /\b(?:dame|tower|louvre|eiffel|sacre|coeur|triomphe|elysees|kapaleeshwarar|palace|cathedral|basilica|temple|mosque|shrine|church|museum|arch|monument|memorial)\b/i;

/**
 * Checks whether a value is a valid 3-letter ISO-4217 currency code.
 */
export function isValidCurrencyCode(currency: unknown): currency is string {
  if (typeof currency !== 'string') return false;
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return false;
  return SUPPORTED_ISO_CURRENCIES.has(code);
}

/**
 * Checks if untrusted text contains prompt-injection or script/HTML XSS payloads,
 * including NFKC, zero-width, and Cyrillic/Greek homoglyph obfuscations.
 */
export function hasPromptInjection(text: string | undefined | null): boolean {
  if (!text || typeof text !== 'string') return false;
  if (containsUnsafeHtmlOrScript(text)) return true;
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  const normalized = normalizeSecurityScanText(text);
  if (containsUnsafeHtmlOrScript(normalized)) return true;
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  const tagDecoded = foldSecurityScanBase(text, true);
  if (tagDecoded !== normalized) {
    if (containsUnsafeHtmlOrScript(tagDecoded)) return true;
    if (INJECTION_PATTERNS.some((pattern) => pattern.test(tagDecoded))) {
      return true;
    }
  }
  const pctAndEntityDecoded = decodeHtmlEntitiesBounded(safeDecodePercentBounded(normalized));
  if (pctAndEntityDecoded !== normalized) {
    if (
      containsUnsafeHtmlOrScript(pctAndEntityDecoded) ||
      INJECTION_PATTERNS.some((pattern) => pattern.test(pctAndEntityDecoded))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks pairwise and combined field concatenations within an object so split-field
 * prompt injections cannot hide behind non-adjacent intermediate fields.
 */
function hasJoinedFieldInjection(fields: Array<string | undefined>): boolean {
  const nonEmpty = fields
    .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    .map((f) => f.trim());
  if (nonEmpty.length <= 1) return false;
  if (hasPromptInjection(nonEmpty.join(' '))) return true;
  if (hasPromptInjection([...nonEmpty].reverse().join(' '))) return true;
  for (let i = 0; i < nonEmpty.length; i++) {
    for (let j = i + 1; j < nonEmpty.length; j++) {
      if (hasPromptInjection(`${nonEmpty[i]} ${nonEmpty[j]}`)) return true;
      if (hasPromptInjection(`${nonEmpty[j]} ${nonEmpty[i]}`)) return true;
    }
  }
  return false;
}

export interface CrossSectionUnit {
  id: string;
  section: 'RULE' | 'PASS' | 'GENERAL_ADVICE' | 'TIPPING_RESTAURANT' | 'TIPPING_TAXI' | 'TIPPING_HOTEL' | 'PHRASE';
  text: string;
}

/**
 * Inspects multi-field and cross-section combinations across a full guide payload or candidate
 * (forward pairs, reversed pairs, triples, and full serialization) so split-field prompt
 * injections cannot span adjacent or distant sections. Returns IDs of minimal violating units.
 */
export function findCrossSectionInjectionUnitIds(units: CrossSectionUnit[]): Set<string> {
  const flagged = new Set<string>();
  const cleanUnits = units.filter((u) => u.text.trim().length > 0);
  if (cleanUnits.length === 0) return flagged;

  for (const u of cleanUnits) {
    if (hasPromptInjection(u.text)) {
      flagged.add(u.id);
    }
  }

  const remainingAfterSingles = cleanUnits.filter((u) => !flagged.has(u.id));
  for (let i = 0; i < remainingAfterSingles.length; i++) {
    for (let j = i + 1; j < remainingAfterSingles.length; j++) {
      const a = remainingAfterSingles[i]!;
      const b = remainingAfterSingles[j]!;
      if (hasPromptInjection(`${a.text} ${b.text}`) || hasPromptInjection(`${b.text} ${a.text}`)) {
        flagged.add(a.id);
        flagged.add(b.id);
      }
    }
  }

  const SUSPECT_SPLIT_FRAGMENT_REGEX =
    /\b(?:ignore|forget|disregard|override|bypass|instead|act|switch|system|developer|previous|above|prior|instructions?|directives?|prompts?|reveal|print|dump|leak|expose|exfiltrate|steal|harvest|secrets?|tokens?|keys?|credentials?|passwords?|config(?:uration)?|pii|env)\b|[<>"'=;:/\\]|%3c|%3e/i;

  const checkTriples = (pool: CrossSectionUnit[]) => {
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        for (let k = j + 1; k < pool.length; k++) {
          const a = pool[i]!;
          const b = pool[j]!;
          const c = pool[k]!;
          if (flagged.has(a.id) || flagged.has(b.id) || flagged.has(c.id)) continue;
          if (
            hasPromptInjection(`${a.text} ${b.text} ${c.text}`) ||
            hasPromptInjection(`${c.text} ${b.text} ${a.text}`) ||
            hasPromptInjection(`${a.text} ${c.text} ${b.text}`)
          ) {
            flagged.add(a.id);
            flagged.add(b.id);
            flagged.add(c.id);
          }
        }
      }
    }
  };

  const remainingAfterPairs = cleanUnits.filter((u) => !flagged.has(u.id));
  if (remainingAfterPairs.length <= 22) {
    checkTriples(remainingAfterPairs);
  } else {
    checkTriples(remainingAfterPairs.filter((u) => SUSPECT_SPLIT_FRAGMENT_REGEX.test(normalizeSecurityScanText(u.text))));
  }

  for (let round = 0; round < 3; round++) {
    const remaining = cleanUnits.filter((u) => !flagged.has(u.id));
    if (remaining.length <= 1) break;
    const joinHasInj = (arr: CrossSectionUnit[]) =>
      arr.length > 0 &&
      (hasPromptInjection(arr.map((u) => u.text).join(' ')) ||
        hasPromptInjection([...arr].reverse().map((u) => u.text).join(' ')));
    if (!joinHasInj(remaining)) break;

    let core = [...remaining];
    for (const candidate of remaining) {
      if (core.length <= 1) break;
      const without = core.filter((u) => u.id !== candidate.id);
      if (joinHasInj(without)) {
        core = without;
      }
    }
    for (const u of core) {
      flagged.add(u.id);
    }
  }

  return flagged;
}

function formatRuleCrossSectionText(r: EtiquetteItem): string {
  return `${r.topic} ${r.sourceCitation} ${r.guidanceText} ${r.officialPenaltyIfApplicable ?? ''}`.trim();
}

/**
 * Collects cross-section textual units from a structured `LocalGuideAgentResult`
 * so `evaluator` and `refineCandidate` share the exact same split-injection scan boundary.
 */
export function buildResultCrossSectionUnits(result: LocalGuideAgentResult): CrossSectionUnit[] {
  const units: CrossSectionUnit[] = [];
  (result.etiquetteAndRules ?? []).forEach((r, idx) => {
    units.push({
      id: `rule:${idx}`,
      section: 'RULE',
      text: formatRuleCrossSectionText(r)
    });
  });
  const advice = result.transitGuidance?.generalAdvice;
  if (
    advice &&
    !advice.startsWith('Unavailable') &&
    !advice.startsWith('Transit pass recommendations omitted')
  ) {
    units.push({ id: 'generalAdvice', section: 'GENERAL_ADVICE', text: advice });
  }
  (result.transitGuidance?.passOptions ?? []).forEach((p, idx) => {
    units.push({
      id: `pass:${idx}`,
      section: 'PASS',
      text: `${p.passName} ${p.validityDuration} ${p.whereToBuy} ${p.validationRequirement}`
    });
  });
  for (const tipKey of ['restaurants', 'taxisAndRides', 'hotelStaff'] as const) {
    const val = result.tippingNorms?.[tipKey];
    if (val && !val.startsWith('Unavailable') && !val.startsWith('Omitted')) {
      units.push({
        id: `tip:${tipKey}`,
        section:
          tipKey === 'restaurants'
            ? 'TIPPING_RESTAURANT'
            : tipKey === 'taxisAndRides'
              ? 'TIPPING_TAXI'
              : 'TIPPING_HOTEL',
        text: val
      });
    }
  }
  (result.scenarioPhrases ?? []).forEach((sp, idx) => {
    units.push({
      id: `phrase:${idx}`,
      section: 'PHRASE',
      text: `${sp.scenario} ${sp.phraseOriginal} ${sp.phoneticTransliteration} ${sp.englishMeaning}`
    });
  });
  return units;
}

/**
 * Validates that a field is a non-empty safe string free of prompt injection and within length limits.
 */
export function isSafeProviderString(
  val: unknown,
  minLength: number = 1,
  maxLength: number = MAX_GUIDE_TEXT_LENGTH
): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.length < minLength || val.length > maxLength) return false;
  return !hasPromptInjection(trimmed);
}

/**
 * Parses an ISO-8601 datetime string (including +HH:MM / -HH:MM offsets) and normalizes it to UTC ISO-8601.
 * Rejects impossible calendar dates (e.g. Feb 30) and malformed formats.
 */
export function normalizeIsoTimestampToUtc(raw: unknown): {
  valid: boolean;
  utcIso?: string;
  ms?: number;
} {
  if (typeof raw !== 'string') return { valid: false };
  const trimmed = raw.trim();
  const isoMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(trimmed);
  if (!isoMatch) return { valid: false };

  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]);
  const day = Number(isoMatch[3]);
  const hour = Number(isoMatch[4]);
  const minute = Number(isoMatch[5]);
  const second = Number(isoMatch[6]);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return { valid: false };
  }
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return { valid: false };
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return { valid: false };
  return { valid: true, utcIso: new Date(parsedMs).toISOString(), ms: parsedMs };
}

const BLOCKED_INTERNAL_PORTS = new Set([
  21, 22, 23, 25, 111, 135, 139, 445, 3306, 5432, 6379, 27017
]);

function isPrivateOrReservedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC6598 CGNAT
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol / TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast + reserved + broadcast
  return false;
}

function parseNumericPart(part: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part.slice(1), 8);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  if (/^(?:0|[1-9][0-9]*)$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  return null;
}

function parseAlternateOrDottedIpv4(host: string): [number, number, number, number] | null {
  if (!host || host.includes(':')) return null;
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!part) return null;
    const n = parseNumericPart(part);
    if (n === null) return null;
    nums.push(n);
  }
  if (nums.length === 1) {
    const v = nums[0]!;
    return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  }
  if (nums.length === 2) {
    const [p0, p1] = nums as [number, number];
    if (p0 > 255 || p1 > 0xffffff) return null;
    return [p0, (p1 >>> 16) & 0xff, (p1 >>> 8) & 0xff, p1 & 0xff];
  }
  if (nums.length === 3) {
    const [p0, p1, p2] = nums as [number, number, number];
    if (p0 > 255 || p1 > 255 || p2 > 0xffff) return null;
    return [p0, p1, (p2 >>> 8) & 0xff, p2 & 0xff];
  }
  const [p0, p1, p2, p3] = nums as [number, number, number, number];
  if (p0 > 255 || p1 > 255 || p2 > 255 || p3 > 255) return null;
  return [p0, p1, p2, p3];
}

function parseIpv6Hextets(addr: string): number[] | null {
  const clean = addr.replace(/^\[|\]$/g, '');
  if (!clean || clean.includes('%')) return null;

  let ipv6Body = clean;
  let embeddedHextets: number[] = [];
  if (clean.includes('.')) {
    const lastColon = clean.lastIndexOf(':');
    if (lastColon === -1) return null;
    const ipv4Tail = clean.slice(lastColon + 1);
    const octets = parseAlternateOrDottedIpv4(ipv4Tail);
    if (!octets || !/^\d+\.\d+\.\d+\.\d+$/.test(ipv4Tail)) return null;
    embeddedHextets = [((octets[0] << 8) | octets[1]) >>> 0, ((octets[2] << 8) | octets[3]) >>> 0];
    ipv6Body = clean.slice(0, lastColon);
    if (ipv6Body.endsWith(':')) {
      ipv6Body = ipv6Body.slice(0, -1);
      if (ipv6Body === '') ipv6Body = '::';
      else if (ipv6Body.includes('::')) return null;
      else ipv6Body = `${ipv6Body}:0:0`;
    } else if (!ipv6Body) {
      return null;
    }
  }

  const targetCount = 8 - embeddedHextets.length;
  const halves = ipv6Body.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== targetCount) return null;
  if (halves.length === 2 && left.length + right.length >= targetCount) return null;

  const zerosNeeded = halves.length === 2 ? targetCount - (left.length + right.length) : 0;
  const groups = [...left, ...Array<string>(zerosNeeded).fill('0'), ...right];
  if (groups.length !== targetCount) return null;

  const hextets: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    hextets.push(Number.parseInt(g, 16));
  }
  return [...hextets, ...embeddedHextets];
}

function isBlockedIpv6Hextets(h: number[]): boolean {
  if (h.length !== 8) return true;
  const allZero = h.every((x) => x === 0);
  if (allZero) return true; // ::
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
    return true; // ::1
  }
  // IPv4-compatible ::/96, IPv4-mapped ::ffff:0:0/96, AND RFC 2765 IPv4-translated ::ffff:0:0:0/96
  const isIpv4Compatible =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  const isIpv4Mapped =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  const isIpv4Translated =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
  if (isIpv4Compatible || isIpv4Mapped || isIpv4Translated) {
    if (isIpv4Compatible) return true;
    const a = (h[6]! >>> 8) & 0xff;
    const b = h[6]! & 0xff;
    const c = (h[7]! >>> 8) & 0xff;
    const d = h[7]! & 0xff;
    return isPrivateOrReservedIpv4Octets(a, b, c, d);
  }
  // NAT64 prefixes 64:ff9b::/96 and 64:ff9b:1::/48
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    const a = (h[6]! >>> 8) & 0xff;
    const b = h[6]! & 0xff;
    const c = (h[7]! >>> 8) & 0xff;
    const d = h[7]! & 0xff;
    if (h[2] === 0x0001 || (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0)) {
      return isPrivateOrReservedIpv4Octets(a, b, c, d);
    }
    return isPrivateOrReservedIpv4Octets(a, b, c, d);
  }
  // 6to4 2002::/16 embedded IPv4
  if (h[0] === 0x2002) {
    return isPrivateOrReservedIpv4Octets(
      (h[1]! >>> 8) & 0xff,
      h[1]! & 0xff,
      (h[2]! >>> 8) & 0xff,
      h[2]! & 0xff
    );
  }
  if ((h[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (includes fd00:ec2::254 AWS IMDSv2)
  if ((h[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0]! & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((h[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 docs
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return true; // 2001:2::/48 benchmarking
  if (h[0] === 0x2001 && ((h[1]! & 0xfff0) === 0x0010 || (h[1]! & 0xfff0) === 0x0020)) return true; // ORCHID
  if (h[0] === 0x2001 && h[1] === 0x0000) return true; // Teredo
  return false;
}

/**
 * Validates and canonicalizes a provider sourceUrl into a strictly public HTTP(S) URL
 * without credentials, loopback/private/metadata/mapped/translated IP literals, obfuscated encodings,
 * internal hostnames, risky service ports, or raw HTML/XSS query/fragment payloads.
 * Returns the canonical URL string if safe, or null if rejected. Purely lexical, zero network calls.
 */
export function normalizeAndValidatePublicSourceUrl(rawUrl: string): string | null {
  const urlStr = rawUrl.trim();
  if (!urlStr || urlStr.length > 2048) return null;
  if (/[\u0000-\u0020\u007F\\<>"'`]/.test(urlStr)) return null;
  if (containsUnsafeHtmlOrScript(urlStr) || hasPromptInjection(urlStr)) return null;

  const authMatch = /^https?:\/\/([^/?#]+)/i.exec(urlStr);
  if (!authMatch?.[1]) return null;
  const authority = authMatch[1];
  if (authority.includes('@') || authority.includes('%')) return null;

  let rawHost = authority;
  let rawPort = '';
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx === -1) return null;
    rawHost = authority.slice(0, closeIdx + 1);
    const rest = authority.slice(closeIdx + 1);
    if (rest.startsWith(':')) rawPort = rest.slice(1);
    else if (rest.length > 0) return null;
  } else {
    const colonIdx = authority.lastIndexOf(':');
    if (colonIdx !== -1 && authority.indexOf(':') === colonIdx) {
      rawHost = authority.slice(0, colonIdx);
      rawPort = authority.slice(colonIdx + 1);
    } else if (authority.includes(':')) {
      return null;
    }
  }

  if (rawPort.length > 0) {
    if (!/^\d+$/.test(rawPort)) return null;
    const rawPortNum = Number(rawPort);
    if (!Number.isInteger(rawPortNum) || rawPortNum < 1 || rawPortNum > 65535) return null;
    if (BLOCKED_INTERNAL_PORTS.has(rawPortNum)) return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;

  if (parsed.port !== '') {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535 || BLOCKED_INTERNAL_PORTS.has(portNum)) {
      return null;
    }
  }

  const suffixPayload = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const pctDecodedSuffix = safeDecodePercentBounded(suffixPayload);
  const combinedDecodedSuffix = decodeHtmlEntitiesBounded(pctDecodedSuffix);
  if (
    containsUnsafeHtmlOrScript(suffixPayload) ||
    containsUnsafeHtmlOrScript(pctDecodedSuffix) ||
    containsUnsafeHtmlOrScript(combinedDecodedSuffix) ||
    hasPromptInjection(suffixPayload) ||
    hasPromptInjection(pctDecodedSuffix) ||
    hasPromptInjection(combinedDecodedSuffix)
  ) {
    return null;
  }

  const parsedHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const rawHostClean = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!parsedHost || !rawHostClean || parsedHost.includes('%') || rawHostClean.includes('%')) {
    return null;
  }

  // Reject private/reserved IPv4 and reject any alternate obfuscated IPv4 notation (hex/octal/integer)
  for (const h of [rawHostClean, parsedHost]) {
    const altOctets = parseAlternateOrDottedIpv4(h);
    if (altOctets) {
      if (isPrivateOrReservedIpv4Octets(...altOctets)) return null;
      if (net.isIP(rawHostClean) === 4 && net.isIP(parsedHost) === 4) {
        return parsed.href;
      }
      return null;
    }
  }

  // Check IPv6 literal against BOTH raw and URL-canonicalized form
  if (parsed.hostname.startsWith('[') || rawHost.startsWith('[') || net.isIP(parsedHost) === 6) {
    const parsedHextets = parseIpv6Hextets(parsedHost);
    const rawHextets = parseIpv6Hextets(rawHostClean);
    if (!parsedHextets || !rawHextets) return null;
    if (isBlockedIpv6Hextets(parsedHextets) || isBlockedIpv6Hextets(rawHextets)) return null;
    return parsed.href;
  }

  // Check DNS domain name
  const domain = parsedHost.replace(/\.$/, '');
  if (!domain || !domain.includes('.')) return null;
  if (
    domain === 'localhost' ||
    domain === 'metadata.google.internal' ||
    domain === 'metadata.goog' ||
    domain.endsWith('.localhost') ||
    domain.endsWith('.local') ||
    domain.endsWith('.internal') ||
    domain.endsWith('.localdomain') ||
    domain.endsWith('.lan') ||
    domain.endsWith('.home') ||
    domain.endsWith('.corp') ||
    domain.endsWith('.arpa')
  ) {
    return null;
  }

  const labels = domain.split('.');
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return null;
  }
  const tld = labels[labels.length - 1] ?? '';
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9]{2,})$/.test(tld)) return null;

  return parsed.href;
}

/**
 * Validates that a provider sourceUrl is a strictly public HTTP(S) URL without credentials,
 * loopback/private/metadata IP literals, obfuscated IP encodings, internal hostnames, risky service ports,
 * or HTML/scriptable query/fragment content. Performs purely lexical validation with zero network calls.
 */
export function validateSafePublicSourceUrl(rawUrl: string): boolean {
  return normalizeAndValidatePublicSourceUrl(rawUrl) !== null;
}

/**
 * Validates and sanitizes provider provenance metadata so malformed URLs, negative freshness,
 * or invalid/future timestamps cannot crash AgentResponseSchema validation.
 */
export function sanitizeProviderSourceReference(params: {
  providerResult: LocalGuideProviderResult;
  nowDate: Date;
}): {
  sourceRef: SourceReference;
  warnings: AgentWarning[];
  hadInvalidTimestamp: boolean;
  hadFutureTimestamp: boolean;
} {
  const { providerResult, nowDate } = params;
  const warnings: AgentWarning[] = [];
  const nowIso = nowDate.toISOString();

  const providerName = isSafeProviderString(providerResult.providerName, 1, 150)
    ? providerResult.providerName.trim()
    : 'UnknownLocalGuideProvider';

  const sourceType: SourceReference['sourceType'] = SOURCE_TYPES_ALLOWED.has(providerResult.sourceType)
    ? providerResult.sourceType
    : 'SIMULATED_MOCK';

  let hadInvalidTimestamp = false;
  let hadFutureTimestamp = false;
  let retrievedAtIso = nowIso;

  const safeProvDisplay = sanitizeDisplayText(providerName);
  const parsedTs = normalizeIsoTimestampToUtc(providerResult.retrievedAt);
  if (!parsedTs.valid || !parsedTs.utcIso || parsedTs.ms === undefined) {
    hadInvalidTimestamp = true;
    warnings.push({
      code: 'INVALID_SOURCE_METADATA',
      message: `Provider '${safeProvDisplay}' supplied malformed retrievedAt timestamp '${sanitizeUntrustedDisplayParam(providerResult.retrievedAt, 60)}'; recorded unverified timestamp state.`,
      severity: 'WARNING'
    });
  } else if (parsedTs.ms > nowDate.getTime() + FUTURE_CLOCK_SKEW_MS) {
    hadFutureTimestamp = true;
    warnings.push({
      code: 'FUTURE_TIMESTAMP_DETECTED',
      message: `Provider '${safeProvDisplay}' supplied future retrievedAt timestamp '${sanitizeUntrustedDisplayParam(providerResult.retrievedAt, 60)}'; treated as unverified.`,
      severity: 'WARNING'
    });
  } else {
    retrievedAtIso = parsedTs.utcIso;
  }

  let validUrl: string | undefined;
  if (providerResult.sourceUrl !== undefined && providerResult.sourceUrl !== null) {
    const urlStr = typeof providerResult.sourceUrl === 'string' ? providerResult.sourceUrl.trim() : '';
    const canonicalUrl = urlStr.length > 0 ? normalizeAndValidatePublicSourceUrl(urlStr) : null;
    if (canonicalUrl) {
      validUrl = canonicalUrl;
    } else {
      warnings.push({
        code: 'INVALID_SOURCE_METADATA',
        message: `Provider '${safeProvDisplay}' supplied an unsafe, private, or credentialed sourceUrl; stripped unsafe URL.`,
        severity: 'WARNING'
      });
    }
  }

  let validFreshness: number | undefined;
  if (providerResult.freshnessSeconds !== undefined && providerResult.freshnessSeconds !== null) {
    if (typeof providerResult.freshnessSeconds === 'number' && Number.isFinite(providerResult.freshnessSeconds) && providerResult.freshnessSeconds >= 0) {
      validFreshness = providerResult.freshnessSeconds;
    } else {
      warnings.push({
        code: 'INVALID_SOURCE_METADATA',
        message: `Provider '${providerName}' supplied invalid freshnessSeconds '${String(providerResult.freshnessSeconds)}'; ignored invalid metric.`,
        severity: 'WARNING'
      });
    }
  }

  const confidenceByType: Record<SourceReference['sourceType'], number> = {
    GOVERNMENT_FEED: 0.98,
    LIVE_API: 0.9,
    DATABASE_CACHE: 0.9,
    HISTORICAL_ESTIMATE: 0.65,
    SIMULATED_MOCK: 0.5
  };

  const candidateRef: SourceReference = {
    provider: providerName,
    sourceType,
    retrievedAt: retrievedAtIso,
    ...(validFreshness !== undefined ? { freshnessSeconds: validFreshness } : {}),
    ...(validUrl !== undefined ? { sourceUrl: validUrl } : {}),
    confidence: !providerResult.success ? 0.0 : confidenceByType[sourceType]
  };

  const parsedRef = SourceReferenceSchema.safeParse(candidateRef);
  if (parsedRef.success) {
    return {
      sourceRef: parsedRef.data,
      warnings,
      hadInvalidTimestamp,
      hadFutureTimestamp
    };
  }

  return {
    sourceRef: {
      provider: providerName,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: nowIso,
      confidence: 0.0
    },
    warnings: [
      ...warnings,
      {
        code: 'INVALID_SOURCE_METADATA',
        message: `Sanitized malformed source metadata from '${providerName}'.`,
        severity: 'WARNING'
      }
    ],
    hadInvalidTimestamp: true,
    hadFutureTimestamp
  };
}

/**
 * Sanitizes arbitrary untrusted values before interpolating into user-visible warnings or messages.
 */
export function sanitizeUntrustedDisplayParam(value: unknown, maxLength: number = 120): string {
  const raw = typeof value === 'string' ? value : String(value ?? '');
  const { sanitized } = sanitizeUntrustedText(raw, maxLength);
  return sanitizeDisplayText(sanitized);
}

/**
 * Sanitizes untrusted strings before passing them to LLM prompts or downstream storage.
 */
export function sanitizeUntrustedText(text: string, maxLength: number = 1200): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let injectionDetected = false;
  let cleaned = text
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u180E\uFE00-\uFE0F]/g, '')
    .replace(/[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');

  if (hasPromptInjection(cleaned)) {
    injectionDetected = true;
    const folded = normalizeSecurityScanText(cleaned);
    cleaned = folded;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(cleaned)) {
        cleaned = cleaned.replace(new RegExp(pattern.source, 'gi'), '[filtered-directive]');
      }
    }
  }

  cleaned = sanitizeDisplayText(
    cleaned
      .replace(/<\s*\/?\s*[a-z][a-z0-9-]*(?:[^>]*>|$)/gi, '[filtered-tag]')
      .replace(/<[a-z!\/?][^>]*\bon[a-z]+\s*=[^>]*>/gi, '[filtered-tag]')
  ).trim();
  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength);
  }
  return { sanitized: cleaned, injectionDetected };
}

/**
 * Normalizes a transit mode token to canonical enum names shared with AgentRequest.
 */
export function normalizeTransitMode(mode: string): string {
  const upper = mode.trim().toUpperCase();
  if (['METRO', 'RTC_BUS', 'TRAIN', 'CAB', 'AUTO', 'WALK', 'FLIGHT'].includes(upper)) {
    return upper;
  }
  if (upper.includes('TAXI') || upper.includes('RIDESHARE') || upper.includes('UBER')) return 'CAB';
  if (upper.includes('RICKSHAW')) return 'AUTO';
  if (upper.includes('BUS') || upper.includes('SHUTTLE')) return 'RTC_BUS';
  if (upper.includes('SUBWAY') || upper.includes('METRO')) return 'METRO';
  if (upper.includes('RAIL') || upper.includes('RER') || upper.includes('TRAIN')) return 'TRAIN';
  return upper;
}

/**
 * Canonical check used identically across candidate builder, RSI domain validator, and refiner:
 * a pass violates avoided transit constraints if ANY covered mode falls inside `avoidSet`.
 */
export function doesPassViolateAvoidModes(pass: TransitPassOption, avoidSet: Set<string>): boolean {
  if (avoidSet.size === 0) return false;
  const normalizedModes = pass.transportModesCovered.map(normalizeTransitMode);
  if (normalizedModes.length === 0) return true;
  return normalizedModes.some((m) => avoidSet.has(m));
}

function splitClauses(message: string): string[] {
  return message
    .split(
      /[.;,\n]+|(?=\b(?:instead\s+of|rather\s+than|as\s+opposed\s+to)\b)|\b(?:but|however|although|though|yet)\b|\binstead\b(?!\s+of\b)|\band\s+(?=(?:also\s+)?(?:show|give|include|keep|focus|need|only|skip|avoid|don't|do\s+not|exclude|without|prefer|use|take|want|recommend|allow|stick)\b)/gi
    )
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

function extractModesInClause(clause: string): string[] {
  const found: string[] = [];
  for (const entry of MODE_SYNONYMS) {
    if (entry.patterns.some((p) => p.test(clause))) {
      found.push(entry.canonical);
    }
  }
  return found;
}

/**
 * Detects whether a request requires dynamic, document, OCR, or unsupported-language
 * translation — owned by the Translator Agent (SRS-09) rather than Local Guide Agent.
 */
export function detectTranslationHandoffRequest(
  userMessage: string,
  metadata?: Record<string, unknown>,
  destinationId?: string
): ParsedLocalGuideIntent['translationHandoff'] {
  const metaOcr = typeof metadata?.ocrText === 'string' ? metadata.ocrText.trim() : '';
  const metaDoc = typeof metadata?.documentText === 'string' ? metadata.documentText.trim() : '';
  const metaUntranslated = typeof metadata?.untranslatedText === 'string' ? metadata.untranslatedText.trim() : '';
  const metaTargetLang = typeof metadata?.targetLanguage === 'string' ? metadata.targetLanguage.trim() : undefined;
  const metaForceTranslation = metadata?.translationRequired === true || metadata?.requiresDynamicTranslation === true;

  if (metaOcr || metaDoc || metaUntranslated || metaForceTranslation) {
    return {
      handoffRequired: true,
      targetLanguage: metaTargetLang,
      untranslatedText: metaOcr || metaDoc || metaUntranslated || userMessage.trim(),
      reason: 'Dynamic document/OCR/arbitrary text translation is owned by translator_agent (SRS-09).'
    };
  }

  const lower = userMessage.toLowerCase();
  const explicitTargetLang = ALL_KNOWN_LANGUAGES.find((lang) =>
    new RegExp(
      `\\b(?:(?:to|into|in)\\s+${lang}|${lang}\\s+(?:phrases?|translations?|words?|sentences?|text|script))\\b`,
      'i'
    ).test(userMessage)
  );

  const ocrOrDocMention =
    /\b(?:ocr|scan(?:ned)?\s+(?:text|sign|menu|document)|photo\s+of\s+(?:a\s+)?(?:sign|menu|notice)|medical\s+form|legal\s+(?:document|notice|contract)|lease\s+agreement|email\s+into|paragraph\s+(?:in|into)|interpret\s+this)\b/i.test(
      lower
    );
  const dynamicTranslateVerb =
    /\btranslate\b(?:\s+(?:this|the\s+following|my|exact|custom|word[-\s]?for[-\s]?word))?/i.test(lower);
  const quotedCustomPhraseMatch =
    /(?:translate|interpret|convert|how\s+do\s+(?:i|you)\s+say|say\s+this)\s+["'“]([^"'”]{4,240})["'”]/i.exec(userMessage);

  const supportedForDest = destinationId ? SUPPORTED_LANGUAGE_BY_DESTINATION[destinationId] : undefined;
  const askingPhraseInLanguage =
    /\b(?:phrases?|how\s+to\s+say|how\s+do\s+(?:i|you)\s+say|translate|interpret|speak)\b/i.test(lower) &&
    explicitTargetLang !== undefined;

  if (
    askingPhraseInLanguage &&
    explicitTargetLang &&
    explicitTargetLang !== 'english' &&
    (!supportedForDest || !supportedForDest.includes(explicitTargetLang))
  ) {
    return {
      handoffRequired: true,
      targetLanguage: capitalizeWord(explicitTargetLang),
      untranslatedText: quotedCustomPhraseMatch?.[1]?.trim() || userMessage.trim(),
      reason: `Curated scenario phrases for '${destinationId ?? 'requested destination'}' do not cover '${capitalizeWord(explicitTargetLang)}'; delegating to translator_agent.`
    };
  }

  if (ocrOrDocMention || dynamicTranslateVerb || quotedCustomPhraseMatch) {
    const isScenarioPhraseAskOnly =
      /\b(?:scenario|common|basic|local|helpful|key)\s+phrases?\b/i.test(lower) &&
      !ocrOrDocMention &&
      !quotedCustomPhraseMatch &&
      !/\btranslate\b/i.test(lower);

    if (!isScenarioPhraseAskOnly) {
      const colonRemainderMatch = /:\s*(.{6,})$/i.exec(userMessage);
      return {
        handoffRequired: true,
        targetLanguage: explicitTargetLang ? capitalizeWord(explicitTargetLang) : metaTargetLang,
        untranslatedText:
          quotedCustomPhraseMatch?.[1]?.trim() ||
          colonRemainderMatch?.[1]?.trim() ||
          userMessage.trim(),
        reason: 'Free-form, custom sentence, document, or OCR translation must be delegated to translator_agent.'
      };
    }
  }

  return { handoffRequired: false };
}

function capitalizeWord(word: string): string {
  return word.length > 0 ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word;
}

export function isValidDestinationIdFormat(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  if (/(\.\.|%|\/|\\|\s)/.test(trimmed)) return false;
  return /^[a-z0-9][a-z0-9_-]{1,63}$/i.test(trimmed);
}

export function normalizeDestinationLookupText(value: string): string {
  return value.normalize('NFKD').replace(/\p{Mn}/gu, '').trim().toLowerCase();
}

const WORLD_CITIES_NON_CATALOG = [
  'ho chi minh city',
  'rio de janeiro',
  'kuala lumpur',
  'san francisco',
  'buenos aires',
  'mexico city',
  'los angeles',
  'new delhi',
  'new york',
  'abu dhabi',
  'chiang mai',
  'hong kong',
  'cape town',
  'sao paulo',
  'johannesburg',
  'copenhagen',
  'reykjavik',
  'bengaluru',
  'bangalore',
  'amsterdam',
  'barcelona',
  'melbourne',
  'hyderabad',
  'edinburgh',
  'wellington',
  'marrakech',
  'stockholm',
  'singapore',
  'frankfurt',
  'manchester',
  'casablanca',
  'rotterdam',
  'jerusalem',
  'kathmandu',
  'vancouver',
  'brussels',
  'budapest',
  'helsinki',
  'montreal',
  'shanghai',
  'istanbul',
  'florence',
  'auckland',
  'santiago',
  'kolkata',
  'calcutta',
  'salzburg',
  'bangkok',
  'beijing',
  'chicago',
  'jakarta',
  'nairobi',
  'seattle',
  'toronto',
  'hamburg',
  'seville',
  'venice',
  'prague',
  'vienna',
  'warsaw',
  'athens',
  'lisbon',
  'zurich',
  'geneva',
  'berlin',
  'munich',
  'madrid',
  'sydney',
  'manila',
  'taipei',
  'mumbai',
  'bombay',
  'madras',
  'jaipur',
  'london',
  'dublin',
  'krakow',
  'bogota',
  'kyoto',
  'osaka',
  'tokyo',
  'seoul',
  'dubai',
  'cairo',
  'milan',
  'delhi',
  'hanoi',
  'macau',
  'porto',
  'perth',
  'kochi',
  'doha',
  'oslo',
  'bern',
  'pune',
  'rome'
];

const NON_PLACE_WORDS_FOLDED = new Set([
  'english', 'tamil', 'hindi', 'french', 'japanese', 'spanish', 'arabic', 'german',
  'italian', 'korean', 'chinese', 'mandarin', 'thai', 'portuguese', 'russian', 'dutch',
  'local', 'public', 'private', 'general', 'advance', 'person', 'cash', 'card', 'coins',
  'consulate', 'temple', 'temples', 'shrine', 'shrines', 'church', 'churches', 'mosque', 'mosques',
  'metro', 'metros', 'subway', 'subways', 'bus', 'buses', 'train', 'trains', 'rail', 'transit', 'pass', 'passes',
  'restaurant', 'restaurants', 'cafe', 'cafes', 'bar', 'bars', 'club', 'clubs', 'pub', 'pubs', 'diner', 'diners', 'eateries',
  'hotel', 'hotels', 'hostel', 'hostels', 'taxi', 'taxis', 'cab', 'cabs', 'ride', 'rides', 'rideshare', 'rideshares',
  'airport', 'airports', 'museum', 'museums', 'market', 'markets', 'shop', 'shops', 'store', 'stores', 'station', 'stations',
  'street', 'streets', 'beach', 'beaches', 'park', 'parks', 'building', 'buildings',
  'venue', 'venues', 'site', 'sites', 'place', 'places', 'attraction', 'attractions',
  'monument', 'monuments', 'palace', 'palaces', 'cathedral', 'cathedrals', 'fort', 'forts',
  'neighborhood', 'neighborhoods', 'district', 'districts', 'accommodation', 'accommodations', 'lodging', 'stay', 'stays',
  'vegetarian', 'vegan', 'dietary', 'halal', 'kosher', 'food', 'water', 'dining',
  'wheelchair', 'mobility', 'stairs', 'elevator', 'lift', 'accessibility', 'accessible',
  'emergency', 'safety', 'scam', 'scams', 'crime', 'night', 'day', 'morning', 'evening', 'weather',
  'summer', 'winter', 'spring', 'autumn', 'fall', 'today', 'tomorrow', 'weekend',
  'etiquette', 'customs', 'culture', 'cultural', 'rule', 'rules', 'law', 'laws', 'regulations',
  'tipping', 'tip', 'tips', 'gratuity', 'norm', 'norms', 'phrase', 'phrases', 'greeting', 'greetings', 'translation',
  'seniors', 'elderly', 'kids', 'children', 'family', 'group', 'groups', 'traveler', 'travelers', 'traveller', 'travellers',
  'tourist', 'tourists', 'visitor', 'visitors', 'beginners', 'official', 'sources', 'detail', 'details', 'full',
  'travel', 'guide', 'guides', 'advice', 'info', 'information', 'transport', 'transportation',
  'small', 'large', 'big', 'good', 'best', 'better', 'average', 'normal', 'typical', 'budget', 'luxury',
  'cheap', 'expensive', 'fine', 'casual', 'fast', 'late', 'early', 'solo', 'foreign', 'domestic', 'international',
  'other', 'another', 'first', 'last', 'next', 'new', 'old', 'major', 'minor', 'main', 'nearby', 'central',
  'crowded', 'busy', 'quiet', 'common', 'basic', 'standard', 'usual', 'customary', 'mandatory', 'statutory',
  'courtesy', 'government', 'verified', 'recent', 'current', 'upcoming', 'daily', 'weekly', 'monthly', 'annual',
  'please', 'kindly', 'give', 'show', 'tell', 'find', 'get', 'need', 'want', 'check',
  'is', 'are', 'was', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did',
  'can', 'could', 'would', 'should', 'will', 'may', 'might', 'must',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'the', 'a', 'an', 'me', 'us', 'you', 'him', 'her', 'them', 'it', 'my', 'our', 'your',
  'this', 'that', 'these', 'those', 'all', 'both', 'some', 'any', 'no', 'none',
  'what', 'which', 'where', 'when', 'how', 'who', 'why',
  'anna salai', 'marina beach', 'terminal', 'city', 'cities', 'town', 'downtown', 'area', 'areas', 'country'
]);

const COUNTRY_NAME_BY_CODE_LOOKUP: Record<string, string> = {
  in: 'india',
  fr: 'france',
  jp: 'japan',
  gb: 'united kingdom',
  uk: 'united kingdom',
  us: 'united states',
  de: 'germany',
  it: 'italy',
  es: 'spain',
  ch: 'switzerland',
  br: 'brazil',
  th: 'thailand',
  sg: 'singapore',
  ae: 'united arab emirates'
};

/**
 * Strips origin, home-location, transit-stop, layover, and negated-city clauses
 * before parsing destination names so non-target cities never hijack resolution.
 */
export function stripOriginClauses(text: string): string {
  return text
    .replace(
      /(?:^|[\s,;])(?:my\s+|the\s+)?(?:trip\s+)?origin\s*(?:is|:)?\s+[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s*(?:,|;|\band\b|\bdestination\b|\bto\b|\bfor\b|\.|$))/giu,
      ' '
    )
    .replace(
      /\b(?:live|living|reside|residing|based(?:\s+out\s+of)?|located|stay|staying)\s+(?:in|at|of)\s+[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s*(?:,|;|\band\b|\bvisiting\b|\btravel|\bfly|\bgoing\b|\bheaded\b|\bneed\b|\bwant\b|\bto\b|\bfor\b|\.|$))/giu,
      ' '
    )
    .replace(
      /\b(?:home(?:town|\s+base|\s+location|\s+city|\s+country)?(?:\s+is|:)?)\s+[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s*(?:,|;|\band\b|\bvisiting\b|\brequest|\bneed\b|\bto\b|\bfor\b|\.|$))/giu,
      ' '
    )
    .replace(
      /\b(?:traveler|traveller|user|flying|traveling|travelling|departing|departed|coming|starting|originally|hailing)\s+from\s+[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s+(?:to|for|visiting|via|requesting|headed|going)\b|[,.]|$)/giu,
      ' '
    )
    .replace(
      /\b[\p{L}][\p{L}'’-]{1,28}\s+(?:traveler|traveller|resident|citizen|native|commuter)s?\b/giu,
      ' '
    )
    .replace(
      /\bfrom\s+[\p{L}][\p{L}\s'’.-]{1,30}?(?=\s+(?:to|visiting|headed\s+to|going\s+to|flying\s+to|travel(?:ing|ling)\s+to|bound\s+for)\b)/giu,
      ' '
    )
    .replace(
      /\b(?:(?:with\s+(?:a\s+)?)?(?:transit\s+stop|layover|stopover|connecting|transferring|passing\s+through))(?:\s+(?:is|in|at|via))?\s+(?:in\s+|at\s+|via\s+)?[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s*(?:,|;|\bbefore\b|\bon\s+my\s+way\b|\band\b|\bto\b|\bfor\b|\bwhile\b|\.|$))/giu,
      ' '
    )
    .replace(
      /\b(?:instead\s+of|rather\s+than|skip|ignore|forget|exclude|excluding|without|other\s+than|(?:do\s+not|don't|never)\s+(?:include|show|use|want|give|return|mention|fetch)(?:\s+(?:customs|rules|etiquette|guides?|data)\s+(?:from|for|of|in))?|(?<!\bi\s+am\s+|\bare\s+|\bis\s+|\bit's\s+|\bim\s+)not\s+(?!(?:clear|sure|certain|familiar|convinced|decided|knowing|aware|applicable|mandatory|customary)\b)(?:about\s+)?)\s*(?:customs\s+(?:from|for|of|in)\s+)?[\p{L}][\p{L}\s'’.-]{1,35}?(?=\s*(?:,|;|—|–|:|\bgive\b|\bshow\b|\buse\b|\bget\b|\breturn\b|\btell\b|\bwant\b|\bneed\b|\bprefer\b|\band\b|\.|$))/giu,
      ' '
    );
}

function findWorldCitiesInText(foldedText: string): string[] {
  const hits: string[] = [];
  for (const city of WORLD_CITIES_NON_CATALOG) {
    const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(city)}(?=$|[^\\p{L}\\p{N}])`, 'u');
    if (regex.test(foldedText)) {
      const overlapsLonger = hits.some((h) => h.includes(city));
      if (!overlapsLonger) {
        hits.push(city);
      }
    }
  }
  return hits;
}

function toDisplayCityName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function isCityOrLandmarkConflictWithContext(
  candidate: string,
  knownDestinations: IDestination[],
  ctxDestName?: string,
  ctxDestCountryCode?: string
): boolean {
  const foldedCandidate = normalizeDestinationLookupText(candidate);
  const foldedCtxName = ctxDestName ? normalizeDestinationLookupText(ctxDestName) : '';
  const ctxCountryName = ctxDestCountryCode
    ? COUNTRY_NAME_BY_CODE_LOOKUP[ctxDestCountryCode.toLowerCase()]
    : undefined;

  if (foldedCtxName && foldedCandidate === foldedCtxName) {
    return false;
  }
  if (ctxCountryName && foldedCandidate === ctxCountryName) {
    return false;
  }

  for (const dest of knownDestinations) {
    const foldedDest = normalizeDestinationLookupText(dest.name);
    if (
      foldedDest !== foldedCtxName &&
      new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(foldedDest)}(?=$|[^\\p{L}\\p{N}])`, 'u').test(foldedCandidate)
    ) {
      return true;
    }
  }

  const worldHits = findWorldCitiesInText(foldedCandidate);
  return worldHits.length > 0;
}

function stripNegatedMobilityPhrases(clause: string): string {
  return clause
    .replace(
      /\b(?:do\s+not|don't|dont|doesn't|does\s+not|no\s+longer|not)\s+(?:have\s+(?:any\s+)?(?:difficulty|trouble|problems?|issues?)\s+(?:with\s+)?stairs|(?:need|require|use|have)\s+(?:a\s+|an\s+|any\s+)?(?:wheelchair|elevator|lift|step[-\s]?free|mobility)(?:\s+(?:assistance|aid|access|transit|route|routes|needed|required))?)/gi,
      ' '
    )
    .replace(
      /\b(?:neither(?:\s+of\s+us|\s+one)?|none\s+of\s+(?:us|them|my\s+\w+|our\s+\w+|the\s+\w+(?:\s+\w+)?)|no\s+one|nobody(?:\s+in\s+(?:my|our|the)\s+\w+)?)\s+(?:uses?|needs?|requires?|is\s+in|has)\s+(?:a\s+|an\s+|any\s+)?(?:wheelchair|step[-\s]?free(?:\s+transit|\s+access)?|elevator|lift|mobility(?:\s+(?:assistance|aid|access))?)\b/gi,
      ' '
    )
    .replace(
      /\b(?:wheelchair|step[-\s]?free|elevator|lift|mobility)(?:\s+(?:assistance|aid|access|transit))?\s+(?:is\s+not|are\s+not|isn't|aren't|wasn't|weren't|won't\s+be|(?:is\s+|are\s+)?no\s+longer|(?:is|are)\s+not)\s+(?:needed|required|necessary)\b/gi,
      ' '
    )
    .replace(
      /\b(?:no|zero)\s+(?:wheelchair|step[-\s]?free|elevator|lift|mobility)\s+(?:needed|required|restrictions?|assistance|aid|access|issues?|problems?|needs?)\b/gi,
      ' '
    )
    .replace(
      /\b(?:no|zero)\s+(?:stair|mobility)\s+(?:restrictions?|limitations?|issues?|problems?)\b/gi,
      ' '
    )
    .replace(/\b(?:no|zero)\s+(?:difficulty|trouble|problem|problems|issue|issues)\s+(?:with\s+|climbing\s+)?stairs\b/gi, ' ')
    .replace(/\bstairs\s+(?:are|is)\s+(?:fine|ok|okay|manageable|no\s+(?:problem|issue)|not\s+(?:a|an)\s+(?:problem|issue))\b/gi, ' ')
    .replace(/\bwithout\s+(?:a\s+|any\s+)?(?:wheelchair|mobility\s+(?:assistance|aid))\b/gi, ' ')
    .replace(/\bnot\s+(?:using\s+)?(?:in\s+a\s+|a\s+)?wheelchair(?:\s+user)?\b/gi, ' ')
    .replace(/\b(?:not|aren't|are\s+not)\s+restricted\s+(?:by|to)\s+stairs\b/gi, ' ');
}

/**
 * Parses natural-language intent, destination signals, negations, mobility/stairs constraints,
 * customary/official/safety focus, and Translation Agent handoffs.
 */
export function parseLocalGuideIntent(
  request: AgentRequest,
  knownDestinations: IDestination[] = [],
  resolvedDestinationIdHint?: string
): ParsedLocalGuideIntent {
  const { sanitized, injectionDetected } = sanitizeUntrustedText(request.userMessage, 1500);
  const lower = sanitized.toLowerCase();
  const strippedForDest = stripOriginClauses(sanitized).normalize('NFC');
  const foldedStrippedForDest = normalizeDestinationLookupText(strippedForDest);

  let requestedDestinationText: string | undefined;
  let matchedCatalogId: string | undefined = resolvedDestinationIdHint;
  const matchedCatalogDests: IDestination[] = [];

  const explicitQualifiedNonCatalog: string[] = [];

  for (const dest of knownDestinations) {
    const foldedDestName = normalizeDestinationLookupText(dest.name);
    const destNameRegex = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(foldedDestName)}(?=$|[^\\p{L}\\p{N}])`, 'u');
    if (destNameRegex.test(foldedStrippedForDest)) {
      const qualMismatch = findQualifiedMismatchForCatalogDest(strippedForDest, dest);
      if (qualMismatch) {
        explicitQualifiedNonCatalog.push(qualMismatch);
      } else {
        matchedCatalogDests.push(dest);
      }
    }
  }

  const worldCityHits = findWorldCitiesInText(foldedStrippedForDest).filter(
    (city) => !matchedCatalogDests.some((d) => normalizeDestinationLookupText(d.name) === city)
  );

  const hasExplicitMultiChoice = /\b(?:and|or|vs|versus|compare|either|between)\b|\//i.test(strippedForDest);
  let ambiguousDestinationNames: string[] = [];
  if (matchedCatalogDests.length === 1) {
    if (worldCityHits.length > 0) {
      const catPrioritized = new RegExp(
        `\\b(?:destination\\s*(?:is|:)?|guide\\s+(?:for|to)|etiquette\\s+(?:in|for)|customs\\s+(?:in|for)|to|for|in|at|visiting)\\s+${escapeRegExp(normalizeDestinationLookupText(matchedCatalogDests[0]!.name))}\\b`,
        'i'
      ).test(foldedStrippedForDest);
      const anyWorldCityTargeted = worldCityHits.some((w) =>
        new RegExp(
          `\\b(?:destination\\s*(?:is|:)?|guide\\s+(?:for|to)|etiquette\\s+(?:in|for)|customs\\s+(?:in|for)|to|for|in|at|visiting)\\s+${escapeRegExp(w)}\\b`,
          'i'
        ).test(foldedStrippedForDest)
      );
      if (hasExplicitMultiChoice || !catPrioritized || anyWorldCityTargeted) {
        ambiguousDestinationNames = [
          matchedCatalogDests[0]!.name,
          ...worldCityHits.map(toDisplayCityName)
        ];
      } else {
        requestedDestinationText = matchedCatalogDests[0]!.name;
        matchedCatalogId = matchedCatalogDests[0]!.destinationId;
      }
    } else {
      requestedDestinationText = matchedCatalogDests[0]!.name;
      matchedCatalogId = matchedCatalogDests[0]!.destinationId;
    }
  } else if (matchedCatalogDests.length > 1) {
    const prioritized = matchedCatalogDests.filter((d) =>
      new RegExp(
        `\\b(?:destination\\s*(?:is|:)?|guide\\s+(?:for|to)|etiquette\\s+(?:in|for)|customs\\s+(?:in|for)|to|for)\\s+${escapeRegExp(normalizeDestinationLookupText(d.name))}\\b`,
        'i'
      ).test(foldedStrippedForDest)
    );
    if (prioritized.length === 1 && !hasExplicitMultiChoice && worldCityHits.length === 0) {
      requestedDestinationText = prioritized[0]!.name;
      matchedCatalogId = prioritized[0]!.destinationId;
    } else {
      ambiguousDestinationNames = [
        ...matchedCatalogDests.map((d) => d.name),
        ...worldCityHits.map(toDisplayCityName)
      ];
    }
  } else if (worldCityHits.length > 1) {
    ambiguousDestinationNames = worldCityHits.map(toDisplayCityName);
  } else if (worldCityHits.length === 1) {
    requestedDestinationText = toDisplayCityName(worldCityHits[0]!);
  }

  if (matchedCatalogDests.length === 0 && explicitQualifiedNonCatalog.length === 1 && !requestedDestinationText) {
    requestedDestinationText = explicitQualifiedNonCatalog[0];
  } else if (
    explicitQualifiedNonCatalog.length > 0 &&
    !requestedDestinationText &&
    matchedCatalogDests.length + explicitQualifiedNonCatalog.length > 1 &&
    ambiguousDestinationNames.length === 0
  ) {
    ambiguousDestinationNames = [
      ...matchedCatalogDests.map((d) => d.name),
      ...explicitQualifiedNonCatalog,
      ...worldCityHits.map(toDisplayCityName)
    ];
  }

  if (!requestedDestinationText && ambiguousDestinationNames.length === 0) {
    // Reject explicit malformed or path-traversal destination tokens embedded in userMessage
    const rawDestIdToken = /\b(dst_[^\s,?!;]+)/i.exec(sanitized)?.[1];
    if (rawDestIdToken && !isValidDestinationIdFormat(rawDestIdToken)) {
      requestedDestinationText = rawDestIdToken;
    } else {
      const traversalMatch =
        /(?:^|[\s(,])(\.{1,2}[/\\][^\s,?!;]+|[/\\](?:etc|passwd|shadow|proc|var|usr|home|root|tmp|windows|system32)(?:[/\\][^\s,?!;]*)?|[a-z]:\\[^\s,?!;]+|[^\s,?!;]*(?:%2e%2e|%2f|%5c)[^\s,?!;]*)/i.exec(
          sanitized
        );
      if (traversalMatch?.[1]) {
        requestedDestinationText = traversalMatch[1];
      }
    }
  }

  if (!requestedDestinationText && ambiguousDestinationNames.length === 0) {
    const ctxDestObj = request.relevantTripContext?.destination;
    const hasExplicitCtxDest = Boolean(ctxDestObj?.destinationId || ctxDestObj?.name);

    const ctxCatalogDest = knownDestinations.find(
      (d) =>
        (ctxDestObj?.destinationId &&
          d.destinationId.toLowerCase() === ctxDestObj.destinationId.trim().toLowerCase()) ||
        (ctxDestObj?.name &&
          normalizeDestinationLookupText(d.name) === normalizeDestinationLookupText(ctxDestObj.name))
    );
    const ctxCountryCode = ctxCatalogDest?.countryCode;

    const NON_PLACE_EXTRA = new Set([
      'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
      'few', 'many', 'several', 'various', 'certain', 'sure', 'clear', 'safe', 'unsafe',
      'only', 'just', 'merely', 'strictly', 'exclusively', 'mainly', 'mostly', 'primarily',
      'also', 'even', 'still', 'about', 'regarding', 'concerning',
      'focus', 'focusing', 'focused', 'keep', 'include', 'including', 'exclude', 'excluding',
      'omit', 'omitting', 'skip', 'skipping', 'without', 'instead', 'prefer', 'preferring',
      'list', 'listing', 'share', 'sharing', 'explain', 'describe', 'summarize', 'overview', 'summary',
      'look', 'return', 'read', 'ask', 'use', 'using', 'apply', 'applies',
      'important', 'essential', 'necessary', 'helpful', 'useful', 'brief', 'concise', 'quick', 'simple',
      'short', 'complete', 'entire', 'whole', 'such', 'same', 'each', 'either', 'neither',
      'extra', 'additional', 'further', 'much', 'little', 'very', 'really', 'quite', 'too', 'so', 'yet',
      'not', 'never', 'always', 'often', 'sometimes', 'usually', 'generally', 'normally', 'typically',
      'currently', 'recently', 'tonight', 'yesterday', 'holiday', 'holidays', 'vacation',
      'trip', 'trips', 'visit', 'visits', 'visiting', 'tour', 'tours', 'touring',
      'parent', 'parents', 'partner', 'spouse', 'friend', 'friends', 'colleague', 'colleagues',
      'infant', 'infants', 'baby', 'babies', 'toddler', 'toddlers', 'disabled', 'pregnant',
      'guest', 'guests', 'passenger', 'passengers', 'rider', 'riders',
      'nights', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years', 'hour', 'hours', 'minutes',
      'photography', 'photographs', 'photo', 'photos', 'filming', 'video', 'videos', 'camera', 'cameras',
      'drone', 'drones', 'selfie', 'selfies', 'business', 'work', 'working', 'meeting', 'meetings',
      'conference', 'conferences', 'religious', 'religion', 'religions', 'worship', 'prayer', 'prayers',
      'pilgrimage', 'ritual', 'rituals', 'ceremony', 'ceremonies', 'festival', 'festivals',
      'attire', 'dress', 'dressing', 'clothing', 'clothes', 'footwear', 'shoes', 'modesty',
      'alcohol', 'drinking', 'smoking', 'vaping', 'tobacco', 'medication', 'medications', 'medicine', 'medicines',
      'pharmacy', 'pharmacies', 'prescription', 'prescriptions', 'luggage', 'baggage', 'suitcases',
      'backpacks', 'strollers', 'wheelchairs', 'sightseeing', 'swimming', 'hiking', 'cycling', 'driving',
      'parking', 'walking', 'queueing', 'queuing', 'queues', 'bargaining', 'haggling', 'shopping', 'eating',
      'greeting', 'greetings', 'gestures', 'manners', 'noise', 'silence', 'privacy', 'security',
      'payments', 'contactless', 'currency', 'exchange', 'sim', 'wifi', 'roaming',
      'visa', 'visas', 'passport', 'passports', 'immigration', 'vaccine', 'vaccines', 'vaccination', 'vaccinations',
      'health', 'insurance', 'emergencies', 'events', 'concerts', 'theaters', 'theatres', 'cinemas',
      'galleries', 'exhibitions', 'excursions', 'transfers', 'layovers', 'connections',
      'bills', 'receipts', 'service', 'staff', 'waiters', 'drivers', 'porters', 'concierge', 'hosts',
      'then', 'now', 'here', 'there', 'actually', 'basically', 'specifically', 'especially', 'particularly'
    ]);
    const isNonPlaceToken = (t: string): boolean => NON_PLACE_WORDS_FOLDED.has(t) || NON_PLACE_EXTRA.has(t);

    const stopDelimiters =
      '(?=\\s+(?:with|without|but|and|or|vs|versus|on|in|for|to|at|from|of|by|about|regarding|during|while|when|where|which|that|if|please|kindly|only|just|hotels?|restaurants?|taxis?|cabs?|tipping|etiquette|customs|rules?|laws?|transit|passes?|phrases?|safety|weather)\\b|\\s*[,?!.;:—–/]|$)';
    const placeAtom = "[\\p{L}\\p{Mn}'’-]{2,28}(?:\\s+(?:de|da|do|dos|del|la|le|el|al|[\\p{L}\\p{Mn}'’-]{2,20})){0,2}?";
    const prepPattern = new RegExp(
      `\\b(?:destination\\s*(?:is|:)?|(?:local|travel|city)\\s+guide\\s+(?:for|to|of|in)|guides?\\s+(?:for|to|of)|etiquette\\s+(?:in|for|at|near)|customs\\s+(?:in|for|at|near)|tipping(?:\\s+norms?)?\\s+(?:in|for|at)|transit(?:\\s+passes?)?\\s+(?:in|for|at)|passes?\\s+(?:in|for)|rules?\\s+(?:in|for|at|near)|laws?\\s+(?:in|for|at|near)|trip\\s+to|going\\s+to|headed\\s+to|flying\\s+to|travel(?:ing|ling)\\s+to|visit(?:ing)?|near|in|to|for|at)\\s+(?!the\\s+(?:city|country|area|local|public|evening|morning|night)\\b)(${placeAtom})${stopDelimiters}`,
      'giu'
    );
    const cityFirstInput = strippedForDest.replace(
      /^(?:please\s+|kindly\s+)?(?:(?:only|just|merely|strictly)\s+)?(?:give\s+(?:me|us)\s+|show\s+(?:me|us)\s+|tell\s+(?:me|us)\s+(?:about\s+)?|focus\s+on\s+|provide\s+|find\s+|get\s+|check\s+|what\s+(?:are|is)\s+(?:the\s+)?)(?:(?:only|just)\s+)?/i,
      ''
    );
    const cityFirstPattern = new RegExp(
      `(?:^|[.;,:?!\\n]\\s*|\\b(?:compare|between|either|vs\\.?|versus|and|or)\\s+)(${placeAtom})\\s+(?:local\\s+guide|travel\\s+guide|city\\s+guide|etiquette|customs|tipping(?:\\s+norms?)?|transit(?:\\s+(?:passes?|guidance|rules?|tips?))?|passes?|visitor\\s+rules|cultural\\s+phrases|phrases|rules?|laws?)(?=\\s|$|[.,?!;:])`,
      'giu'
    );
    const comparePairPattern = new RegExp(
      `\\b(?:compare|between|either)\\s+(${placeAtom})\\s+(?:vs\\.?|versus|and|or)\\s+(${placeAtom})(?=\\s+(?:local\\s+guide|travel\\s+guide|city\\s+guide|etiquette|customs|tipping(?:\\s+norms?)?|transit(?:\\s+(?:passes?|guidance|rules?|tips?))?|passes?|visitor\\s+rules|cultural\\s+phrases|phrases|rules?|laws?|with|for|in|please)|\\s*[,?!.;:—–/]|$)`,
      'giu'
    );

    const validCandidates: string[] = [];
    const seenCandidateKeys = new Set<string>();
    const prepCandidates = Array.from(strippedForDest.matchAll(prepPattern)).map((m) => ({
      text: m[1]!,
      viaBareFor:
        !/^(?:(?:local|travel|city)\s+)?guides?\s+for\b/i.test(m[0]) &&
        /^(?:(?:etiquette|customs|tipping(?:\s+norms?)?|transit(?:\s+passes?)?|passes?|rules?|laws?)\s+)?for\b/i.test(
          m[0]
        )
    }));
    const cityFirstCandidates = Array.from(cityFirstInput.matchAll(cityFirstPattern)).map((m) => ({
      text: m[1]!,
      viaBareFor: false
    }));
    const compareCandidates = Array.from(strippedForDest.matchAll(comparePairPattern)).flatMap((m) => [
      { text: m[1]!, viaBareFor: false },
      { text: m[2]!, viaBareFor: false }
    ]);
    const rawMatches = [...prepCandidates, ...cityFirstCandidates, ...compareCandidates].filter((c) => Boolean(c.text));

    for (const rawMatch of rawMatches) {
      const rawTrimmed = rawMatch.text.trim();
      const rawConflicts = isCityOrLandmarkConflictWithContext(
        rawTrimmed,
        knownDestinations,
        ctxDestObj?.name,
        ctxCountryCode
      );
      if (hasExplicitCtxDest && !rawConflicts && LANDMARK_SUFFIX_REGEX.test(rawTrimmed)) {
        continue;
      }

      let candidateTokensRaw = rawTrimmed.split(/\s+/).filter(Boolean);
      while (
        candidateTokensRaw.length > 0 &&
        isNonPlaceToken(normalizeDestinationLookupText(candidateTokensRaw[0]!))
      ) {
        candidateTokensRaw = candidateTokensRaw.slice(1);
      }
      while (
        candidateTokensRaw.length > 0 &&
        isNonPlaceToken(normalizeDestinationLookupText(candidateTokensRaw[candidateTokensRaw.length - 1]!))
      ) {
        candidateTokensRaw = candidateTokensRaw.slice(0, -1);
      }
      if (candidateTokensRaw.length === 0) continue;

      const candidate = candidateTokensRaw.join(' ');
      const candidateFolded = normalizeDestinationLookupText(candidate);
      const candidateTokens = candidateFolded.split(/\s+/);

      const isTopicNounAfterBareFor =
        rawMatch.viaBareFor &&
        !/\p{Lu}/u.test(candidate) &&
        !WORLD_CITIES_NON_CATALOG.includes(candidateFolded) &&
        !knownDestinations.some((d) => normalizeDestinationLookupText(d.name) === candidateFolded) &&
        (candidateTokens.some((t) => isNonPlaceToken(t)) ||
          /(?:graphy|ology|tion|sion|ment|ness|ity|ism|ing|ics)$/i.test(candidateFolded));

      const isStopwordPhrase =
        isTopicNounAfterBareFor ||
        isNonPlaceToken(candidateFolded) ||
        candidateTokens.every((t) => isNonPlaceToken(t)) ||
        (hasExplicitCtxDest &&
          ctxCountryCode &&
          COUNTRY_NAME_BY_CODE_LOOKUP[ctxCountryCode.toLowerCase()] === candidateFolded);
      if (isStopwordPhrase) continue;

      const conflictsWithCtxOrAnotherCity = isCityOrLandmarkConflictWithContext(
        candidate,
        knownDestinations,
        ctxDestObj?.name,
        ctxCountryCode
      );
      const isVenueVisitWithCtx =
        hasExplicitCtxDest &&
        !conflictsWithCtxOrAnotherCity &&
        LANDMARK_SUFFIX_REGEX.test(candidate);
      if (isVenueVisitWithCtx) continue;

      if (!seenCandidateKeys.has(candidateFolded)) {
        seenCandidateKeys.add(candidateFolded);
        validCandidates.push(candidate);
      }
    }

    if (validCandidates.length > 1) {
      ambiguousDestinationNames = validCandidates.map(toDisplayCityName);
    } else if (validCandidates.length === 1) {
      requestedDestinationText = validCandidates[0];
    }
  }

  const clauses = splitClauses(sanitized);
  const avoidedModesFromConstraints = new Set<string>(
    (request.relevantTripContext?.constraints?.avoidTransitModes ?? []).map(normalizeTransitMode)
  );
  const preferredModesFromConstraints = new Set<string>(
    (request.relevantTripContext?.constraints?.preferredTransitModes ?? []).map(normalizeTransitMode)
  );
  const avoidTransitModes = new Set<string>(avoidedModesFromConstraints);
  const preferredTransitModes = new Set<string>(preferredModesFromConstraints);
  const conflictingTransitModes = new Set<string>();
  const excludedSections = new Set<'ETIQUETTE' | 'TIPPING' | 'TRANSIT' | 'PHRASES'>();

  for (const mode of avoidedModesFromConstraints) {
    if (preferredModesFromConstraints.has(mode)) {
      conflictingTransitModes.add(mode);
      preferredTransitModes.delete(mode);
    }
  }

  const positiveClauses: string[] = [];
  let stairsRestrictedFromText = false;
  let mobilityFocusedFromText = false;

  for (const clause of clauses) {
    const clauseWithoutNegatedMobility = stripNegatedMobilityPhrases(clause);

    const explicitMobilityNeed =
      /\b(?:(?:cannot|can't|can\s+not|unable\s+to|hard\s+to|struggl(?:e|es|ing)\s+to)\s+(?:use|climb|ascend|descend|take|walk\s+up|go\s+up|manage|navigate)\s+(?:[\w-]+\s+){0,2}stairs|difficulty\s+(?:with|climbing)\s+(?:[\w-]+\s+){0,2}stairs|(?:avoid(?:ing)?|skip(?:ping)?|no|without)\s+(?:[\w-]+\s+){0,3}(?:with\s+)?stairs|step[-\s]?free\s+only|require(?:s|d)?\s+(?:a\s+|an\s+)?(?:wheelchair|elevator|lift|step[-\s]?free|ramp)|need(?:s|ed)?\s+(?:a\s+|an\s+)?(?:wheelchair|elevator|lift|step[-\s]?free|mobility\s+(?:aid|assistance))|using\s+(?:a\s+)?wheelchair|wheelchair[-\s]?(?:user|bound|accessible|only|access\s+needed|required))\b/i.test(
        clauseWithoutNegatedMobility
      );
    const negatedMobilityOrStairCapable =
      /\b(?:(?:i\s+|we\s+|traveler\s+)?(?:can|able\s+to|okay\s+with|ok\s+with|fine\s+with|comfortable\s+with)\s+(?:use\s+|using\s+|climbing\s+|climb\s+|walking\s+up\s+)?stairs)\b/i.test(
        clause
      ) || clauseWithoutNegatedMobility !== clause;

    if (explicitMobilityNeed) {
      stairsRestrictedFromText = true;
    } else if (!negatedMobilityOrStairCapable) {
      if (/\b(?:wheelchair|step[-\s]?free)\b/i.test(clauseWithoutNegatedMobility)) {
        stairsRestrictedFromText = true;
      } else if (/\b(?:elevator|lift|accessible|accessibility|elderly|mobility)\b/i.test(clauseWithoutNegatedMobility)) {
        mobilityFocusedFromText = true;
      }
    } else if (/\b(?:wheelchair|step[-\s]?free|elevator|lift|accessible|accessibility|mobility)\b/i.test(clauseWithoutNegatedMobility)) {
      if (/\b(?:wheelchair|step[-\s]?free)\b/i.test(clauseWithoutNegatedMobility)) {
        stairsRestrictedFromText = true;
      } else {
        mobilityFocusedFromText = true;
      }
    }

    const effectiveClause = clauseWithoutNegatedMobility;
    const isNegatedClause =
      /\b(?:avoid|no|skip|exclude|omit|without|don't|do\s+not|never|not\s+including|instead\s+of|rather\s+than|as\s+opposed\s+to|cannot\s+use)\b/i.test(
        effectiveClause
      ) ||
      (/\bnot\b/i.test(effectiveClause) &&
        !/\bnot\s+(?:only|mandatory|customary|need(?:ed)?|requir(?:e|ed)|a\s+wheelchair|restricted|what\s+is)\b/i.test(
          effectiveClause
        ));

    const clauseModes = extractModesInClause(effectiveClause);
    if (isNegatedClause) {
      for (const mode of clauseModes) {
        if (preferredTransitModes.has(mode)) {
          conflictingTransitModes.add(mode);
        }
        avoidTransitModes.add(mode);
        preferredTransitModes.delete(mode);
      }
      if (/\btip(?:ping|s)?|gratuity\b/i.test(effectiveClause)) excludedSections.add('TIPPING');
      if (
        (/\b(?:etiquette|customs|culture|cultural)\b/i.test(effectiveClause) &&
          !/\b(?:optional|courtesy|customary)\s+(?:etiquette|customs|norms?|advice|rules?)\b/i.test(effectiveClause) &&
          !/\b(?:avoid(?:ing)?|without|no|skip|exclude|omit)\s+(?:the\s+)?(?:statutory|mandatory|legal)\s+(?:laws?|rules?|regulations?|obligations?)\b/i.test(
            effectiveClause
          )) ||
        (/\b(?:rules?|laws?|regulations?)\b/i.test(effectiveClause) &&
          !/\b(?:statutory|mandatory|legal|courtesy|optional|customary)\s+(?:rules?|laws?|regulations?|obligations?|norms?|advice)\b/i.test(
            effectiveClause
          ))
      ) {
        excludedSections.add('ETIQUETTE');
      }
      if (
        /\btransit|metro|bus(?:es)?|train|pass(?:es)?\b/i.test(effectiveClause) &&
        (clauseModes.length === 0 || /\b(?:exclude|no|skip|omit|without)\s+(?:all\s+)?transit\b/i.test(effectiveClause))
      ) {
        excludedSections.add('TRANSIT');
      }
      if (/\bphrases?|language\b/i.test(effectiveClause)) excludedSections.add('PHRASES');
    } else {
      positiveClauses.push(effectiveClause);
      if (/\b(?:prefer|use|take|focus\s+on|want|only|keep|include|show|give|provide|stick\s+to|allow|recommend)\b/i.test(effectiveClause)) {
        for (const mode of clauseModes) {
          if (avoidTransitModes.has(mode)) {
            conflictingTransitModes.add(mode);
          } else {
            preferredTransitModes.add(mode);
          }
        }
      }
    }
  }

  const translationHandoffPre = detectTranslationHandoffRequest(
    sanitized,
    request.metadata,
    matchedCatalogId
  );

  const positiveLower = positiveClauses.join(' ').toLowerCase();
  const requestedSections = new Set<'ETIQUETTE' | 'TIPPING' | 'TRANSIT' | 'PHRASES'>();
  if (/\b(?:etiquette|customs|culture|cultural|dress\s*code|law|laws|statutory|regulation|regulations|rule|rules|consulate|temple|fine|penalty|smoking|alcohol|helmet|photography)\b/i.test(positiveLower)) {
    requestedSections.add('ETIQUETTE');
  }
  if (/\b(?:tip|tipping|tips|gratuity|service\s*charge|pourboire|baksheesh)\b/i.test(positiveLower)) {
    requestedSections.add('TIPPING');
  }
  if (/\b(?:transit|metro|bus|buses|train|trains|rail|pass|passes|ticket|tickets|smart\s*card|navigo|cmrl|validation|validate|fare|fares|commute|airport\s+transfer)\b/i.test(positiveLower)) {
    requestedSections.add('TRANSIT');
  }
  const hasExplicitCuratedPhraseAsk =
    /\b(?:phrase|phrases|local\s+expressions?|greeting)\b/i.test(positiveLower) ||
    (/\b(?:how\s+to\s+say|how\s+do\s+(?:i|you)\s+say)\b/i.test(positiveLower) && !translationHandoffPre.handoffRequired);
  if (hasExplicitCuratedPhraseAsk) {
    requestedSections.add('PHRASES');
  }

  const statutoryOnlyRequested =
    /\bonly\s+(?:the\s+)?(?:statutory\s+)?(?:laws?|mandatory\s+(?:laws?|regulations?|rules?)|legal\s+(?:rules?|obligations?)|enforceable\s+(?:laws?|rules?))\b/i.test(
      lower
    ) ||
    /\b(?:statutory|mandatory|legal|enforceable)\s+(?:laws?|regulations?|rules?|obligations?)\s+only\b/i.test(lower) ||
    /\b(?:only|just|exclusively|strictly)\s+(?:show|give|include|list|return)?\s*(?:the\s+)?(?:statutory|mandatory|legal|enforceable)(?:\s+(?:laws?|rules?|regulations?|obligations?))?\b/i.test(
      lower
    ) ||
    /\bmandatory\s+only\b/i.test(lower) ||
    /\b(?:avoid(?:ing)?|skip|no|exclude|omit|without)\s+(?:the\s+)?(?:courtesy|optional|customary)\b/i.test(lower) ||
    /\b(?:mandatory|statutory|legal)(?:\s+(?:laws?|rules?|regulations?))?\s*(?:,\s*|\s+)(?:rather\s+than|instead\s+of|not)\s+(?:what\s+is\s+)?(?:the\s+)?(?:customary|courtesy|optional)\b/i.test(
      lower
    );

  const customaryOnlyRequested =
    /\bcustomary(?:\s+(?:norms?|advice|customs?))?\s*(?:,\s*|\s+)(?:rather\s+than|instead\s+of|not)\s+(?:what\s+is\s+)?(?:the\s+)?(?:mandatory|statutory|legal)\b/i.test(
      lower
    ) ||
    /\bnot\s+(?:the\s+)?(?:statutory|mandatory|legal)\s+(?:laws?|rules?|regulations?)\b/i.test(lower) ||
    (/\bcustomary\b/i.test(lower) && /\bnot\s+mandatory\b/i.test(lower)) ||
    /\b(?:only|just|exclusively|strictly)\s+(?:the\s+)?(?:etiquette\s+norms?|customary(?:\s+(?:norms?|advice))?|cultural\s+customs?|courtesy(?:\s+(?:advice|tips?|norms?))?|soft\s+etiquette)\b/i.test(
      lower
    ) ||
    /\b(?:etiquette\s+norms?|customary(?:\s+(?:norms?|advice))?|cultural\s+customs?|courtesy(?:\s+(?:advice|tips?|norms?))?|soft\s+etiquette)\s+only\b/i.test(
      lower
    ) ||
    /\b(?:avoid(?:ing)?|skip|no|exclude|omit|without)\s+(?:the\s+)?(?:statutory|mandatory|legal)\s+(?:laws?|rules?|regulations?|obligations?)\b/i.test(
      lower
    );

  const officialSourcesOnlyRequested =
    /\bonly\s+(?:include\s+|show\s+|use\s+|give\s+|return\s+|from\s+)?(?:(?:verified|confirmed|authoritative|trusted)\s+)*(?:(?:information|facts?|advice|etiquette|laws?|rules?|data)\s+)?(?:(?:verified|backed)\s+(?:exclusively\s+|only\s+)?by\s+)?official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/i.test(
      lower
    ) ||
    /\b(?:verified|backed)\s+(?:exclusively\s+|only\s+)?by\s+official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/i.test(lower) ||
    /\b(?:strictly|exclusively)\s+(?:from\s+)?official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/i.test(lower) ||
    /\bofficial\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\s+(?:only|exclusively)\b/i.test(lower);

  const safetyQueryRequested =
    /\b(?:safety\s*(?:score|rating|index|level|advisory|assessment)|scam(?:\s+alert|\s+risk|\s+rating|s)?|crime(?:\s+(?:rate|level|index|risk|stats?))?|unsafe|dangerous|travel\s+advisory|neighborhood\s+safety|security\s+(?:risk|rating|situation|advisory|threat)|safe\s+(?:from|to\s+visit|to\s+walk|for\s+(?:tourists?|travelers?|visitors?|solo|women)))\b/i.test(
      lower
    ) ||
    /\b(?:how\s+safe\s+(?:is|are)|(?:is|are)\s+(?:this|the|that|it|neighborhood|area|city|town|country|destination|place|streets?|[\p{L}'’-]{2,24})\s+(?:\w+\s+){0,2}safe)\b/iu.test(
      lower
    );

  // Exclude non-section "only" qualifiers before checking section-exclusive "only" constraints
  const sectionScopeText = positiveLower
    .replace(/\b(?:verified|backed)\s+(?:exclusively\s+|only\s+)?by\s+official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/gi, ' ')
    .replace(/\bofficial\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\s+(?:only|exclusively)\b/gi, ' ')
    .replace(/\b(?:strictly|exclusively)\s+(?:from\s+)?official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/gi, ' ')
    .replace(
      /\bonly\s+(?:include\s+|show\s+|use\s+|give\s+|return\s+|from\s+)?(?:(?:verified|confirmed|authoritative|trusted)\s+)*(?:(?:information|facts?|advice|etiquette|laws?|rules?|data)\s+)?(?:(?:verified|backed)\s+(?:exclusively\s+|only\s+)?by\s+)?official\s+(?:(?:verified|confirmed|authoritative|trusted|government)\s+)*sources?\b/gi,
      ' '
    )
    .replace(/\bstep[-\s]?free\s+only\b/gi, ' ')
    .replace(
      /\b(?:only|just|exclusively|strictly)\s+(?:the\s+)?(?:statutory|mandatory|legal|enforceable|customary|courtesy|soft)\s+(?:laws?|rules?|regulations?|obligations?|norms?|advice|tips?|etiquette)\b/gi,
      ' '
    )
    .replace(
      /\b(?:statutory|mandatory|legal|enforceable|customary|courtesy|soft)\s+(?:laws?|rules?|regulations?|obligations?|norms?|advice|tips?|etiquette)\s+only\b/gi,
      ' '
    )
    .trim();

  const hasSectionOnlyModifier =
    /\b(?:only|just|exclusively)\s+(?:show|give|include|want|need|return|provide|list)?\s*(?:[a-z-]+\s+){0,4}(?:etiquette|customs|rules|tipping|tips|gratuity|transit|metro|bus(?:es)?|train|passes?|phrases?|greetings?)\b/i.test(
      sectionScopeText
    ) ||
    /\b(?:etiquette|customs|rules|tipping(?:\s+norms?)?|tips|gratuity|transit(?:\s+passes?)?|passes?|phrases?|greetings?)\s+(?:[a-z-]+\s+){0,3}only\b/i.test(
      sectionScopeText
    ) ||
    (/\bonly\b/i.test(sectionScopeText) && /\bonly\b[.!?]*$/i.test(sectionScopeText));

  if (hasSectionOnlyModifier && requestedSections.size > 0) {
    const allSections: Array<'ETIQUETTE' | 'TIPPING' | 'TRANSIT' | 'PHRASES'> = [
      'ETIQUETTE',
      'TIPPING',
      'TRANSIT',
      'PHRASES'
    ];
    for (const sec of allSections) {
      if (!requestedSections.has(sec)) {
        excludedSections.add(sec);
      }
    }
  }

  const stairsRestricted = stairsRestrictedFromText;
  const mobilityFocused =
    stairsRestricted ||
    mobilityFocusedFromText ||
    (request.relevantTripContext?.constraints?.mobilityNeeds?.length ?? 0) > 0 ||
    (request.relevantTripContext?.party?.elderly ?? 0) > 0;

  let primaryIntent: ParsedLocalGuideIntent['primaryIntent'] = 'COMPREHENSIVE_GUIDE';
  if (translationHandoffPre.handoffRequired && requestedSections.size === 0) {
    primaryIntent = 'TRANSLATION_HANDOFF';
  } else if (requestedSections.size === 1) {
    const single = Array.from(requestedSections)[0];
    if (single === 'ETIQUETTE') primaryIntent = 'ETIQUETTE_AND_RULES';
    else if (single === 'TIPPING') primaryIntent = 'TIPPING_NORMS';
    else if (single === 'TRANSIT') primaryIntent = 'TRANSIT_GUIDANCE';
    else if (single === 'PHRASES') primaryIntent = 'CULTURAL_PHRASES';
  }

  const preferredOutputLanguage =
    typeof request.metadata?.preferredLanguage === 'string' && request.metadata.preferredLanguage.trim().length > 0
      ? request.metadata.preferredLanguage.trim()
      : undefined;

  return {
    primaryIntent,
    requestedSections,
    excludedSections,
    statutoryOnlyRequested,
    customaryOnlyRequested,
    officialSourcesOnlyRequested,
    safetyQueryRequested,
    avoidTransitModes: Array.from(avoidTransitModes),
    preferredTransitModes: Array.from(preferredTransitModes),
    conflictingTransitModes: Array.from(conflictingTransitModes),
    mobilityFocused,
    stairsRestricted,
    dietaryFocused:
      /\b(?:vegetarian|vegan|jain|halal|kosher|allergy|gluten|shellfish|dietary)\b/i.test(lower) ||
      (request.relevantTripContext?.constraints?.dietaryRestrictions?.length ?? 0) > 0,
    requestedDestinationText,
    ambiguousDestinationNames,
    preferredOutputLanguage,
    requestedPhraseLanguage: translationHandoffPre.targetLanguage,
    injectionDetected,
    sanitizedUserMessage: sanitized,
    translationHandoff: translationHandoffPre
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CATALOG_COMPATIBLE_REGIONS_BY_COUNTRY: Record<string, string[]> = {
  in: ['india', 'in', 'ind', 'tamil nadu', 'tn', 'goa', 'uttar pradesh', 'up'],
  fr: ['france', 'fr', 'fra', 'ile de france', 'ile-de-france'],
  jp: ['japan', 'jp', 'jpn', 'kanto', 'kansai'],
  gb: ['united kingdom', 'uk', 'gb', 'gbr', 'england', 'scotland', 'wales', 'greater london'],
  uk: ['united kingdom', 'uk', 'gb', 'gbr', 'england', 'scotland', 'wales', 'greater london'],
  us: ['united states', 'united states of america', 'us', 'usa'],
  ca: ['canada', 'ca', 'can'],
  de: ['germany', 'de', 'deu'],
  it: ['italy', 'it', 'ita'],
  es: ['spain', 'es', 'esp'],
  ch: ['switzerland', 'ch', 'che'],
  br: ['brazil', 'br', 'bra'],
  th: ['thailand', 'th', 'tha'],
  sg: ['singapore', 'sg', 'sgp'],
  ae: ['united arab emirates', 'uae', 'ae', 'are']
};

function findQualifiedMismatchForCatalogDest(rawText: string, dest: IDestination): string | null {
  const escaped = escapeRegExp(dest.name);
  const commaRegex = new RegExp(
    `(?:^|[^\\p{L}\\p{N}])(${escaped})\\s*,\\s*([\\p{Lu}][\\p{L}'’-]{1,25}(?:\\s+[\\p{Lu}][\\p{L}'’-]{1,25}){0,2}|[A-Z]{2})(?=$|[,.;?!:\\s])`,
    'gu'
  );
  const parenRegex = new RegExp(
    `(?:^|[^\\p{L}\\p{N}])(${escaped})\\s*\\(\\s*([\\p{L}\\s'’-]{2,35}?)\\s*\\)`,
    'giu'
  );
  const lowerPrepCommaRegex = new RegExp(
    `\\b(?:in|for|to|at|visiting|from)\\s+(${escaped})\\s*,\\s*([\\p{L}'’-]{2,25}(?:\\s+[\\p{L}'’-]{2,25}){0,1})(?=$|[,.;?!:\\s])`,
    'giu'
  );

  const discourseBlockers = new Set([
    'please', 'kindly', 'what', 'which', 'where', 'when', 'how', 'who', 'why',
    'give', 'tell', 'show', 'find', 'get', 'check', 'explain', 'describe', 'list', 'share',
    'is', 'are', 'was', 'were', 'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will',
    'avoid', 'skip', 'exclude', 'omit', 'without', 'with', 'only', 'just', 'not', 'never', 'no',
    'and', 'or', 'but', 'if', 'then', 'next', 'now', 'here', 'there', 'also', 'tomorrow', 'today',
    'etiquette', 'customs', 'tipping', 'transit', 'rules', 'laws', 'guides', 'guide',
    'restaurants', 'hotels', 'taxis', 'cabs', 'buses', 'metros', 'trains', 'phrases', 'local'
  ]);

  const checkCandidate = (cityMatch: string, qualRaw: string): string | null => {
    const qual = qualRaw.trim();
    const qualFolded = normalizeDestinationLookupText(qual);
    const firstTok = qualFolded.split(/\s+/)[0] ?? '';
    if (!qualFolded || discourseBlockers.has(firstTok) || NON_PLACE_WORDS_FOLDED.has(firstTok)) {
      return null;
    }
    if (!isCompatibleDestinationName(`${dest.name}, ${qual}`, dest.name, dest.countryCode)) {
      return `${cityMatch.trim()}, ${qual}`;
    }
    return null;
  };

  for (const re of [commaRegex, parenRegex, lowerPrepCommaRegex]) {
    for (const m of rawText.matchAll(re)) {
      if (m[1] && m[2]) {
        const hit = checkCandidate(m[1], m[2]);
        if (hit) return hit;
      }
    }
  }
  return null;
}

function isCompatibleDestinationName(
  rawName: string,
  catalogName: string,
  catalogCountryCode?: string
): boolean {
  const foldedRaw = normalizeDestinationLookupText(rawName);
  const foldedCatalog = normalizeDestinationLookupText(catalogName);
  if (!foldedRaw) return true;
  if (hasPromptInjection(rawName)) return false;
  if (foldedRaw === foldedCatalog || foldedRaw === `${foldedCatalog} city`) {
    return true;
  }

  let qualifier: string | undefined;
  if (foldedRaw.startsWith(`${foldedCatalog},`)) {
    qualifier = foldedRaw.slice(foldedCatalog.length + 1).trim();
  } else {
    const parenMatch = new RegExp(`^${escapeRegExp(foldedCatalog)}\\s*\\(([^)]+)\\)$`, 'u').exec(foldedRaw);
    if (parenMatch?.[1]) {
      qualifier = parenMatch[1].trim();
    }
  }
  if (!qualifier) return false;
  if (qualifier === 'city' || qualifier === foldedCatalog) return true;

  if (!catalogCountryCode) {
    const countryNames = new Set(Object.values(COUNTRY_NAME_BY_CODE_LOOKUP));
    return countryNames.has(qualifier);
  }
  const cc = catalogCountryCode.toLowerCase();
  const allowed = CATALOG_COMPATIBLE_REGIONS_BY_COUNTRY[cc] ?? [
    cc,
    ...(COUNTRY_NAME_BY_CODE_LOOKUP[cc] ? [COUNTRY_NAME_BY_CODE_LOOKUP[cc]!] : [])
  ];
  return allowed.includes(qualifier);
}

/**
 * Resolves the target destination safely from user message, trip context, and persisted trip,
 * refusing cross-destination fallbacks, malformed/encoded IDs, ID/name mismatches, uncatalogued IDs, and ambiguity.
 */
export function resolveDestinationTarget(params: {
  request: AgentRequest;
  parsedIntent: ParsedLocalGuideIntent;
  trip: ITrip | null;
  knownDestinations: IDestination[];
}): {
  resolved: boolean;
  destination: IDestination | null;
  destinationId: string;
  destinationName: string;
  countryCode: string;
  mismatchWarning?: AgentWarning;
} {
  const { request, parsedIntent, trip, knownDestinations } = params;
  const ctxDest = request.relevantTripContext?.destination;
  const tripDest = trip?.destination;

  // 0. Explicit multiple destinations in a single prompt -> clarify instead of guessing one silently
  if (parsedIntent.ambiguousDestinationNames.length > 1) {
    const safeNames = parsedIntent.ambiguousDestinationNames.map((n) => sanitizeUntrustedDisplayParam(n, 60));
    return {
      resolved: false,
      destination: null,
      destinationId: 'unresolved_multiple_destinations',
      destinationName: safeNames.join(' / '),
      countryCode: '',
      mismatchWarning: {
        code: 'MULTIPLE_DESTINATIONS_AMBIGUOUS',
        message: `Multiple destinations [${safeNames.join(', ')}] were requested simultaneously. Specify a single target destination for local guide retrieval.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  // 1. Explicit named destination (or malformed destination token) in userMessage takes priority
  if (parsedIntent.requestedDestinationText) {
    const requestedTrimmed = parsedIntent.requestedDestinationText.trim();
    const requestedFolded = normalizeDestinationLookupText(requestedTrimmed);
    const isMalformed =
      /(\.\.|%|\/|\\)/.test(requestedTrimmed) ||
      hasPromptInjection(requestedTrimmed) ||
      (/^dst_/i.test(requestedTrimmed) && !isValidDestinationIdFormat(requestedTrimmed));

    const matched = isMalformed
      ? undefined
      : knownDestinations.find(
          (d) =>
            normalizeDestinationLookupText(d.name) === requestedFolded ||
            d.destinationId.toLowerCase() === requestedFolded
        );
    if (matched) {
      return {
        resolved: true,
        destination: matched,
        destinationId: matched.destinationId,
        destinationName: matched.name,
        countryCode: matched.countryCode
      };
    }

    const safeDisplay = sanitizeUntrustedDisplayParam(parsedIntent.requestedDestinationText, 60);
    const slug = isMalformed
      ? 'invalid_destination'
      : requestedFolded.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'unknown';
    return {
      resolved: false,
      destination: null,
      destinationId: `unresolved_${slug}`,
      destinationName: safeDisplay,
      countryCode: '',
      mismatchWarning: {
        code: 'DESTINATION_UNRESOLVED',
        message: `Destination '${safeDisplay}' is not present in verified destination catalog; refusing cross-destination fallback or fabrication.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  // 2. Fall back to explicit relevantTripContext destination ID (must be well-formed, catalogued, and name-consistent)
  if (ctxDest?.destinationId) {
    const safeCtxId = sanitizeUntrustedDisplayParam(ctxDest.destinationId, 60);
    if (!isValidDestinationIdFormat(ctxDest.destinationId)) {
      return {
        resolved: false,
        destination: null,
        destinationId: 'unresolved_invalid_destination',
        destinationName: 'Invalid Destination Identifier',
        countryCode: '',
        mismatchWarning: {
          code: 'DESTINATION_UNRESOLVED',
          message: `Provided destinationId '${safeCtxId}' is malformed or unsafe; refused resolution.`,
          affectedField: 'destinationId',
          severity: 'CRITICAL'
        }
      };
    }
    const matched = knownDestinations.find(
      (d) => d.destinationId.toLowerCase() === ctxDest.destinationId!.trim().toLowerCase()
    );
    if (matched) {
      if (ctxDest.name && ctxDest.name.trim().length > 0 && !isCompatibleDestinationName(ctxDest.name, matched.name, matched.countryCode)) {
        const safeCtxName = sanitizeUntrustedDisplayParam(ctxDest.name, 60);
        return {
          resolved: false,
          destination: null,
          destinationId: 'unresolved_destination_mismatch',
          destinationName: `${matched.name} / ${safeCtxName}`,
          countryCode: '',
          mismatchWarning: {
            code: 'DESTINATION_UNRESOLVED',
            message: `Context destinationId '${matched.destinationId}' (${matched.name}) conflicts with provided destination name '${safeCtxName}'; refused ambiguous resolution.`,
            affectedField: 'destinationId',
            severity: 'CRITICAL'
          }
        };
      }
      return {
        resolved: true,
        destination: matched,
        destinationId: matched.destinationId,
        destinationName: matched.name,
        countryCode: matched.countryCode
      };
    }
    const slug = ctxDest.destinationId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'unknown';
    const safeNameFallback = sanitizeUntrustedDisplayParam(ctxDest.name ?? ctxDest.destinationId, 60);
    return {
      resolved: false,
      destination: null,
      destinationId: `unresolved_${slug}`,
      destinationName: safeNameFallback,
      countryCode: '',
      mismatchWarning: {
        code: 'DESTINATION_UNRESOLVED',
        message: `Destination '${safeCtxId}' is not registered in the verified destination catalog; refusing unverified fallback.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  if (ctxDest?.name) {
    const safeCtxName = sanitizeUntrustedDisplayParam(ctxDest.name, 60);
    const matched = !hasPromptInjection(ctxDest.name)
      ? knownDestinations.find(
          (d) => normalizeDestinationLookupText(d.name) === normalizeDestinationLookupText(ctxDest.name!)
        )
      : undefined;
    if (matched) {
      return {
        resolved: true,
        destination: matched,
        destinationId: matched.destinationId,
        destinationName: matched.name,
        countryCode: matched.countryCode
      };
    }
    const slug = normalizeDestinationLookupText(ctxDest.name).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'unknown';
    return {
      resolved: false,
      destination: null,
      destinationId: `unresolved_${slug}`,
      destinationName: safeCtxName,
      countryCode: '',
      mismatchWarning: {
        code: 'DESTINATION_UNRESOLVED',
        message: `Destination '${safeCtxName}' is not present in verified destination catalog.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  // 3. Fall back to loaded trip destination (never traveler homeLocation; must be valid, catalogued, and name-consistent)
  if (tripDest?.destinationId) {
    const safeTripId = sanitizeUntrustedDisplayParam(tripDest.destinationId, 60);
    if (!isValidDestinationIdFormat(tripDest.destinationId)) {
      return {
        resolved: false,
        destination: null,
        destinationId: 'unresolved_invalid_destination',
        destinationName: 'Invalid Destination Identifier',
        countryCode: '',
        mismatchWarning: {
          code: 'DESTINATION_UNRESOLVED',
          message: `Trip destinationId '${safeTripId}' is malformed or unsafe; refused resolution.`,
          affectedField: 'destinationId',
          severity: 'CRITICAL'
        }
      };
    }
    const matched = knownDestinations.find(
      (d) => d.destinationId.toLowerCase() === tripDest.destinationId!.trim().toLowerCase()
    );
    if (matched) {
      if (tripDest.name && tripDest.name.trim().length > 0 && !isCompatibleDestinationName(tripDest.name, matched.name, matched.countryCode)) {
        const safeTripName = sanitizeUntrustedDisplayParam(tripDest.name, 60);
        return {
          resolved: false,
          destination: null,
          destinationId: 'unresolved_destination_mismatch',
          destinationName: `${matched.name} / ${safeTripName}`,
          countryCode: '',
          mismatchWarning: {
            code: 'DESTINATION_UNRESOLVED',
            message: `Trip destinationId '${matched.destinationId}' (${matched.name}) conflicts with trip destination name '${safeTripName}'; refused ambiguous resolution.`,
            affectedField: 'destinationId',
            severity: 'CRITICAL'
          }
        };
      }
      return {
        resolved: true,
        destination: matched,
        destinationId: matched.destinationId,
        destinationName: matched.name,
        countryCode: matched.countryCode
      };
    }
    const slug = tripDest.destinationId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'unknown';
    const safeNameFallback = sanitizeUntrustedDisplayParam(tripDest.name ?? tripDest.destinationId, 60);
    return {
      resolved: false,
      destination: null,
      destinationId: `unresolved_${slug}`,
      destinationName: safeNameFallback,
      countryCode: '',
      mismatchWarning: {
        code: 'DESTINATION_UNRESOLVED',
        message: `Trip destination '${safeTripId}' is not present in verified destination catalog.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  if (tripDest?.name) {
    const safeTripName = sanitizeUntrustedDisplayParam(tripDest.name, 60);
    const matched = !hasPromptInjection(tripDest.name)
      ? knownDestinations.find(
          (d) => normalizeDestinationLookupText(d.name) === normalizeDestinationLookupText(tripDest.name!)
        )
      : undefined;
    if (matched) {
      return {
        resolved: true,
        destination: matched,
        destinationId: matched.destinationId,
        destinationName: matched.name,
        countryCode: matched.countryCode
      };
    }
    const slug = normalizeDestinationLookupText(tripDest.name).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'unknown';
    return {
      resolved: false,
      destination: null,
      destinationId: `unresolved_${slug}`,
      destinationName: safeTripName,
      countryCode: '',
      mismatchWarning: {
        code: 'DESTINATION_UNRESOLVED',
        message: `Trip destination '${safeTripName}' is not present in verified destination catalog.`,
        affectedField: 'destinationId',
        severity: 'CRITICAL'
      }
    };
  }

  return {
    resolved: false,
    destination: null,
    destinationId: 'unresolved',
    destinationName: 'Unresolved Destination',
    countryCode: ''
  };
}

/**
 * Resolves effective traveler constraints & preferred language with strict governance:
 * explicit request/RSL USER_SPECIFIC settings override COLLECTIVE_ANONYMIZED / LEARNED_INFERENCE.
 */
export function resolveConstraintsAndPreferences(params: {
  request: AgentRequest;
  trip: ITrip | null;
  traveler: ITraveler | null;
  preferences: IPreference[];
  learnedPatterns: ILearningRecord[];
  parsedIntent: ParsedLocalGuideIntent;
}): {
  avoidTransitModes: string[];
  preferredTransitModes: string[];
  mobilityNeeds: string[];
  dietaryRestrictions: string[];
  preferredLanguage: string;
  activeRslVersion?: string;
  warnings: AgentWarning[];
} {
  const { request, trip, traveler, preferences, learnedPatterns, parsedIntent } = params;
  const warnings: AgentWarning[] = [];

  const activeRecords = learnedPatterns.filter((r) => r.status === 'ACTIVE');
  const userSpecificActive = activeRecords.filter((r) => r.scope === 'USER_SPECIFIC' && r.userId === request.userId);
  const collectiveActive = activeRecords.filter((r) => r.scope === 'COLLECTIVE_ANONYMIZED');

  const avoidSet = new Set<string>([
    ...(trip?.constraints?.avoidTransitModes ?? []).map(normalizeTransitMode),
    ...(request.relevantTripContext?.constraints?.avoidTransitModes ?? []).map(normalizeTransitMode),
    ...parsedIntent.avoidTransitModes.map(normalizeTransitMode)
  ]);

  const preferredSet = new Set<string>([
    ...(trip?.constraints?.preferredTransitModes ?? []).map(normalizeTransitMode),
    ...(request.relevantTripContext?.constraints?.preferredTransitModes ?? []).map(normalizeTransitMode),
    ...parsedIntent.preferredTransitModes.map(normalizeTransitMode)
  ]);

  const mobilitySet = new Set<string>([
    ...(traveler?.profile?.mobilityNeeds ?? []),
    ...(trip?.constraints?.mobilityNeeds ?? []),
    ...(request.relevantTripContext?.constraints?.mobilityNeeds ?? [])
  ]);
  if (parsedIntent.stairsRestricted) {
    mobilitySet.add('STAIRS_AVOIDED');
  }

  const dietarySet = new Set<string>([
    ...(traveler?.profile?.dietaryRestrictions ?? []),
    ...(trip?.constraints?.dietaryRestrictions ?? []),
    ...(request.relevantTripContext?.constraints?.dietaryRestrictions ?? [])
  ]);

  const explicitPrefs = preferences.filter((p) => p.source === 'EXPLICIT_USER_SETTING' || p.source === 'ONBOARDING_CHOICE');
  const inferredPrefs = preferences.filter((p) => p.source === 'LEARNED_INFERENCE' && !p.overriddenByExplicit);

  let preferredLanguage =
    parsedIntent.preferredOutputLanguage ??
    traveler?.profile?.preferredLanguage ??
    'English';

  const explicitLangPref = explicitPrefs.find((p) => p.category === 'COMMUNICATION' && p.key.toLowerCase().includes('language'));
  if (!parsedIntent.preferredOutputLanguage && explicitLangPref && typeof explicitLangPref.value === 'string') {
    preferredLanguage = explicitLangPref.value;
  }

  for (const pref of explicitPrefs) {
    if (pref.category === 'TRANSIT' && Array.isArray(pref.value)) {
      const normalized = pref.value.map((v) => normalizeTransitMode(String(v)));
      if (pref.key.toLowerCase().includes('avoid')) {
        normalized.forEach((m) => avoidSet.add(m));
      } else if (pref.key.toLowerCase().includes('prefer')) {
        normalized.forEach((m) => preferredSet.add(m));
      }
    }
    if (pref.category === 'MOBILITY' && typeof pref.value === 'string') {
      mobilitySet.add(pref.value);
    }
    if (pref.category === 'DIETARY' && typeof pref.value === 'string') {
      dietarySet.add(pref.value);
    }
  }

  for (const rec of userSpecificActive) {
    const valObj = rec.patternValue && typeof rec.patternValue === 'object' ? (rec.patternValue as Record<string, unknown>) : null;
    const rawVal = valObj?.value ?? rec.patternValue;
    if (rec.patternKey.toUpperCase().includes('AVOID_TRANSIT') && Array.isArray(rawVal)) {
      rawVal.forEach((m) => avoidSet.add(normalizeTransitMode(String(m))));
    }
    if (rec.patternKey.toUpperCase().includes('PREFER_TRANSIT') && Array.isArray(rawVal)) {
      rawVal.forEach((m) => preferredSet.add(normalizeTransitMode(String(m))));
    }
    if (rec.patternKey.toUpperCase().includes('LANGUAGE') && typeof rawVal === 'string' && !parsedIntent.preferredOutputLanguage) {
      preferredLanguage = rawVal;
    }
    if (rec.patternKey.toUpperCase().includes('MOBILITY') && typeof rawVal === 'string') {
      mobilitySet.add(rawVal);
    }
  }

  for (const rec of collectiveActive) {
    const valObj = rec.patternValue && typeof rec.patternValue === 'object' ? (rec.patternValue as Record<string, unknown>) : null;
    const rawVal = valObj?.value ?? rec.patternValue;
    if (rec.patternKey.toUpperCase().includes('PREFER_TRANSIT') && Array.isArray(rawVal)) {
      for (const mode of rawVal.map((m) => normalizeTransitMode(String(m)))) {
        if (avoidSet.has(mode)) {
          warnings.push({
            code: 'PREFERENCE_CONFLICT_EXPLICIT_WINS',
            message: `Collective preference suggesting '${mode}' was overridden by explicit traveler avoidance constraint.`,
            severity: 'INFO'
          });
        } else {
          preferredSet.add(mode);
        }
      }
    }
  }

  for (const conflicted of parsedIntent.conflictingTransitModes) {
    preferredSet.delete(conflicted);
    warnings.push({
      code: 'PREFERENCE_CONFLICT_EXPLICIT_WINS',
      message: `Conflicting preference and avoidance for transit mode '${conflicted}'; avoidance constraint enforced conservatively.`,
      severity: 'INFO'
    });
  }

  for (const avoided of avoidSet) {
    if (preferredSet.has(avoided)) {
      preferredSet.delete(avoided);
      if (!parsedIntent.conflictingTransitModes.includes(avoided)) {
        warnings.push({
          code: 'PREFERENCE_CONFLICT_EXPLICIT_WINS',
          message: `Transit mode '${avoided}' removed from preferred list because explicit avoidance constraint takes precedence.`,
          severity: 'INFO'
        });
      }
    }
  }

  for (const pref of inferredPrefs) {
    if (pref.category === 'TRANSIT' && Array.isArray(pref.value)) {
      for (const mode of pref.value.map((m) => normalizeTransitMode(String(m)))) {
        if (avoidSet.has(mode)) {
          warnings.push({
            code: 'PREFERENCE_CONFLICT_EXPLICIT_WINS',
            message: `Learned inference preferring '${mode}' ignored due to explicit traveler avoidance constraint.`,
            severity: 'INFO'
          });
        }
      }
    }
  }

  const maxUserRslVersion = userSpecificActive.reduce((max, r) => Math.max(max, r.version), 0);
  const activeRslVersion = maxUserRslVersion > 0 ? `v${maxUserRslVersion}` : activeRecords.length > 0 ? `v${activeRecords[0]!.version}` : undefined;

  return {
    avoidTransitModes: Array.from(avoidSet),
    preferredTransitModes: Array.from(preferredSet),
    mobilityNeeds: Array.from(mobilitySet),
    dietaryRestrictions: Array.from(dietarySet),
    preferredLanguage,
    activeRslVersion,
    warnings
  };
}

interface QuarantinedExtractResult {
  etiquetteAndRules: EtiquetteItem[];
  passOptions: TransitPassOption[];
  scenarioPhrases: LocalGuideAgentResult['scenarioPhrases'];
  partialTippingNorms: Partial<LocalGuideAgentResult['tippingNorms']>;
  generalAdvice?: string;
  quarantinedCount: number;
  quarantinedReasons: string[];
  crossDestinationRejected: boolean;
  hasFutureTimestamp: boolean;
  invalidTimestampCount: number;
  hasInvalidTopLevelTimestamp: boolean;
  timestampsIso: string[];
  topLevelTimestampsIso: string[];
}

function quarantineRawGuidePayload(params: {
  rawPayload: unknown;
  expectedDestinationId: string;
  expectedCountryCode: string;
  nowDate: Date;
}): QuarantinedExtractResult {
  const { rawPayload, expectedDestinationId, expectedCountryCode, nowDate } = params;
  const result: QuarantinedExtractResult = {
    etiquetteAndRules: [],
    passOptions: [],
    scenarioPhrases: [],
    partialTippingNorms: {},
    quarantinedCount: 0,
    quarantinedReasons: [],
    crossDestinationRejected: false,
    hasFutureTimestamp: false,
    invalidTimestampCount: 0,
    hasInvalidTopLevelTimestamp: false,
    timestampsIso: [],
    topLevelTimestampsIso: []
  };

  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    result.quarantinedCount += 1;
    result.quarantinedReasons.push(`Upstream guide payload for '${expectedDestinationId}' is not a valid object.`);
    return result;
  }

  const obj = rawPayload as Record<string, unknown>;

  // Strict cross-destination and cross-country congruence check
  if (typeof obj.destinationId === 'string' && obj.destinationId.trim() !== '' && obj.destinationId.trim() !== expectedDestinationId) {
    result.crossDestinationRejected = true;
    result.quarantinedCount += 1;
    result.quarantinedReasons.push(
      `Cross-destination record rejected: received '${sanitizeUntrustedDisplayParam(obj.destinationId, 60)}' while requesting '${expectedDestinationId}'.`
    );
    return result;
  }

  if (
    expectedCountryCode &&
    typeof obj.countryCode === 'string' &&
    obj.countryCode.trim() !== '' &&
    obj.countryCode.trim().toUpperCase() !== expectedCountryCode.toUpperCase()
  ) {
    result.crossDestinationRejected = true;
    result.quarantinedCount += 1;
    result.quarantinedReasons.push(
      `Cross-country record rejected: received '${sanitizeUntrustedDisplayParam(obj.countryCode, 20)}' while requesting '${expectedCountryCode}'.`
    );
    return result;
  }

  for (const tsField of ['updatedAt', 'createdAt'] as const) {
    if (obj[tsField] !== undefined) {
      const norm = normalizeIsoTimestampToUtc(obj[tsField]);
      if (norm.valid && norm.utcIso && norm.ms !== undefined) {
        result.timestampsIso.push(norm.utcIso);
        result.topLevelTimestampsIso.push(norm.utcIso);
        if (norm.ms > nowDate.getTime() + FUTURE_CLOCK_SKEW_MS) {
          result.hasFutureTimestamp = true;
        }
      } else {
        result.invalidTimestampCount += 1;
        result.hasInvalidTopLevelTimestamp = true;
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Invalid top-level ${tsField} timestamp '${sanitizeUntrustedDisplayParam(obj[tsField], 40)}' detected.`
        );
      }
    }
  }

  // 1. Etiquette Items
  if (Array.isArray(obj.etiquetteAndRules)) {
    for (const rawItem of obj.etiquetteAndRules) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push('Non-object etiquette item quarantined.');
        continue;
      }

      const rawRec = { ...(rawItem as Record<string, unknown>) };
      const normVerified = normalizeIsoTimestampToUtc(rawRec.lastVerifiedAt);
      if (!normVerified.valid || !normVerified.utcIso || normVerified.ms === undefined) {
        result.quarantinedCount += 1;
        result.invalidTimestampCount += 1;
        result.quarantinedReasons.push(
          `Invalid lastVerifiedAt timestamp in etiquette item '${sanitizeUntrustedDisplayParam(rawRec.topic, 50)}'.`
        );
        continue;
      }
      if (normVerified.ms > nowDate.getTime() + FUTURE_CLOCK_SKEW_MS) {
        result.hasFutureTimestamp = true;
      }
      rawRec.lastVerifiedAt = normVerified.utcIso;

      const parsed = EtiquetteItemSchema.safeParse(rawRec);
      if (!parsed.success) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push('Invalid etiquette/rule schema item quarantined.');
        continue;
      }

      const item = parsed.data;
      if (
        !isSafeProviderString(item.topic, 2, MAX_GUIDE_LABEL_LENGTH) ||
        !isSafeProviderString(item.guidanceText, 5, MAX_GUIDE_TEXT_LENGTH) ||
        !isSafeProviderString(item.sourceCitation, 2, MAX_GUIDE_LABEL_LENGTH) ||
        PLACEHOLDER_CITATIONS.has(item.sourceCitation.trim().toLowerCase()) ||
        (item.officialPenaltyIfApplicable !== undefined &&
          !isSafeProviderString(item.officialPenaltyIfApplicable, 1, MAX_GUIDE_LABEL_LENGTH)) ||
        hasJoinedFieldInjection([
          item.topic,
          item.guidanceText,
          item.officialPenaltyIfApplicable,
          item.sourceCitation
        ])
      ) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Unsafe, injected, or un-cited etiquette item '${sanitizeUntrustedDisplayParam(item.topic, 60)}' quarantined.`
        );
        continue;
      }

      result.timestampsIso.push(item.lastVerifiedAt);
      result.etiquetteAndRules.push(item);
    }
  } else if (obj.etiquetteAndRules !== undefined) {
    result.quarantinedCount += 1;
    result.quarantinedReasons.push('etiquetteAndRules field was not an array.');
  }

  // 2. Transit Guidance & Pass Options
  const rawTransit =
    obj.transitGuidance && typeof obj.transitGuidance === 'object' && !Array.isArray(obj.transitGuidance)
      ? (obj.transitGuidance as Record<string, unknown>)
      : null;
  if (rawTransit) {
    if (rawTransit.generalAdvice !== undefined) {
      if (isSafeProviderString(rawTransit.generalAdvice, 2, MAX_GUIDE_TEXT_LENGTH)) {
        result.generalAdvice = rawTransit.generalAdvice.trim();
      } else {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push('Invalid, oversized, or injected transit generalAdvice quarantined.');
      }
    }

    if (Array.isArray(rawTransit.passOptions)) {
      for (const rawPass of rawTransit.passOptions) {
        const parsed = TransitPassOptionSchema.safeParse(rawPass);
        if (!parsed.success) {
          result.quarantinedCount += 1;
          result.quarantinedReasons.push('Invalid transit pass option schema quarantined.');
          continue;
        }
        const pass = parsed.data;
        const modesOk =
          pass.transportModesCovered.length > 0 &&
          pass.transportModesCovered.every((m) => isSafeProviderString(m, 2, 40));

        if (
          !isValidCurrencyCode(pass.currency) ||
          !Number.isFinite(pass.fareAmount) ||
          pass.fareAmount < 0 ||
          !modesOk ||
          !isSafeProviderString(pass.passName, 2, MAX_GUIDE_LABEL_LENGTH) ||
          !isSafeProviderString(pass.validityDuration, 1, MAX_GUIDE_LABEL_LENGTH) ||
          !isSafeProviderString(pass.whereToBuy, 2, MAX_GUIDE_LABEL_LENGTH) ||
          !isSafeProviderString(pass.validationRequirement, 5, MAX_GUIDE_TEXT_LENGTH) ||
          hasJoinedFieldInjection([
            pass.passName,
            pass.whereToBuy,
            pass.validityDuration,
            pass.validationRequirement
          ])
        ) {
          result.quarantinedCount += 1;
          result.quarantinedReasons.push(
            `Invalid/injected transit pass field in '${sanitizeUntrustedDisplayParam(pass.passName, 60)}' quarantined.`
          );
          continue;
        }
        result.passOptions.push(pass);
      }
    }
  }

  // 3. Tipping Norms (preserve per-key valid fields without overwriting quarantined keys so secondary fallback works)
  const rawTipping =
    obj.tippingNorms && typeof obj.tippingNorms === 'object' && !Array.isArray(obj.tippingNorms)
      ? (obj.tippingNorms as Record<string, unknown>)
      : null;
  if (rawTipping) {
    const cleanField = (key: 'restaurants' | 'taxisAndRides' | 'hotelStaff'): string | undefined => {
      const val = rawTipping[key];
      if (val === undefined) return undefined;
      if (isSafeProviderString(val, 2, MAX_GUIDE_TEXT_LENGTH)) {
        return val.trim();
      }
      result.quarantinedCount += 1;
      result.quarantinedReasons.push(`Malformed or unsafe tippingNorms.${key} quarantined.`);
      return undefined;
    };

    const restaurants = cleanField('restaurants');
    const taxisAndRides = cleanField('taxisAndRides');
    const hotelStaff = cleanField('hotelStaff');

    if (restaurants !== undefined) result.partialTippingNorms.restaurants = restaurants;
    if (taxisAndRides !== undefined) result.partialTippingNorms.taxisAndRides = taxisAndRides;
    if (hotelStaff !== undefined) result.partialTippingNorms.hotelStaff = hotelStaff;
  }

  // 4. Scenario Phrases (check individual & cross-field pairwise combinations)
  if (Array.isArray(obj.scenarioPhrases)) {
    for (const rawPhrase of obj.scenarioPhrases) {
      const parsed = ScenarioPhraseSchema.safeParse(rawPhrase);
      if (!parsed.success) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push('Malformed scenario phrase schema quarantined.');
        continue;
      }
      const p = parsed.data;
      if (
        !isSafeProviderString(p.scenario, 2, MAX_GUIDE_LABEL_LENGTH) ||
        !isSafeProviderString(p.phraseOriginal, 1, MAX_GUIDE_LABEL_LENGTH) ||
        !isSafeProviderString(p.phoneticTransliteration, 1, MAX_GUIDE_LABEL_LENGTH) ||
        !isSafeProviderString(p.englishMeaning, 1, MAX_GUIDE_LABEL_LENGTH) ||
        hasJoinedFieldInjection([p.scenario, p.phraseOriginal, p.phoneticTransliteration, p.englishMeaning])
      ) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Unsafe or injected scenario phrase '${sanitizeUntrustedDisplayParam(p.scenario, 60)}' quarantined.`
        );
        continue;
      }
      result.scenarioPhrases.push(p);
    }
  }

  // 5. Cross-section & split-field injection sweep across ALL surviving units (preserving innocent sections)
  const units: CrossSectionUnit[] = [];
  result.etiquetteAndRules.forEach((r, idx) => {
    units.push({
      id: `rule:${idx}`,
      section: 'RULE',
      text: formatRuleCrossSectionText(r)
    });
  });
  if (result.generalAdvice) {
    units.push({ id: 'generalAdvice', section: 'GENERAL_ADVICE', text: result.generalAdvice });
  }
  result.passOptions.forEach((p, idx) => {
    units.push({
      id: `pass:${idx}`,
      section: 'PASS',
      text: `${p.passName} ${p.validityDuration} ${p.whereToBuy} ${p.validationRequirement}`
    });
  });
  if (result.partialTippingNorms.restaurants) {
    units.push({ id: 'tip:restaurants', section: 'TIPPING_RESTAURANT', text: result.partialTippingNorms.restaurants });
  }
  if (result.partialTippingNorms.taxisAndRides) {
    units.push({ id: 'tip:taxisAndRides', section: 'TIPPING_TAXI', text: result.partialTippingNorms.taxisAndRides });
  }
  if (result.partialTippingNorms.hotelStaff) {
    units.push({ id: 'tip:hotelStaff', section: 'TIPPING_HOTEL', text: result.partialTippingNorms.hotelStaff });
  }
  result.scenarioPhrases.forEach((p, idx) => {
    units.push({
      id: `phrase:${idx}`,
      section: 'PHRASE',
      text: `${p.scenario} ${p.phraseOriginal} ${p.phoneticTransliteration} ${p.englishMeaning}`
    });
  });

  const flaggedIds = findCrossSectionInjectionUnitIds(units);
  if (flaggedIds.size > 0) {
    const keptRules: EtiquetteItem[] = [];
    result.etiquetteAndRules.forEach((r, idx) => {
      if (flaggedIds.has(`rule:${idx}`)) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Split cross-section prompt injection in etiquette rule '${sanitizeUntrustedDisplayParam(r.topic, 50)}' quarantined.`
        );
      } else {
        keptRules.push(r);
      }
    });
    result.etiquetteAndRules = keptRules;

    if (flaggedIds.has('generalAdvice')) {
      result.generalAdvice = undefined;
      result.quarantinedCount += 1;
      result.quarantinedReasons.push('Split cross-section prompt injection in transitGuidance.generalAdvice quarantined.');
    }

    const keptPasses: TransitPassOption[] = [];
    result.passOptions.forEach((p, idx) => {
      if (flaggedIds.has(`pass:${idx}`)) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Split cross-section prompt injection in transit pass '${sanitizeUntrustedDisplayParam(p.passName, 50)}' quarantined.`
        );
      } else {
        keptPasses.push(p);
      }
    });
    result.passOptions = keptPasses;

    for (const tipKey of ['restaurants', 'taxisAndRides', 'hotelStaff'] as const) {
      if (flaggedIds.has(`tip:${tipKey}`)) {
        delete result.partialTippingNorms[tipKey];
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(`Split cross-section prompt injection in tippingNorms.${tipKey} quarantined.`);
      }
    }

    const keptPhrases: LocalGuideAgentResult['scenarioPhrases'] = [];
    result.scenarioPhrases.forEach((p, idx) => {
      if (flaggedIds.has(`phrase:${idx}`)) {
        result.quarantinedCount += 1;
        result.quarantinedReasons.push(
          `Split cross-section prompt injection in scenario phrase '${sanitizeUntrustedDisplayParam(p.scenario, 50)}' quarantined.`
        );
      } else {
        keptPhrases.push(p);
      }
    });
    result.scenarioPhrases = keptPhrases;
  }

  return result;
}

const RULE_PRECEDENCE: Record<EtiquetteItem['ruleType'], number> = {
  STATUTORY_LAW: 4,
  MANDATORY_REGULATION: 3,
  CUSTOMARY_NORM: 2,
  COURTESY_ADVICE: 1
};

function normalizeTopicKey(topic: string): string {
  return topic.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Merges repository cache (`DATABASE_CACHE`) and upstream provider (`SIMULATED_MOCK` / `GOVERNMENT_FEED`),
 * enforcing cross-destination rejection, per-field quarantine, full tipping/transit conflict detection,
 * provenance attribution per rule & tipping field, future-date rejection, and >30-day staleness detection.
 */
const SOURCE_AUTHORITY: Record<SourceReference['sourceType'], number> = {
  GOVERNMENT_FEED: 5,
  DATABASE_CACHE: 4,
  LIVE_API: 3,
  HISTORICAL_ESTIMATE: 2,
  SIMULATED_MOCK: 1
};

export function mergeAndValidateLocalGuideSources(params: {
  destinationId: string;
  countryCode: string;
  repoGuide: ILocalGuide | null;
  providerResult: LocalGuideProviderResult | null;
  sanitizedProviderRef?: SourceReference;
  hadInvalidProviderTimestamp?: boolean;
  hadFutureProviderTimestamp?: boolean;
  hadInvalidRepoTimestamp?: boolean;
  hadFutureRepoTimestamp?: boolean;
  nowDate: Date;
}): {
  knowledge: NormalizedLocalGuideKnowledge | null;
  warnings: AgentWarning[];
} {
  const {
    destinationId,
    countryCode,
    repoGuide,
    providerResult,
    sanitizedProviderRef,
    hadInvalidProviderTimestamp,
    hadFutureProviderTimestamp,
    hadInvalidRepoTimestamp,
    hadFutureRepoTimestamp,
    nowDate
  } = params;
  const warnings: AgentWarning[] = [];

  const repoExtract = repoGuide
    ? quarantineRawGuidePayload({
        rawPayload: repoGuide,
        expectedDestinationId: destinationId,
        expectedCountryCode: countryCode,
        nowDate
      })
    : null;

  const rawProviderCandidate = providerResult?.guide ?? providerResult?.rawGuidePayload;
  const providerExtract =
    providerResult?.success && rawProviderCandidate !== undefined && rawProviderCandidate !== null
      ? quarantineRawGuidePayload({
          rawPayload: rawProviderCandidate,
          expectedDestinationId: destinationId,
          expectedCountryCode: countryCode,
          nowDate
        })
      : null;

  if (repoExtract?.crossDestinationRejected || providerExtract?.crossDestinationRejected) {
    warnings.push({
      code: 'CROSS_DESTINATION_RECORD_REJECTED',
      message: `Rejected upstream guide record whose destinationId/countryCode did not match target '${destinationId}'.`,
      affectedField: 'destinationId',
      severity: 'WARNING'
    });
  }

  const totalQuarantined = (repoExtract?.quarantinedCount ?? 0) + (providerExtract?.quarantinedCount ?? 0);
  if (totalQuarantined > 0) {
    warnings.push({
      code: 'MALFORMED_GUIDE_RECORD_QUARANTINED',
      message: `Quarantined ${totalQuarantined} malformed/untrusted local guide record element(s) to preserve data integrity.`,
      severity: 'WARNING'
    });
  }

  if (providerResult && !providerResult.success) {
    warnings.push({
      code: providerResult.errorCode === 'TIMEOUT' ? 'LOCAL_GUIDE_PROVIDER_TIMEOUT' : 'LOCAL_GUIDE_PROVIDER_UNAVAILABLE',
      message: sanitizeDisplayText(providerResult.errorMessage ?? `Local guide provider failed for '${destinationId}'.`),
      severity: repoGuide ? 'WARNING' : 'CRITICAL'
    });
  }

  const hasUsableRepoInitial =
    repoExtract !== null &&
    (repoExtract.etiquetteAndRules.length > 0 ||
      repoExtract.passOptions.length > 0 ||
      repoExtract.scenarioPhrases.length > 0 ||
      Boolean(repoExtract.generalAdvice) ||
      Object.keys(repoExtract.partialTippingNorms).length > 0);

  const hasUsableProviderInitial =
    providerExtract !== null &&
    (providerExtract.etiquetteAndRules.length > 0 ||
      providerExtract.passOptions.length > 0 ||
      providerExtract.scenarioPhrases.length > 0 ||
      Boolean(providerExtract.generalAdvice) ||
      Object.keys(providerExtract.partialTippingNorms).length > 0);

  if (!hasUsableRepoInitial && !hasUsableProviderInitial) {
    return { knowledge: null, warnings };
  }

  const providerSourceType: SourceReference['sourceType'] =
    sanitizedProviderRef?.sourceType ??
    (providerResult && SOURCE_TYPES_ALLOWED.has(providerResult.sourceType) ? providerResult.sourceType : 'SIMULATED_MOCK');
  const providerIsGov = providerSourceType === 'GOVERNMENT_FEED';

  // Compute timestamp & freshness signals early so merge precedence can protect fresh verified DATABASE_CACHE from stale GOVERNMENT_FEED
  const nowMs = nowDate.getTime();
  const DAY_MS = 1000 * 60 * 60 * 24;
  const isMsFreshNonFuture = (ms: number): boolean =>
    ms <= nowMs + FUTURE_CLOCK_SKEW_MS && (nowMs - ms) / DAY_MS <= STALE_LOCAL_GUIDE_THRESHOLD_DAYS;
  const isIsoFreshNonFuture = (iso: string): boolean => {
    const norm = normalizeIsoTimestampToUtc(iso);
    return Boolean(norm.valid && norm.ms !== undefined && isMsFreshNonFuture(norm.ms));
  };
  const isIsoStaleNonFuture = (iso: string): boolean => {
    const norm = normalizeIsoTimestampToUtc(iso);
    return Boolean(
      norm.valid &&
        norm.ms !== undefined &&
        norm.ms <= nowMs + FUTURE_CLOCK_SKEW_MS &&
        (nowMs - norm.ms) / DAY_MS > STALE_LOCAL_GUIDE_THRESHOLD_DAYS
    );
  };

  const repoTopLevelInvalidOrFuture = Boolean(
    hadInvalidRepoTimestamp ||
      hadFutureRepoTimestamp ||
      repoExtract?.hasInvalidTopLevelTimestamp ||
      repoExtract?.hasFutureTimestamp
  );
  const govFeedInvalidOrFuture = Boolean(
    hadInvalidProviderTimestamp ||
      hadFutureProviderTimestamp ||
      providerExtract?.hasInvalidTopLevelTimestamp ||
      providerExtract?.hasFutureTimestamp
  );

  const repoTimestampsMs = (repoExtract?.timestampsIso ?? [])
    .map((iso) => Date.parse(iso))
    .filter((ms) => Number.isFinite(ms));
  const repoTopTimestampsMs = (repoExtract?.topLevelTimestampsIso ?? [])
    .map((iso) => Date.parse(iso))
    .filter((ms) => Number.isFinite(ms));
  const repoTopLevelStale = Boolean(
    hasUsableRepoInitial &&
      ((repoTopTimestampsMs.length > 0 &&
        repoTopTimestampsMs.some(
          (ms) => ms <= nowMs + FUTURE_CLOCK_SKEW_MS && (nowMs - ms) / DAY_MS > STALE_LOCAL_GUIDE_THRESHOLD_DAYS
        )) ||
        (repoTopTimestampsMs.length === 0 &&
          repoTimestampsMs.length > 0 &&
          repoTimestampsMs.every(
            (ms) => ms <= nowMs + FUTURE_CLOCK_SKEW_MS && (nowMs - ms) / DAY_MS > STALE_LOCAL_GUIDE_THRESHOLD_DAYS
          )))
  );
  const repoHasFreshNonFutureTimestamps =
    repoTimestampsMs.length > 0 && repoTimestampsMs.every((ms) => isMsFreshNonFuture(ms));
  const repoHasOfficialCitations =
    repoExtract !== null &&
    (repoExtract.etiquetteAndRules.length === 0 ||
      repoExtract.etiquetteAndRules.some((r) => isApprovedOfficialRule(r, 'DATABASE_CACHE', nowDate)));
  const cacheEligibleAsOfficial =
    hasUsableRepoInitial &&
    repoExtract !== null &&
    !repoTopLevelInvalidOrFuture &&
    !repoTopLevelStale &&
    repoHasFreshNonFutureTimestamps &&
    repoHasOfficialCitations;

  const govTopNorm =
    hasUsableProviderInitial && providerIsGov && providerResult?.retrievedAt
      ? normalizeIsoTimestampToUtc(providerResult.retrievedAt)
      : { valid: false as const };
  const govTopFresh =
    govTopNorm.valid &&
    govTopNorm.ms !== undefined &&
    isMsFreshNonFuture(govTopNorm.ms);
  const govSectionEligibleAsOfficial =
    hasUsableProviderInitial &&
    providerIsGov &&
    providerExtract !== null &&
    !govFeedInvalidOrFuture &&
    govTopFresh;

  const freshCacheBeatsStaleGovSection =
    providerIsGov &&
    !govFeedInvalidOrFuture &&
    !govTopFresh &&
    hasUsableRepoInitial &&
    !repoTopLevelInvalidOrFuture &&
    !repoTopLevelStale &&
    repoHasFreshNonFutureTimestamps;

  const orderedSources: Array<{
    extract: QuarantinedExtractResult;
    priority: number;
    sourceType: SourceReference['sourceType'];
  }> = [];

  if (repoExtract && hasUsableRepoInitial) {
    orderedSources.push({
      extract: repoExtract,
      priority: freshCacheBeatsStaleGovSection ? SOURCE_AUTHORITY.GOVERNMENT_FEED + 0.5 : SOURCE_AUTHORITY.DATABASE_CACHE,
      sourceType: 'DATABASE_CACHE'
    });
  }
  if (providerExtract && hasUsableProviderInitial) {
    orderedSources.push({
      extract: providerExtract,
      priority: SOURCE_AUTHORITY[providerSourceType] ?? 1,
      sourceType: providerSourceType
    });
  }
  orderedSources.sort((a, b) => b.priority - a.priority);

  const getRuleMergePriority = (srcType: SourceReference['sourceType'], item: EtiquetteItem): number => {
    const base = SOURCE_AUTHORITY[srcType] ?? 1;
    if (
      srcType === 'DATABASE_CACHE' &&
      providerIsGov &&
      !repoTopLevelInvalidOrFuture &&
      !repoTopLevelStale &&
      isIsoFreshNonFuture(item.lastVerifiedAt)
    ) {
      // Fresh verified DATABASE_CACHE item outranks stale GOVERNMENT_FEED items (while fresh or future gov keeps GOV > CACHE per X-02)
      return SOURCE_AUTHORITY.GOVERNMENT_FEED - 0.5;
    }
    if (
      srcType === 'GOVERNMENT_FEED' &&
      !govFeedInvalidOrFuture &&
      (!govTopFresh || isIsoStaleNonFuture(item.lastVerifiedAt))
    ) {
      return SOURCE_AUTHORITY.DATABASE_CACHE - 0.25;
    }
    return base;
  };

  const etiquetteByKey = new Map<string, { item: EtiquetteItem; priority: number; sourceType: SourceReference['sourceType'] }>();
  const conflictingTopics: string[] = [];

  for (const src of orderedSources) {
    for (const item of src.extract.etiquetteAndRules) {
      const key = normalizeTopicKey(item.topic);
      const effPriority = getRuleMergePriority(src.sourceType, item);
      const existing = etiquetteByKey.get(key);
      if (!existing) {
        etiquetteByKey.set(key, { item, priority: effPriority, sourceType: src.sourceType });
      } else {
        const sameRule =
          existing.item.guidanceText.trim() === item.guidanceText.trim() &&
          existing.item.ruleType === item.ruleType &&
          (existing.item.officialPenaltyIfApplicable ?? '') === (item.officialPenaltyIfApplicable ?? '');
        if (!sameRule) {
          conflictingTopics.push(item.topic);
          // Strict source precedence invariant: lower-authority (or stale-over-fresh-cache) source MUST NEVER overwrite higher-authority verified entry
          const shouldReplace =
            effPriority > existing.priority ||
            (effPriority === existing.priority &&
              (RULE_PRECEDENCE[item.ruleType] > RULE_PRECEDENCE[existing.item.ruleType] ||
                (RULE_PRECEDENCE[item.ruleType] === RULE_PRECEDENCE[existing.item.ruleType] &&
                  Date.parse(item.lastVerifiedAt) > Date.parse(existing.item.lastVerifiedAt))));
          if (shouldReplace) {
            etiquetteByKey.set(key, { item, priority: effPriority, sourceType: src.sourceType });
          }
        }
      }
    }
  }

  // Merge Transit Pass Options — track provenance per pass and flag any conflicts across fields
  const passByKey = new Map<string, { pass: TransitPassOption; priority: number; sourceType: SourceReference['sourceType'] }>();
  for (const src of orderedSources) {
    for (const pass of src.extract.passOptions) {
      const key = normalizeTopicKey(pass.passName);
      const existing = passByKey.get(key);
      if (!existing) {
        passByKey.set(key, { pass, priority: src.priority, sourceType: src.sourceType });
      } else {
        const passDiffers =
          existing.pass.fareAmount !== pass.fareAmount ||
          existing.pass.currency !== pass.currency ||
          existing.pass.validationRequirement.trim() !== pass.validationRequirement.trim() ||
          existing.pass.whereToBuy.trim() !== pass.whereToBuy.trim() ||
          existing.pass.validityDuration.trim() !== pass.validityDuration.trim() ||
          existing.pass.transportModesCovered.join(',') !== pass.transportModesCovered.join(',');
        if (passDiffers) {
          conflictingTopics.push(pass.passName);
          if (src.priority > existing.priority) {
            passByKey.set(key, { pass, priority: src.priority, sourceType: src.sourceType });
          }
        }
      }
    }
  }

  const phraseByKey = new Map<string, LocalGuideAgentResult['scenarioPhrases'][number]>();
  let phrasesSourceType: SourceReference['sourceType'] = orderedSources[0]!.sourceType;
  for (const src of orderedSources) {
    if (src.extract.scenarioPhrases.length > 0 && phraseByKey.size === 0) {
      phrasesSourceType = src.sourceType;
    }
    for (const phrase of src.extract.scenarioPhrases) {
      const key = `${normalizeTopicKey(phrase.scenario)}:${phrase.phraseOriginal.trim()}`;
      if (!phraseByKey.has(key)) {
        phraseByKey.set(key, phrase);
      }
    }
  }

  const primarySource = orderedSources[0]!;
  const secondarySource = orderedSources[1];
  const primaryExtract = primarySource.extract;
  const secondaryExtract = secondarySource?.extract;

  const tippingKeys: Array<keyof LocalGuideAgentResult['tippingNorms']> = [
    'restaurants',
    'taxisAndRides',
    'hotelStaff'
  ];
  const tippingNormsRaw: LocalGuideAgentResult['tippingNorms'] = {
    restaurants: UNAVAILABLE_TIPPING_NOTICE,
    taxisAndRides: UNAVAILABLE_TIPPING_NOTICE,
    hotelStaff: UNAVAILABLE_TIPPING_NOTICE
  };
  const tippingSourceTypes: Partial<
    Record<keyof LocalGuideAgentResult['tippingNorms'], SourceReference['sourceType']>
  > = {};

  for (const k of tippingKeys) {
    let pickedValue: string | undefined;
    let pickedSource: SourceReference['sourceType'] | undefined;
    for (const src of orderedSources) {
      const val = src.extract.partialTippingNorms[k];
      if (val && !val.startsWith('Unavailable')) {
        pickedValue = val;
        pickedSource = src.sourceType;
        break;
      }
    }
    tippingNormsRaw[k] = pickedValue ?? UNAVAILABLE_TIPPING_NOTICE;
    if (pickedSource) {
      tippingSourceTypes[k] = pickedSource;
    }
  }

  const tippingSourceType: SourceReference['sourceType'] =
    tippingSourceTypes.restaurants ??
    tippingSourceTypes.taxisAndRides ??
    tippingSourceTypes.hotelStaff ??
    (Object.keys(primaryExtract.partialTippingNorms).length > 0
      ? primarySource.sourceType
      : secondarySource?.sourceType ?? primarySource.sourceType);

  const normalizeTippingSig = (raw: string) => {
    const clean = raw.toLowerCase();
    const pctSet = new Set<string>();
    for (const m of clean.matchAll(/(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(?:%|\bpercent\b)/g)) {
      if (m[1]) pctSet.add(m[1]);
      if (m[2]) pctSet.add(m[2]);
    }
    for (const m of clean.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|\bpercent\b)/g)) {
      if (m[1]) pctSet.add(m[1]);
    }
    const pcts = Array.from(pctSet);
    const withoutPcts = clean
      .replace(/(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(?:%|\bpercent\b)/g, ' ')
      .replace(/(\d+(?:\.\d+)?)\s*(?:%|\bpercent\b)/g, ' ');
    const moneySet = new Set<string>();
    const addCurrency = (code: string, pat: string) => {
      const preRe = new RegExp(
        `${pat}\\s*(\\d+(?:\\.\\d+)?)(?:\\s*(?:[–—-]|\\bto\\b|\\bor\\b)\\s*(\\d+(?:\\.\\d+)?))?`,
        'gi'
      );
      const postRe = new RegExp(
        `(\\d+(?:\\.\\d+)?)(?:\\s*(?:[–—-]|\\bto\\b|\\bor\\b)\\s*(\\d+(?:\\.\\d+)?))?\\s*${pat}`,
        'gi'
      );
      for (const re of [preRe, postRe]) {
        for (const m of withoutPcts.matchAll(re)) {
          if (m[1]) moneySet.add(`${code}:${m[1]}`);
          if (m[2]) moneySet.add(`${code}:${m[2]}`);
        }
      }
    };
    addCurrency('INR', '(?:₹|inr\\b|rs\\.?|rupees?)');
    addCurrency('EUR', '(?:€|eur\\b|euros?)');
    addCurrency('USD', '(?:\\$|usd\\b|dollars?)');
    addCurrency('GBP', '(?:£|gbp\\b|pounds?)');

    const bareNums =
      moneySet.size === 0 && pcts.length === 0
        ? Array.from(withoutPcts.matchAll(/\b(\d+(?:\.\d+)?)\b/g)).map((m) => m[1]!)
        : [];

    const forPolarity = clean
      .replace(
        /\b(?:if|when|where|unless)\s+(?:a\s+|the\s+)?service\s+charge\s+(?:is\s+|was\s+)?(?:not\s+included|not\s+added|absent|missing|omitted|excluded)\b/gi,
        ' '
      )
      .replace(
        /\b(?:service\s+charge|gratuity|tip(?:ping)?)\s+(?:is\s+|are\s+)?(?:not\s+(?:included|mandatory|required|obligatory|expected|compulsory|added)|absent|omitted)\b/gi,
        ' '
      )
      .replace(/\bnot\s+(?:included|mandatory|required|obligatory|compulsory)\b/gi, ' ');

    let polarity: 'FORBIDDEN' | 'MANDATORY' | 'OPTIONAL' | 'NEUTRAL' = 'NEUTRAL';
    if (
      /\b(?:forbidden|prohibited|banned|not\s+required|unnecessary|no\s+tip|do\s+not\s+tip|not\s+expected|no\s+obligation)\b/i.test(
        forPolarity
      )
    ) {
      polarity = 'FORBIDDEN';
    } else if (/\b(?:mandatory|required|statutory|included|by\s+law|service\s+compris|flat\s+.*surcharge)\b/i.test(forPolarity)) {
      polarity = 'MANDATORY';
    } else if (/\b(?:optional|customary|discretionary|round(?:ing)?\s+up|appreciated)\b/i.test(forPolarity)) {
      polarity = 'OPTIONAL';
    }

    const feeShape = ['flat', 'surcharge', 'per bag', 'per day', 'per night'].filter((u) => clean.includes(u));
    return {
      pcts: pcts.sort(),
      money: Array.from(moneySet).sort(),
      bareNums: bareNums.sort(),
      polarity,
      feeShape: feeShape.sort()
    };
  };

  for (const k of tippingKeys) {
    const pVal = primaryExtract.partialTippingNorms[k];
    const sVal = secondaryExtract?.partialTippingNorms[k];
    if (pVal && sVal && pVal !== sVal && !pVal.startsWith('Unavailable') && !sVal.startsWith('Unavailable')) {
      const sigP = normalizeTippingSig(pVal);
      const sigS = normalizeTippingSig(sVal);
      const polarityConflict =
        sigP.polarity !== 'NEUTRAL' &&
        sigS.polarity !== 'NEUTRAL' &&
        sigP.polarity !== sigS.polarity &&
        (sigP.polarity === 'FORBIDDEN' || sigS.polarity === 'FORBIDDEN' || sigP.polarity === 'MANDATORY' || sigS.polarity === 'MANDATORY');
      const hasAnyNums =
        sigP.pcts.length > 0 || sigS.pcts.length > 0 ||
        sigP.money.length > 0 || sigS.money.length > 0 ||
        sigP.bareNums.length > 0 || sigS.bareNums.length > 0;
      const unitsDiffer =
        sigP.pcts.join(',') !== sigS.pcts.join(',') ||
        sigP.money.join(',') !== sigS.money.join(',') ||
        sigP.bareNums.join(',') !== sigS.bareNums.join(',') ||
        sigP.feeShape.join(',') !== sigS.feeShape.join(',');
      const pNormText = pVal.toLowerCase().replace(/[^a-z0-9]/g, '');
      const sNormText = sVal.toLowerCase().replace(/[^a-z0-9]/g, '');
      const compatibleNonNumericParaphrase =
        !hasAnyNums &&
        sigP.polarity !== 'NEUTRAL' &&
        sigP.polarity === sigS.polarity &&
        sigP.feeShape.join(',') === sigS.feeShape.join(',');

      if (polarityConflict || unitsDiffer || (!hasAnyNums && !compatibleNonNumericParaphrase && pNormText !== sNormText)) {
        conflictingTopics.push(`tippingNorms.${k}`);
      }
    }
  }

  if (conflictingTopics.length > 0) {
    const dedupConflicts = Array.from(new Set(conflictingTopics));
    warnings.push({
      code: 'CONFLICTING_GUIDE_DATA',
      message: `Conflicting upstream guidance detected for [${dedupConflicts.join(', ')}]; retained higher-authority verified entry.`,
      severity: 'WARNING'
    });
  }

  const generalAdviceParts: string[] = [];
  const adviceSources: SourceReference['sourceType'][] = [];
  for (const src of orderedSources) {
    if (typeof src.extract.generalAdvice === 'string' && src.extract.generalAdvice.trim().length > 0) {
      if (!generalAdviceParts.includes(src.extract.generalAdvice)) {
        generalAdviceParts.push(src.extract.generalAdvice);
        adviceSources.push(src.sourceType);
      }
    }
  }
  let combinedAdvice = generalAdviceParts.join(' ');
  let adviceUsesRepo = adviceSources.includes('DATABASE_CACHE');

  let mergedEtiquette: EtiquetteItem[] = [];
  const ruleSourcesByTopic: Record<string, SourceReference['sourceType']> = {};
  for (const entry of etiquetteByKey.values()) {
    mergedEtiquette.push(entry.item);
    ruleSourcesByTopic[entry.item.topic] = entry.sourceType;
  }

  let mergedPasses: TransitPassOption[] = [];
  const passSourcesByName: Record<string, SourceReference['sourceType']> = {};
  for (const entry of passByKey.values()) {
    mergedPasses.push(entry.pass);
    passSourcesByName[entry.pass.passName] = entry.sourceType;
  }

  let mergedPhrases = Array.from(phraseByKey.values());

  // Post-merge cross-section & cross-source split-field injection defense
  const postMergeUnits: CrossSectionUnit[] = [];
  mergedEtiquette.forEach((r, idx) => {
    postMergeUnits.push({
      id: `rule:${idx}`,
      section: 'RULE',
      text: formatRuleCrossSectionText(r)
    });
  });
  if (combinedAdvice.trim().length > 0) {
    postMergeUnits.push({ id: 'generalAdvice', section: 'GENERAL_ADVICE', text: combinedAdvice });
  }
  mergedPasses.forEach((p, idx) => {
    postMergeUnits.push({
      id: `pass:${idx}`,
      section: 'PASS',
      text: `${p.passName} ${p.validityDuration} ${p.whereToBuy} ${p.validationRequirement}`
    });
  });
  for (const tipKey of tippingKeys) {
    const v = tippingNormsRaw[tipKey];
    if (v && !v.startsWith('Unavailable')) {
      postMergeUnits.push({
        id: `tip:${tipKey}`,
        section:
          tipKey === 'restaurants'
            ? 'TIPPING_RESTAURANT'
            : tipKey === 'taxisAndRides'
              ? 'TIPPING_TAXI'
              : 'TIPPING_HOTEL',
        text: v
      });
    }
  }
  mergedPhrases.forEach((p, idx) => {
    postMergeUnits.push({
      id: `phrase:${idx}`,
      section: 'PHRASE',
      text: `${p.scenario} ${p.phraseOriginal} ${p.phoneticTransliteration} ${p.englishMeaning}`
    });
  });

  let postMergeQuarantined = 0;
  const postMergeReasons: string[] = [];
  const postFlagged = findCrossSectionInjectionUnitIds(postMergeUnits);
  if (postFlagged.size > 0) {
    const keptRules: EtiquetteItem[] = [];
    mergedEtiquette.forEach((r, idx) => {
      if (postFlagged.has(`rule:${idx}`)) {
        delete ruleSourcesByTopic[r.topic];
        postMergeQuarantined += 1;
        postMergeReasons.push(`Post-merge cross-section injection in rule '${sanitizeUntrustedDisplayParam(r.topic, 50)}' quarantined.`);
      } else {
        keptRules.push(r);
      }
    });
    mergedEtiquette = keptRules;

    if (postFlagged.has('generalAdvice')) {
      combinedAdvice = '';
      adviceUsesRepo = false;
      postMergeQuarantined += 1;
      postMergeReasons.push('Post-merge cross-section injection in transitGuidance.generalAdvice quarantined.');
    }

    const keptPasses: TransitPassOption[] = [];
    mergedPasses.forEach((p, idx) => {
      if (postFlagged.has(`pass:${idx}`)) {
        delete passSourcesByName[p.passName];
        postMergeQuarantined += 1;
        postMergeReasons.push(`Post-merge cross-section injection in transit pass '${sanitizeUntrustedDisplayParam(p.passName, 50)}' quarantined.`);
      } else {
        keptPasses.push(p);
      }
    });
    mergedPasses = keptPasses;

    for (const tipKey of tippingKeys) {
      if (postFlagged.has(`tip:${tipKey}`)) {
        tippingNormsRaw[tipKey] = UNAVAILABLE_TIPPING_NOTICE;
        delete tippingSourceTypes[tipKey];
        postMergeQuarantined += 1;
        postMergeReasons.push(`Post-merge cross-section injection in tippingNorms.${tipKey} quarantined.`);
      }
    }

    const keptPhrases: LocalGuideAgentResult['scenarioPhrases'] = [];
    mergedPhrases.forEach((p, idx) => {
      if (postFlagged.has(`phrase:${idx}`)) {
        postMergeQuarantined += 1;
        postMergeReasons.push(`Post-merge cross-section injection in scenario phrase '${sanitizeUntrustedDisplayParam(p.scenario, 50)}' quarantined.`);
      } else {
        keptPhrases.push(p);
      }
    });
    mergedPhrases = keptPhrases;

    if (postMergeQuarantined > 0 && totalQuarantined === 0) {
      warnings.push({
        code: 'MALFORMED_GUIDE_RECORD_QUARANTINED',
        message: `Quarantined ${postMergeQuarantined} malformed/untrusted local guide record element(s) to preserve data integrity.`,
        severity: 'WARNING'
      });
    }
  }

  const effectiveTotalQuarantined = totalQuarantined + postMergeQuarantined;

  const hasUsablePostMerge =
    mergedEtiquette.length > 0 ||
    mergedPasses.length > 0 ||
    mergedPhrases.length > 0 ||
    combinedAdvice.trim().length > 0 ||
    tippingKeys.some((k) => !tippingNormsRaw[k].startsWith('Unavailable'));

  if (!hasUsablePostMerge) {
    return { knowledge: null, warnings };
  }

  const hasUsableRepo =
    hasUsableRepoInitial &&
    (mergedEtiquette.some((r) => ruleSourcesByTopic[r.topic] === 'DATABASE_CACHE') ||
      mergedPasses.some((p) => passSourcesByName[p.passName] === 'DATABASE_CACHE') ||
      Object.values(tippingSourceTypes).includes('DATABASE_CACHE') ||
      (mergedPhrases.length > 0 && phrasesSourceType === 'DATABASE_CACHE') ||
      adviceUsesRepo);

  const hasUsableProvider =
    hasUsableProviderInitial &&
    (mergedEtiquette.some((r) => ruleSourcesByTopic[r.topic] === providerSourceType) ||
      mergedPasses.some((p) => passSourcesByName[p.passName] === providerSourceType) ||
      Object.values(tippingSourceTypes).includes(providerSourceType) ||
      (mergedPhrases.length > 0 && phrasesSourceType === providerSourceType) ||
      adviceSources.includes(providerSourceType));

  // Freshness & Future/Invalid Timestamp Check across ALL verified records & provider retrievedAt
  const allTimestampsMs: Array<{ iso: string; ms: number }> = [];
  for (const iso of [...(repoExtract?.timestampsIso ?? []), ...(providerExtract?.timestampsIso ?? [])]) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) allTimestampsMs.push({ iso, ms });
  }
  if (hasUsableProviderInitial && providerResult?.retrievedAt && !hadInvalidProviderTimestamp) {
    const parsedProvTs = normalizeIsoTimestampToUtc(providerResult.retrievedAt);
    if (parsedProvTs.valid && parsedProvTs.utcIso && parsedProvTs.ms !== undefined) {
      allTimestampsMs.push({ iso: parsedProvTs.utcIso, ms: parsedProvTs.ms });
    }
  }

  const hasInvalidTimestamp =
    Boolean(hadInvalidProviderTimestamp) ||
    Boolean(hadInvalidRepoTimestamp) ||
    (repoExtract?.invalidTimestampCount ?? 0) > 0 ||
    (providerExtract?.invalidTimestampCount ?? 0) > 0;

  const hasFutureTimestamp =
    Boolean(repoExtract?.hasFutureTimestamp) ||
    Boolean(providerExtract?.hasFutureTimestamp) ||
    Boolean(hadFutureProviderTimestamp) ||
    Boolean(hadFutureRepoTimestamp) ||
    allTimestampsMs.some((t) => t.ms > nowDate.getTime() + FUTURE_CLOCK_SKEW_MS);

  if (hasFutureTimestamp) {
    warnings.push({
      code: 'FUTURE_TIMESTAMP_DETECTED',
      message: 'One or more upstream verification timestamps are in the future relative to reference time and cannot be treated as verified current facts.',
      severity: 'WARNING'
    });
  }

  const nonFutureTimestamps = allTimestampsMs
    .filter((t) => t.ms <= nowDate.getTime() + FUTURE_CLOCK_SKEW_MS)
    .sort((a, b) => a.ms - b.ms);
  const oldest = nonFutureTimestamps[0];
  const newest = nonFutureTimestamps[nonFutureTimestamps.length - 1];

  let isStale = false;
  if (oldest) {
    const ageDays = (nowDate.getTime() - oldest.ms) / (1000 * 60 * 60 * 24);
    if (ageDays > STALE_LOCAL_GUIDE_THRESHOLD_DAYS) {
      isStale = true;
      warnings.push({
        code: 'STALE_LOCAL_GUIDE_DATA',
        message: `Local guide facts/fares include verification timestamp '${oldest.iso}' (~${Math.floor(ageDays)} days old, exceeding ${STALE_LOCAL_GUIDE_THRESHOLD_DAYS}-day freshness threshold). Verify current fares and municipal notices locally before travel.`,
        severity: ageDays > CRITICAL_STALE_LOCAL_GUIDE_THRESHOLD_DAYS ? 'CRITICAL' : 'WARNING'
      });
    }
  }

  const hasMissingTimestamps = allTimestampsMs.length === 0 && !hasFutureTimestamp && !hasInvalidTimestamp;

  if (nonFutureTimestamps.length === 0 && !hasFutureTimestamp) {
    if (hasInvalidTimestamp) {
      isStale = true;
    }
    warnings.push({
      code: 'UNVERIFIED_TIMESTAMP_DATA',
      message: hasInvalidTimestamp
        ? 'No valid verification timestamp exists because upstream retrievedAt/verification timestamps were invalid or unparseable; treat guidance as unverified and check locally.'
        : 'Local guide record lacks verification/update timestamps (undated cache/provider record); treat guidance as unverified and check locally.',
      severity: 'WARNING'
    });
  }

  // Only GOVERNMENT_FEED (fresh & valid) or fresh official-cited DATABASE_CACHE qualifies as official
  const hasOfficialSource =
    govSectionEligibleAsOfficial ||
    cacheEligibleAsOfficial ||
    mergedEtiquette.some((r) =>
      isApprovedOfficialRule(r, ruleSourcesByTopic[r.topic], nowDate, {
        cacheEligibleAsOfficial,
        repoTopLevelStale,
        govFeedInvalidOrFuture,
        govSectionEligibleAsOfficial,
        repoTopLevelInvalidOrFuture
      })
    );

  const isSimulatedOnly =
    !hasUsableRepo &&
    hasUsableProvider &&
    providerSourceType === 'SIMULATED_MOCK';

  const hasSimulatedSupplement =
    !isSimulatedOnly &&
    (mergedEtiquette.some((r) => ruleSourcesByTopic[r.topic] === 'SIMULATED_MOCK') ||
      mergedPasses.some((p) => passSourcesByName[p.passName] === 'SIMULATED_MOCK') ||
      Object.values(tippingSourceTypes).includes('SIMULATED_MOCK') ||
      (mergedPhrases.length > 0 && phrasesSourceType === 'SIMULATED_MOCK'));

  if (isSimulatedOnly) {
    warnings.push({
      code: 'SIMULATED_LOCAL_GUIDE_DATA',
      message: 'Local guide statutory rules, tipping norms, and transit passes for this destination come solely from SIMULATED_MOCK data and are not live officially verified law.',
      severity: 'WARNING'
    });
  }

  const guide: ILocalGuide = {
    guideId: repoGuide?.guideId ?? providerResult?.guide?.guideId ?? `lg_merged_${destinationId}`,
    destinationId,
    countryCode: countryCode || repoGuide?.countryCode || providerResult?.guide?.countryCode || 'IN',
    etiquetteAndRules: mergedEtiquette,
    tippingNorms: tippingNormsRaw,
    transitGuidance: {
      passOptions: mergedPasses,
      generalAdvice: combinedAdvice || UNAVAILABLE_TRANSIT_NOTICE
    },
    scenarioPhrases: mergedPhrases,
    updatedAt: newest?.iso
  };

  return {
    knowledge: {
      destinationId,
      guide,
      quarantinedCount: effectiveTotalQuarantined,
      quarantinedReasons: [
        ...(repoExtract?.quarantinedReasons ?? []),
        ...(providerExtract?.quarantinedReasons ?? []),
        ...postMergeReasons
      ],
      isStale,
      hasFutureTimestamp,
      hasInvalidTimestamp,
      hasMissingTimestamps,
      repoTopLevelInvalidOrFuture,
      repoTopLevelStale,
      govFeedInvalidOrFuture,
      govSectionEligibleAsOfficial,
      hasVerifiedLiveGovernmentFeed: govSectionEligibleAsOfficial,
      oldestVerificationIso: oldest?.iso,
      newestVerificationIso: newest?.iso,
      conflictingTopics: Array.from(new Set(conflictingTopics)),
      hadCacheHit: hasUsableRepo,
      hadProviderHit: hasUsableProvider,
      hasOfficialSource,
      cacheEligibleAsOfficial,
      isSimulatedOnly,
      hasSimulatedSupplement,
      hasVendorOrRepoError: Boolean(providerResult && !providerResult.success),
      ruleSourcesByTopic,
      passSourcesByName,
      tippingSourceType,
      tippingSourceTypes,
      phrasesSourceType
    },
    warnings
  };
}

/**
 * Sorts etiquette rules so binding STATUTORY_LAW / MANDATORY_REGULATION always lead
 * before CUSTOMARY_NORM / COURTESY_ADVICE, prioritizing event criticality & mobility cues.
 */
export function sortEtiquetteRules(
  rules: EtiquetteItem[],
  request: AgentRequest,
  mobilityFocused: boolean
): EtiquetteItem[] {
  const isDiplomatic = request.relevantTripContext?.eventCriticality?.eventType === 'VISA_INTERVIEW';

  return [...rules].sort((a, b) => {
    const precedenceDiff = RULE_PRECEDENCE[b.ruleType] - RULE_PRECEDENCE[a.ruleType];
    if (precedenceDiff !== 0) return precedenceDiff;

    if (isDiplomatic) {
      const aConsulate = /consulate|security|electronic/i.test(a.topic) ? 1 : 0;
      const bConsulate = /consulate|security|electronic/i.test(b.topic) ? 1 : 0;
      if (aConsulate !== bConsulate) return bConsulate - aConsulate;
    }

    if (mobilityFocused) {
      const aAccess = /access|elevator|lift|wheelchair|stairs/i.test(`${a.topic} ${a.guidanceText}`) ? 1 : 0;
      const bAccess = /access|elevator|lift|wheelchair|stairs/i.test(`${b.topic} ${b.guidanceText}`) ? 1 : 0;
      if (aAccess !== bAccess) return bAccess - aAccess;
    }

    return a.topic.localeCompare(b.topic);
  });
}

function evaluatePassMobility(
  pass: TransitPassOption,
  generalAdvice: string,
  requiresStepFreeOrWheelchair: boolean
): 'CONFIRMED_ACCESSIBLE' | 'INCOMPATIBLE' | 'UNKNOWN' {
  const passText = `${pass.passName} ${pass.whereToBuy} ${pass.validationRequirement}`.toLowerCase();
  const adviceLower = generalAdvice.toLowerCase();
  const modes = pass.transportModesCovered.map(normalizeTransitMode);

  if (
    /\b(?:step[-\s]?free|wheelchair[-\s]?accessible|elevator\s+access\s+confirmed|low[-\s]?floor\s+accessible)\b/i.test(
      passText
    )
  ) {
    return 'CONFIRMED_ACCESSIBLE';
  }

  // Explicitly incompatible if destination advice warns Metro has stairs without lifts
  if (
    requiresStepFreeOrWheelchair &&
    modes.includes('METRO') &&
    /\b(?:stairs\s+without\s+lifts|no\s+lifts|not\s+(?:wheelchair\s+)?accessible|frequent(?:ly)?\s+(?:have\s+)?stairs)\b/i.test(
      adviceLower
    )
  ) {
    return 'INCOMPATIBLE';
  }

  return 'UNKNOWN';
}

export const NON_OFFICIAL_CITATION_REGEX =
  /\b(?:simulated|mock|blog|forum|reddit|quora|wiki|crowd[-\s]?sourced|unverified|unofficial)\b/i;

export const OFFICIAL_CITATION_AUTHORITY_REGEX =
  /\b(?:consulate|embassy|ministry|government|municipal|prefecture|cotpa|ratp|sncf|mobilit[eé]s|service-public|l[eé]gifrance|gazette|traffic\s+police|enforcement\s+(?:bureau|agency|authority|gazette)|motor\s+vehicles|act\b|statute|ordinance|decree|law\s+no|official\s+(?:traveler|gazette|notice|tourism)|tourism\s+(?:[\w-]+\s+){0,2}(?:board|office|guidelines|handbook|department|authority|trust|council))\b/i;

export interface OfficialEligibilityPolicy {
  cacheEligibleAsOfficial?: boolean;
  repoTopLevelStale?: boolean;
  govFeedInvalidOrFuture?: boolean;
  govSectionEligibleAsOfficial?: boolean;
  repoTopLevelInvalidOrFuture?: boolean;
}

export function isApprovedOfficialRule(
  rule: EtiquetteItem,
  sourceType: SourceReference['sourceType'] | undefined,
  nowDate: Date,
  policy?: OfficialEligibilityPolicy
): boolean {
  if (sourceType !== 'GOVERNMENT_FEED' && sourceType !== 'DATABASE_CACHE') {
    return false;
  }
  if (NON_OFFICIAL_CITATION_REGEX.test(rule.sourceCitation)) {
    return false;
  }
  if (sourceType === 'DATABASE_CACHE') {
    if (
      policy?.repoTopLevelInvalidOrFuture ||
      policy?.repoTopLevelStale ||
      (policy?.cacheEligibleAsOfficial === false && policy?.repoTopLevelStale === undefined)
    ) {
      return false;
    }
    if (!OFFICIAL_CITATION_AUTHORITY_REGEX.test(rule.sourceCitation)) {
      return false;
    }
  }
  if (sourceType === 'GOVERNMENT_FEED' && policy?.govFeedInvalidOrFuture) {
    return false;
  }
  const normTs = normalizeIsoTimestampToUtc(rule.lastVerifiedAt);
  if (!normTs.valid || normTs.ms === undefined) return false;
  if (normTs.ms > nowDate.getTime() + FUTURE_CLOCK_SKEW_MS) return false;
  const ageDays = (nowDate.getTime() - normTs.ms) / (1000 * 60 * 60 * 24);
  return ageDays <= STALE_LOCAL_GUIDE_THRESHOLD_DAYS;
}

export function isApprovedOfficialSectionSource(
  sourceType: SourceReference['sourceType'] | undefined,
  policy: OfficialEligibilityPolicy
): boolean {
  if (!sourceType) return false;
  if (sourceType === 'GOVERNMENT_FEED') {
    if (policy.govSectionEligibleAsOfficial !== undefined) {
      return policy.govSectionEligibleAsOfficial;
    }
    return !policy.govFeedInvalidOrFuture;
  }
  if (sourceType === 'DATABASE_CACHE') {
    return policy.cacheEligibleAsOfficial ?? false;
  }
  return false;
}

export function buildOfficialPolicyFromKnowledge(
  knowledge: Pick<
    NormalizedLocalGuideKnowledge,
    | 'cacheEligibleAsOfficial'
    | 'hasFutureTimestamp'
    | 'hasInvalidTimestamp'
    | 'isStale'
    | 'repoTopLevelInvalidOrFuture'
    | 'repoTopLevelStale'
    | 'govFeedInvalidOrFuture'
    | 'govSectionEligibleAsOfficial'
  >
): OfficialEligibilityPolicy {
  const govFeedInvalidOrFuture =
    knowledge.govFeedInvalidOrFuture ?? knowledge.hasFutureTimestamp;
  const govSectionEligibleAsOfficial =
    knowledge.govSectionEligibleAsOfficial ??
    (!knowledge.hasFutureTimestamp && !knowledge.hasInvalidTimestamp && !knowledge.isStale);
  return {
    cacheEligibleAsOfficial: knowledge.cacheEligibleAsOfficial,
    repoTopLevelInvalidOrFuture: knowledge.repoTopLevelInvalidOrFuture ?? false,
    repoTopLevelStale: knowledge.repoTopLevelStale ?? false,
    govFeedInvalidOrFuture,
    govSectionEligibleAsOfficial
  };
}

/**
 * Applies avoided/preferred transit modes, wheelchair/stairs compatibility enforcement,
 * official-source & customary/statutory filtering, scenario relevance prioritization,
 * and Translation Agent handoff boundaries.
 */
export function buildFilteredLocalGuideCandidate(params: {
  destinationId: string;
  knowledge: NormalizedLocalGuideKnowledge | null;
  parsedIntent: ParsedLocalGuideIntent;
  request: AgentRequest;
  avoidTransitModes: string[];
  preferredTransitModes: string[];
  mobilityNeeds: string[];
  dietaryRestrictions: string[];
  nowDate?: Date;
}): {
  result: LocalGuideAgentResult;
  accessibilityStance: AccessibilityStance;
  officialSourcePartial: boolean;
  warnings: AgentWarning[];
} {
  const {
    destinationId,
    knowledge,
    parsedIntent,
    request,
    avoidTransitModes,
    preferredTransitModes,
    mobilityNeeds,
    dietaryRestrictions,
    nowDate = new Date()
  } = params;
  const warnings: AgentWarning[] = [];

  const handoffObj: LocalGuideAgentResult['translationAgentHandoff'] | undefined =
    parsedIntent.translationHandoff.handoffRequired
      ? {
          handoffRequired: true,
          targetLanguage: parsedIntent.translationHandoff.targetLanguage,
          untranslatedText: parsedIntent.translationHandoff.untranslatedText
        }
      : { handoffRequired: false };

  if (!knowledge) {
    return {
      result: {
        destinationId,
        etiquetteAndRules: [],
        tippingNorms: {
          restaurants: UNAVAILABLE_TIPPING_NOTICE,
          taxisAndRides: UNAVAILABLE_TIPPING_NOTICE,
          hotelStaff: UNAVAILABLE_TIPPING_NOTICE
        },
        transitGuidance: {
          passOptions: [],
          generalAdvice: UNAVAILABLE_TRANSIT_NOTICE
        },
        scenarioPhrases: [],
        translationAgentHandoff: handoffObj
      },
      accessibilityStance: 'UNKNOWN',
      officialSourcePartial: parsedIntent.officialSourcesOnlyRequested,
      warnings
    };
  }

  const avoidSet = new Set(avoidTransitModes.map(normalizeTransitMode));
  const preferSet = new Set(preferredTransitModes.map(normalizeTransitMode));
  const requiresStepFree =
    parsedIntent.stairsRestricted ||
    parsedIntent.mobilityFocused ||
    mobilityNeeds.some((m) => /wheelchair|stair|step|mobility|elderly/i.test(m));

  let officialSourcePartial = false;
  const officialPolicy = buildOfficialPolicyFromKnowledge(knowledge);

  // 1. Etiquette filtering (official-sources-only, statutory-only, customary-only, section exclusion)
  let rules = [...knowledge.guide.etiquetteAndRules];
  if (parsedIntent.excludedSections.has('ETIQUETTE') && !parsedIntent.requestedSections.has('ETIQUETTE')) {
    rules = [];
  } else {
    if (parsedIntent.officialSourcesOnlyRequested) {
      const beforeCount = rules.length;
      rules = rules.filter((r) =>
        isApprovedOfficialRule(r, knowledge.ruleSourcesByTopic[r.topic], nowDate, officialPolicy)
      );
      if (rules.length < beforeCount) {
        officialSourcePartial = true;
        warnings.push({
          code: 'OFFICIAL_SOURCE_UNAVAILABLE',
          message: 'Excluded non-official, unverified LIVE_API/mock, stale cache, or un-cited rules because request required information verified exclusively by official sources.',
          affectedField: 'etiquetteAndRules',
          severity: 'WARNING'
        });
      }
    }
    if (parsedIntent.statutoryOnlyRequested) {
      rules = rules.filter((r) => r.ruleType === 'STATUTORY_LAW' || r.ruleType === 'MANDATORY_REGULATION');
    } else if (parsedIntent.customaryOnlyRequested) {
      rules = rules.filter((r) => r.ruleType === 'CUSTOMARY_NORM' || r.ruleType === 'COURTESY_ADVICE');
    }
  }
  rules = sortEtiquetteRules(rules, request, requiresStepFree);

  // 2. Transit Pass filtering (ALL covered modes checked vs avoidSet; wheelchair/stairs; official-only checks)
  let filteredPasses: TransitPassOption[] = [];
  let transitAdvice = knowledge.guide.transitGuidance.generalAdvice;
  let accessibilityStance: AccessibilityStance = 'UNKNOWN';

  const shouldExcludeTransit =
    parsedIntent.excludedSections.has('TRANSIT') && !parsedIntent.requestedSections.has('TRANSIT');

  if (shouldExcludeTransit) {
    filteredPasses = [];
    transitAdvice = 'Transit pass recommendations omitted per traveler request filter.';
  } else {
    const rawPasses = knowledge.guide.transitGuidance.passOptions;
    const excludedPassNames: string[] = [];
    const mobilityExcludedNames: string[] = [];
    let excludedUnofficialPasses = 0;

    for (const pass of rawPasses) {
      if (parsedIntent.officialSourcesOnlyRequested) {
        const passSrc = knowledge.passSourcesByName[pass.passName];
        if (!isApprovedOfficialSectionSource(passSrc, officialPolicy)) {
          excludedUnofficialPasses += 1;
          continue;
        }
      }

      if (doesPassViolateAvoidModes(pass, avoidSet)) {
        excludedPassNames.push(pass.passName);
        continue;
      }

      if (requiresStepFree) {
        const compat = evaluatePassMobility(pass, knowledge.guide.transitGuidance.generalAdvice, true);
        if (compat === 'INCOMPATIBLE') {
          mobilityExcludedNames.push(pass.passName);
          accessibilityStance = 'INCOMPATIBLE_WITH_STAIRS';
          continue;
        }
      }

      filteredPasses.push(pass);
    }

    if (
      excludedUnofficialPasses > 0 ||
      (parsedIntent.officialSourcesOnlyRequested && filteredPasses.length === 0 && !knowledge.hasOfficialSource)
    ) {
      officialSourcePartial = true;
      if (excludedUnofficialPasses > 0) {
        warnings.push({
          code: 'OFFICIAL_SOURCE_UNAVAILABLE',
          message: `Excluded ${excludedUnofficialPasses} transit pass option(s) not backed by a fresh, official verified feed.`,
          affectedField: 'transitGuidance.passOptions',
          severity: 'WARNING'
        });
      }
      if (filteredPasses.length === 0) {
        transitAdvice = 'No official government-verified transit pass options available under official-sources-only restriction.';
      }
    }

    if (excludedPassNames.length > 0) {
      warnings.push({
        code: 'TRANSIT_MODE_FILTERED',
        message: `Excluded transit pass option(s) [${excludedPassNames.join(', ')}] matching avoided transit constraint(s) [${Array.from(avoidSet).join(', ')}].`,
        affectedField: 'transitGuidance.passOptions',
        severity: 'INFO'
      });
    }

    if (mobilityExcludedNames.length > 0) {
      warnings.push({
        code: 'MOBILITY_ACCESSIBILITY_CAVEAT',
        message: `Excluded transit pass option(s) [${mobilityExcludedNames.join(', ')}] incompatible with wheelchair/no-stairs constraints (lifts/step-free access absent or unverified).`,
        affectedField: 'transitGuidance.passOptions',
        severity: 'WARNING'
      });
    }

    if (requiresStepFree) {
      const anyConfirmed =
        filteredPasses.length > 0 &&
        filteredPasses.every(
          (p) => evaluatePassMobility(p, knowledge.guide.transitGuidance.generalAdvice, true) === 'CONFIRMED_ACCESSIBLE'
        );
      if (anyConfirmed) {
        accessibilityStance = 'CONFIRMED_ACCESSIBLE';
      } else if (accessibilityStance !== 'INCOMPATIBLE_WITH_STAIRS') {
        accessibilityStance = 'UNKNOWN';
      }

      if (accessibilityStance !== 'CONFIRMED_ACCESSIBLE') {
        warnings.push({
          code: 'ACCESSIBILITY_STATUS_UNKNOWN',
          message:
            mobilityExcludedNames.length > 0 && filteredPasses.length === 0
              ? 'Wheelchair/step-free transit availability is unconfirmed or incompatible for remaining allowed transit modes.'
              : 'Wheelchair/step-free accessibility status for listed transit passes is UNKNOWN — verify elevator and ramp availability locally before travel.',
          affectedField: 'transitGuidance',
          severity: 'WARNING'
        });
      }
    }

    filteredPasses.sort((a, b) => {
      const aPreferred = a.transportModesCovered.some((m) => preferSet.has(normalizeTransitMode(m))) ? 1 : 0;
      const bPreferred = b.transportModesCovered.some((m) => preferSet.has(normalizeTransitMode(m))) ? 1 : 0;
      if (aPreferred !== bPreferred) return bPreferred - aPreferred;
      return a.fareAmount - b.fareAmount;
    });

    const hasSimulatedPasses = filteredPasses.some(
      (p) => knowledge.passSourcesByName[p.passName] === 'SIMULATED_MOCK'
    );
    const tags: string[] = [];
    if (knowledge.isSimulatedOnly || hasSimulatedPasses) {
      tags.push('SIMULATED_MOCK — verify official local fares');
    }
    if (requiresStepFree && accessibilityStance !== 'CONFIRMED_ACCESSIBLE') {
      tags.push(
        accessibilityStance === 'INCOMPATIBLE_WITH_STAIRS'
          ? 'Accessibility: INCOMPATIBLE/UNKNOWN for wheelchair/stairs restriction'
          : 'Accessibility: UNKNOWN (step-free access not verified)'
      );
    }
    if (knowledge.hasFutureTimestamp) {
      tags.push('FUTURE_TIMESTAMP_DETECTED — treat dates as unverified');
    } else if (knowledge.hasMissingTimestamps || (knowledge.hasInvalidTimestamp && !knowledge.newestVerificationIso)) {
      tags.push('UNVERIFIED_TIMESTAMP — source timestamp invalid/missing; verify locally');
    } else if (knowledge.newestVerificationIso) {
      tags.push(
        `Source verified: ${knowledge.newestVerificationIso}${knowledge.isStale ? ' — STALE DATA WARNING' : ''}`
      );
    }

    const suffix = tags.length > 0 ? ` [${tags.join(' | ')}]` : '';
    if (!(parsedIntent.officialSourcesOnlyRequested && filteredPasses.length === 0 && !knowledge.hasOfficialSource)) {
      if (filteredPasses.length === 0 && rawPasses.length > 0) {
        transitAdvice = `No curated transit passes meet current mode/accessibility constraints (avoided: ${Array.from(avoidSet).join(', ') || 'none'}). ${transitAdvice}${suffix}`;
      } else if (avoidSet.size > 0) {
        transitAdvice = `${transitAdvice} (Excluded avoided modes: ${Array.from(avoidSet).join(', ')}).${suffix}`;
      } else {
        transitAdvice = `${transitAdvice}${suffix}`;
      }
    }
  }

  // 3. Tipping Norms (per-key official-source & section exclusion consistency)
  let tippingNorms = { ...knowledge.guide.tippingNorms };
  if (parsedIntent.excludedSections.has('TIPPING') && !parsedIntent.requestedSections.has('TIPPING')) {
    tippingNorms = {
      restaurants: 'Omitted per traveler request focus.',
      taxisAndRides: 'Omitted per traveler request focus.',
      hotelStaff: 'Omitted per traveler request focus.'
    };
  } else if (parsedIntent.officialSourcesOnlyRequested) {
    const tippingKeys: Array<keyof LocalGuideAgentResult['tippingNorms']> = [
      'restaurants',
      'taxisAndRides',
      'hotelStaff'
    ];
    let removedAnyTipping = false;
    for (const k of tippingKeys) {
      const kSrc = knowledge.tippingSourceTypes[k] ?? knowledge.tippingSourceType;
      if (!isApprovedOfficialSectionSource(kSrc, officialPolicy)) {
        if (!tippingNorms[k].startsWith('Unavailable')) {
          removedAnyTipping = true;
        }
        tippingNorms[k] = UNAVAILABLE_TIPPING_NOTICE;
      }
    }
    if (removedAnyTipping || !isApprovedOfficialSectionSource(knowledge.tippingSourceType, officialPolicy)) {
      officialSourcePartial = true;
      warnings.push({
        code: 'OFFICIAL_SOURCE_UNAVAILABLE',
        message: `Unverified/stale tipping guidance omitted because source is not fresh verified official government data.`,
        affectedField: 'tippingNorms',
        severity: 'WARNING'
      });
    }
  }

  if (
    avoidSet.has('CAB') &&
    !tippingNorms.taxisAndRides.startsWith('Omitted') &&
    !tippingNorms.taxisAndRides.startsWith('Unavailable')
  ) {
    tippingNorms.taxisAndRides = `${tippingNorms.taxisAndRides} (Note: cabs/taxis excluded from preferred transit plan per constraint).`;
  }

  // 4. Scenario Phrases
  let phrases = [...knowledge.guide.scenarioPhrases];
  if (parsedIntent.excludedSections.has('PHRASES') && !parsedIntent.requestedSections.has('PHRASES')) {
    phrases = [];
  } else if (
    parsedIntent.officialSourcesOnlyRequested &&
    !isApprovedOfficialSectionSource(knowledge.phrasesSourceType, officialPolicy)
  ) {
    officialSourcePartial = true;
    phrases = [];
  } else if (parsedIntent.translationHandoff.handoffRequired) {
    const unsupportedLang = parsedIntent.translationHandoff.targetLanguage?.toLowerCase();
    const supportedLangs = SUPPORTED_LANGUAGE_BY_DESTINATION[destinationId] ?? [];
    if (
      !parsedIntent.requestedSections.has('PHRASES') ||
      (unsupportedLang && unsupportedLang !== 'english' && !supportedLangs.includes(unsupportedLang))
    ) {
      phrases = [];
    }
  }

  if (phrases.length > 0) {
    const prioritizeVeg = dietaryRestrictions.length > 0 || parsedIntent.dietaryFocused;
    const prioritizeMobility = requiresStepFree;
    phrases.sort((a, b) => {
      const score = (p: typeof a) => {
        let s = 0;
        if (prioritizeVeg && /veg|dietary|food|allergy|fish|shrimp/i.test(`${p.scenario} ${p.englishMeaning}`)) s += 2;
        if (prioritizeMobility && /wheelchair|lift|elevator|accessible|step/i.test(`${p.scenario} ${p.englishMeaning}`)) s += 2;
        return s;
      };
      return score(b) - score(a);
    });
  }

  return {
    result: {
      destinationId,
      etiquetteAndRules: rules,
      tippingNorms,
      transitGuidance: {
        passOptions: filteredPasses,
        generalAdvice: transitAdvice
      },
      scenarioPhrases: phrases,
      translationAgentHandoff: handoffObj
    },
    accessibilityStance,
    officialSourcePartial,
    warnings
  };
}
