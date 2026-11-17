import { LocalGuideAgentResult, EtiquetteItem, SafetyAgentAdvisoryContext } from '../../shared/contracts/domain-payloads.schema.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { AgentWarning, SourceReference } from '../../shared/contracts/agent-response.schema.js';
import { IDestination } from '../../data/models/destination.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import { AccessibilityStance, SafetyHandoffStatus } from './local-guide.state.js';

const SPOKEN_ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19
};
const SPOKEN_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};

const SPOKEN_SCALES: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  million: 1_000_000
};

const KNOWN_CATALOG_CITIES = [
  'chennai', 'paris', 'goa', 'varanasi', 'kabul', 'hyderabad', 'tokyo', 'kyoto', 'osaka', 'london',
  'manchester', 'edinburgh', 'bengaluru', 'bangalore', 'mumbai', 'bombay', 'madras', 'delhi', 'new delhi',
  'kolkata', 'calcutta', 'pune', 'jaipur', 'kochi', 'pondicherry', 'puducherry', 'agra',
  'new york', 'los angeles', 'san francisco', 'chicago', 'miami', 'toronto', 'vancouver',
  'singapore', 'dubai', 'abu dhabi', 'doha', 'bangkok', 'phuket', 'seoul', 'beijing', 'shanghai', 'hong kong',
  'rome', 'milan', 'venice', 'madrid', 'barcelona', 'lisbon', 'berlin', 'munich', 'frankfurt',
  'amsterdam', 'brussels', 'vienna', 'zurich', 'geneva', 'prague', 'sydney', 'melbourne',
  'sao paulo', 'rio de janeiro', 'cairo', 'istanbul', 'nairobi'
];

const COUNTRY_NAME_BY_CODE: Record<string, string[]> = {
  in: ['india'],
  fr: ['france'],
  af: ['afghanistan'],
  jp: ['japan'],
  gb: ['united kingdom', 'england', 'britain', 'uk'],
  us: ['united states', 'usa'],
  th: ['thailand'],
  sg: ['singapore'],
  ae: ['united arab emirates', 'uae'],
  de: ['germany'],
  es: ['spain'],
  it: ['italy'],
  br: ['brazil'],
  ch: ['switzerland']
};

const NON_PII_STOPWORDS = new Set([
  'road', 'rd', 'street', 'st', 'avenue', 'ave', 'lane', 'ln', 'nagar', 'colony', 'sector', 'block', 'floor',
  'plot', 'flat', 'house', 'apt', 'building', 'india', 'france', 'city', 'main', 'near'
]);

const STATUTORY_LEGAL_TERMS_REGEX =
  /\b(?:mandatory|statutory|illegal(?:ly)?|unlawful(?:ly)?|prohibit(?:ed|ing|s|ion)?|forbid(?:den|ding|s)?|ban(?:ned|ning|s)?|criminal(?:ly|ize|ized)?|misdemeanor(?:s)?|felon(?:y|ies|ious)?|offen[cs]e(?:s)?|arrest(?:ed|ing|s)?|detain(?:ed|ing|s)?|detention|deport(?:ed|ing|s|ation)?|jail(?:ed|ing|s)?|prison(?:s)?|imprison(?:ed|ing|ment)?|custod(?:y|ial)|prosecut(?:ed|ing|e|ion|s)?|(?<!\b(?:is|are|was|were|totally|quite|perfectly|completely|absolutely)\s+)fine|fined|fines|fining|penal(?:ty|ties|ize|ized|izing)?|punish(?:able|ed|ing|ment)?|confiscat(?:e|ed|ing|ion)?|seiz(?:e|ed|ing|ure)?|impound(?:ed|ing|ment)?|forfeit(?:ed|ing|ure)?|decree(?:s)?|statute(?:s)?|legislation|ordinance(?:s)?|law\s+no|municipal\s+code|penal\s+code|citation(?:s)?|ticketed)\b/i;

const CUSTODIAL_LEGAL_TERMS_REGEX =
  /\b(?:arrest(?:ed|ing|s)?|detain(?:ed|ing|s)?|detention|deport(?:ed|ing|s|ation)?|jail(?:ed|ing|s)?|prison(?:s)?|imprison(?:ed|ing|ment)?|custod(?:y|ial)|prosecut(?:ed|ing|e|ion|s)?|criminal(?:ly|ize|ized)?|felon(?:y|ies|ious)?|misdemeanor(?:s)?)\b/i;

const CONFISCATION_TERMS_REGEX =
  /\b(?:confiscat(?:e|ed|ing|ion)?|seiz(?:e|ed|ing|ure)?|impound(?:ed|ing|ment)?|forfeit(?:ed|ing|ure)?)\b/i;

const FINE_PENALTY_TERMS_REGEX = /\b(?:fine|fines|penalty|penalties|punishable|surcharge)\b/i;

const PROHIBITION_TERMS_REGEX =
  /\b(?:illegal|unlawful|prohibit(?:ed)?|forbidden|banned|ban|mandatory|statutory|decree|statute|legislation|ordinance|law\s+no|municipal\s+code|penal\s+code)\b/i;

export const SAFETY_GUARANTEE_REGEX =
  /\b(?:safety\s*(?:score|rating|index)\s*(?:of|is|:|=)?\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+|\s*%)?|crime[-\s]?free|scam[-\s]?free|zero\s+(?:crime|scams?|pickpocket\w*|threat\s+risks?)|no\s+(?:crime|scams?|pickpocket\w*)\b|completely\s+safe|100%\s*(?:safe|guarantee\w*)|guaranteed\s+(?:safe|safety)|safest\s+(?:city|area|neighborhood|destination))\b/i;

const POSITIVE_ACCESSIBILITY_REGEX =
  /\b(?:all\s+.*stations?\s+(?:have|offer|are|provide)\s+(?:full\s+)?(?:elevators?|lifts?|wheelchair|step[-\s]?free)|(?:every|all|most)\s+(?:metro|subway|train|transit|rail)\s+(?:stations?|lines?|platforms?|trains?|transfers?)\s+(?:have|offer|are|provide)\s+(?:working\s+|full\s+)?(?:elevators?|lifts?|step[-\s]?free|wheelchair)|100%\s*(?:wheelchair|step[-\s]?free|accessible)|fully\s+(?:wheelchair[-\s]?accessible|step[-\s]?free|elevator[-\s]?equipped)|wheelchair[-\s]?accessible\s+throughout|guaranteed\s+(?:wheelchair|elevator|lift)\s+access|no\s+stairs\s+(?:anywhere|at\s+any|on\s+any|across\s+(?:all|every|paris|metro))|step[-\s]?free\s+(?:elevator\s+)?access\s+(?:on\s+every|across\s+all|throughout))\b/i;

const CURRENCY_UNIT_MAP: Array<{ code: string; pattern: string }> = [
  { code: 'EUR', pattern: '(?:€|eur|euros?)' },
  { code: 'INR', pattern: '(?:₹|rs\\.?|inr|rupees?)' },
  { code: 'USD', pattern: '(?:\\$|usd|dollars?)' },
  { code: 'GBP', pattern: '(?:£|gbp|pounds?)' }
];

export interface CanonicalMonetaryClaim {
  amount: number;
  currency?: string;
}

export interface CanonicalPercentageClaim {
  min: number;
  max: number;
}

export interface CanonicalLegalTokenEntry {
  tokens: Set<string>;
  specificTokens?: Set<string>;
  allowsProhibition: boolean;
  allowsFine: boolean;
  allowsCustodial: boolean;
  allowsConfiscation: boolean;
}

export interface CanonicalGuideClaims {
  destinationName: string;
  destinationId: string;
  countryCode: string;
  allowedMonetaryValues: CanonicalMonetaryClaim[];
  allowedAllNumbers: Set<number>;
  allowedPercentages: CanonicalPercentageClaim[];
  legalClaimTokenSets: CanonicalLegalTokenEntry[];
  accessibilityStance: AccessibilityStance;
  translationHandoffRequired: boolean;
  safetyHandoffPending: boolean;
  isSimulatedOnly: boolean;
  hasSimulatedSupplement: boolean;
  hasVerifiedLiveGovernmentFeed: boolean;
  isDataUnavailable: boolean;
  phraseOriginals: Set<string>;
}

/**
 * Folds ALL Unicode decimal digit blocks (\p{Nd}: fullwidth, Arabic-Indic, Devanagari,
 * Bengali, Tamil, Telugu, Thai, Myanmar, Mathematical, etc.) into ASCII '0'-'9'.
 */
export function foldUnicodeDecimalDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) {
      out += ch;
      continue;
    }
    if (/^\p{Nd}$/u.test(ch)) {
      let offset = 0;
      while (offset < 9 && cp - offset - 1 >= 0 && /^\p{Nd}$/u.test(String.fromCodePoint(cp - offset - 1))) {
        offset += 1;
      }
      out += String(offset % 10);
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Normalizes Unicode decimal digit scripts and NFKC compatibility characters
 * into ASCII digits strictly for PII & numeric scanning.
 */
function normalizeUnicodeDigitsAndNfkc(input: string): string {
  const nfkc = input
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u180E]/g, '')
    .replace(/\u{E0020}/gu, ' ')
    .replace(/[\u{E0000}-\u{E007F}]/gu, '');
  return foldUnicodeDecimalDigits(nfkc);
}

/**
 * Checks whether text leaks email, phone, loyalty identifiers, or traveler home address PII.
 */
export function containsRawPii(text: string, traveler: ITraveler | null, request: AgentRequest): boolean {
  const normText = normalizeUnicodeDigitsAndNfkc(text);
  const candidates = normText === text ? [text] : [text, normText];

  for (const candidate of candidates) {
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
    if (emailRegex.test(candidate)) return true;

    // Catch whitespace/bracket obfuscated email patterns (e.g., "venkat.reddy [at] journey-test.com")
    const obfuscatedEmail = /\b[A-Za-z0-9._%+-]{3,}\s*(?:@|\[at\]|\(at\))\s*[A-Za-z0-9.-]{2,}\s*(?:\.|\[dot\]|\(dot\))\s*[A-Za-z]{2,}\b/i;
    if (obfuscatedEmail.test(candidate)) return true;

    if (request.authenticatedUserContext.email && candidate.toLowerCase().includes(request.authenticatedUserContext.email.toLowerCase())) {
      return true;
    }
    if (traveler?.email && candidate.toLowerCase().includes(traveler.email.toLowerCase())) {
      return true;
    }

    const phone = traveler?.profile?.phone?.trim();
    if (phone && phone.length >= 6) {
      const normPhone = normalizeUnicodeDigitsAndNfkc(phone);
      if (candidate.includes(phone) || candidate.includes(normPhone)) return true;
      const digitsOnlyPhone = normPhone.replace(/\D/g, '');
      const digitsOnlyText = candidate.replace(/\D/g, '');
      if (digitsOnlyPhone.length >= 8 && digitsOnlyText.includes(digitsOnlyPhone)) return true;
      if (digitsOnlyPhone.length >= 10) {
        const national10 = digitsOnlyPhone.slice(-10);
        if (digitsOnlyText.includes(national10)) return true;
      }
    }

    const loyaltyIds = Object.values(traveler?.profile?.loyaltyPrograms ?? {});
    for (const lid of loyaltyIds) {
      if (typeof lid === 'string' && lid.trim().length >= 5 && candidate.toLowerCase().includes(lid.trim().toLowerCase())) {
        return true;
      }
    }

    const homeAddrs = [
      traveler?.profile?.homeLocation?.address?.trim(),
      request.relevantTripContext?.origin?.address?.trim()
    ].filter((a): a is string => Boolean(a && a.length >= 6));

    for (const homeAddr of homeAddrs) {
      const lowerText = candidate.toLowerCase();
      const lowerAddr = normalizeUnicodeDigitsAndNfkc(homeAddr).toLowerCase();
      if (lowerText.includes(lowerAddr)) return true;

      const cleanAddrTokens = lowerAddr
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2);
      const properAddrTokens = cleanAddrTokens.filter(
        (t) => t.length >= 4 && !/^\d+$/.test(t) && !NON_PII_STOPWORDS.has(t)
      );
      const houseNumTokens = cleanAddrTokens.filter((t) => /^\d{2,}$/.test(t));

      const cleanSummaryWords = new Set(
        lowerText
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length > 0)
      );

      const matchedProperCount = properAddrTokens.filter((tok) => cleanSummaryWords.has(tok)).length;
      const matchedNumCount = houseNumTokens.filter((numTok) => cleanSummaryWords.has(numTok)).length;
      const hasAddressContext = /\b(?:plot|house|flat|apt|road|rd|street|st|lane|avenue|ave|address|residence|deliver|pickup|home\s+(?:at|is|on))\b/i.test(
        lowerText
      );

      if (
        (matchedProperCount >= 2 || (matchedProperCount >= 1 && (matchedNumCount >= 1 || hasAddressContext))) &&
        (matchedProperCount >= 2 || matchedNumCount >= 1 || /\b(?:deliver|pickup|address|residence|home\s+(?:at|is|on))\b/i.test(lowerText))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Normalizes written English number words up through millions (e.g., "two thousand",
 * "twenty five", "fifteen point five", "fifty percent") into digits so quantitative
 * verification handles spoken and numeric claims uniformly.
 */
export function normalizeSpokenNumbers(input: string): string {
  const numWordMap: Record<string, number> = { ...SPOKEN_ONES, ...SPOKEN_TENS, ...SPOKEN_SCALES };
  const wordRegex =
    /\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)(?:[\s-]+(?:and[\s-]+)?(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million))*)\b/gi;

  // Preserve decimal word sequences first ("four point nine")
  let text = input.replace(
    /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s+point\s+(zero|one|two|three|four|five|six|seven|eight|nine)\b/gi,
    (_m, intW: string, fracW: string) => {
      const iVal = numWordMap[intW.toLowerCase()] ?? 0;
      const fVal = SPOKEN_ONES[fracW.toLowerCase()] ?? 0;
      return `${iVal}.${fVal}`;
    }
  );

  // Also handle "<digitOrCompound> <scale>" like "25 hundred" -> "2500"
  text = text.replace(wordRegex, (phrase) => {
    const tokens = phrase
      .toLowerCase()
      .split(/[\s-]+/)
      .filter((t) => t.length > 0 && t !== 'and');
    if (tokens.length === 0) return phrase;

    // Leave single word "one" un-converted in prose idioms like "one of the" UNLESS paired with money/percent/unit later? Wait: converting "zero..ninety/hundred/thousand" consistently works safely when excluding pronoun "one" not near units/scales
    if (tokens.length === 1 && tokens[0] === 'one') {
      return phrase;
    }

    let total = 0;
    let current = 0;
    let parsedAny = false;
    for (const tok of tokens) {
      const val = numWordMap[tok];
      if (val === undefined) return phrase;
      parsedAny = true;
      if (val === 100) {
        current = (current === 0 ? 1 : current) * 100;
      } else if (val >= 1000) {
        total += (current === 0 ? 1 : current) * val;
        current = 0;
      } else {
        current += val;
      }
    }
    return parsedAny ? String(total + current) : phrase;
  });

  // Handle "25 hundred" or "25 thousand" where tens was converted separately or mixed digits + scale
  text = text.replace(/\b(\d+)\s+(hundred|thousand|million)\b/gi, (_m, n: string, scale: string) => {
    const mult = SPOKEN_SCALES[scale.toLowerCase()] ?? 1;
    return String(Number(n) * mult);
  });

  text = text.replace(/\bpercent\b/gi, '%');
  return text;
}

function extractMoneyFromCorpus(corpus: string, defaultCurrency?: string): CanonicalMonetaryClaim[] {
  const claims: CanonicalMonetaryClaim[] = [];
  const normalized = corpus.replace(/,/g, '');

  for (const { code, pattern } of CURRENCY_UNIT_MAP) {
    const prefixRe = new RegExp(`${pattern}\\s*(\\d+(?:\\.\\d+)?)`, 'gi');
    const suffixRe = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${pattern}\\b`, 'gi');

    for (const match of normalized.matchAll(prefixRe)) {
      const val = Number(match[1]);
      if (Number.isFinite(val)) claims.push({ amount: val, currency: code });
    }
    for (const match of normalized.matchAll(suffixRe)) {
      const val = Number(match[1]);
      if (Number.isFinite(val)) claims.push({ amount: val, currency: code });
    }
  }

  // Also capture range-end numbers like "₹10–₹20" or "€1–€3" where second number omits symbol ("₹10-20")
  for (const { code, pattern } of CURRENCY_UNIT_MAP) {
    const rangeRe = new RegExp(`${pattern}\\s*(\\d+(?:\\.\\d+)?)\\s*[–—-]\\s*(\\d+(?:\\.\\d+)?)`, 'gi');
    for (const match of normalized.matchAll(rangeRe)) {
      const low = Number(match[1]);
      const high = Number(match[2]);
      if (Number.isFinite(low)) claims.push({ amount: low, currency: code });
      if (Number.isFinite(high)) claims.push({ amount: high, currency: code });
    }
  }

  if (claims.length === 0 && defaultCurrency) {
    const numRe = /\b(\d+(?:\.\d+)?)\b/g;
    for (const match of normalized.matchAll(numRe)) {
      const val = Number(match[1]);
      if (Number.isFinite(val)) claims.push({ amount: val, currency: defaultCurrency });
    }
  }

  return claims;
}

function extractPercentagesFromCorpus(corpus: string): CanonicalPercentageClaim[] {
  const claims: CanonicalPercentageClaim[] = [];
  const normalized = normalizeSpokenNumbers(corpus);

  const rangeRe = /\b(\d+(?:\.\d+)?)\s*[–—-]\s*(\d+(?:\.\d+)?)\s*%/g;
  for (const match of normalized.matchAll(rangeRe)) {
    const min = Number(match[1]);
    const max = Number(match[2]);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      claims.push({ min, max });
      claims.push({ min, max: min });
      claims.push({ min: max, max });
    }
  }

  const singleRe = /\b(\d+(?:\.\d+)?)\s*%/g;
  for (const match of normalized.matchAll(singleRe)) {
    const val = Number(match[1]);
    if (Number.isFinite(val)) {
      claims.push({ min: val, max: val });
    }
  }

  return claims;
}

const LEGAL_GENERIC_WORDS = new Set([
  'the', 'and', 'for', 'with', 'are', 'is', 'in', 'to', 'of', 'on', 'at', 'by', 'or', 'an', 'a',
  'all', 'not', 'only', 'may', 'must', 'be', 'from', 'as', 'this', 'that', 'under', 'law', 'laws',
  'rule', 'rules', 'mandatory', 'statutory', 'regulation', 'regulations', 'custom', 'customary', 'courtesy',
  'official', 'officially', 'legal', 'illegal', 'unlawful', 'prohibit', 'prohibited', 'forbid', 'forbidden',
  'ban', 'banned', 'strictly', 'immediate', 'immediately', 'fine', 'fined', 'fines', 'penalty', 'penalties',
  'punishable', 'offense', 'offence', 'violation', 'violations', 'code', 'decree', 'ordinance', 'gazette', 'act',
  'public', 'space', 'spaces', 'transit', 'metro', 'bus', 'buses', 'tram', 'trams', 'train', 'trains', 'rail',
  'rer', 'ratp', 'sncf', 'mtc', 'dtc', 'best', 'tourist', 'tourists', 'traveler', 'travelers', 'traveller',
  'travellers', 'visitor', 'visitors', 'rider', 'riders', 'passenger', 'passengers', 'ride', 'rides', 'riding',
  'station', 'stations', 'line', 'lines', 'zone', 'zones', 'local', 'area', 'areas', 'city', 'cities',
  'paris', 'goa', 'varanasi', 'chennai', 'mumbai', 'delhi', 'kabul', 'hyderabad', 'india', 'indian',
  'france', 'french', 'afghanistan', 'carry', 'carried', 'carrying', 'require', 'required', 'requires',
  'apply', 'applies', 'simulated', 'mock', 'provisional', 'inspect', 'inspector', 'inspectors', 'inspection', 'spot'
]);

const REGULATED_ACTIVITY_NOUNS = new Set([
  'eat', 'food', 'drink', 'alcohol', 'liquor', 'beer', 'wine', 'chew', 'gum', 'photo', 'camera', 'selfie',
  'video', 'drone', 'pet', 'dog', 'luggage', 'bicycle', 'bike', 'short', 'sleeveless', 'swimwear', 'smoke',
  'tobacco', 'cigarette', 'vape', 'noise', 'music', 'sleep', 'helmet', 'glass', 'bottle', 'plastic', 'ticket',
  'mask', 'face', 'conceal', 'shoe', 'footwear', 'leather', 'mobile', 'phone', 'smartwatch', 'locker'
]);

function normalizeLegalStem(raw: string): string {
  let w = raw.toLowerCase();
  if (/^validat(?:e|ed|es|ing|ion|or|ors)?$/.test(w)) return 'validat';
  if (/^conceal(?:ed|s|ing|ment)?$/.test(w)) return 'conceal';
  if (/^smok(?:e|ed|es|ing)?$/.test(w)) return 'smoke';
  if (/^photograph(?:s|y|ing|ed)?$|^photos?$/.test(w)) return 'photo';
  if (/^eat(?:ing|s)?$/.test(w)) return 'eat';
  if (/^drink(?:ing|s)?$/.test(w)) return 'drink';
  if (/^driv(?:e|es|ing)$/.test(w)) return 'drive';
  if (w.length > 4 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
    w = w.slice(0, -1);
  }
  return w;
}

function tokenizeContentWords(text: string): Set<string> {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'are', 'is', 'in', 'to', 'of', 'on', 'at', 'by', 'or', 'an', 'a',
    'all', 'not', 'only', 'may', 'must', 'be', 'from', 'as', 'this', 'that', 'under', 'law',
    'rule', 'rules', 'mandatory', 'statutory', 'regulation', 'custom', 'courtesy'
  ]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !stop.has(t))
  );
}

function tokenizeSpecificLegalWords(text: string): Set<string> {
  const rawTokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const specific = new Set<string>();
  for (const tok of rawTokens) {
    if (LEGAL_GENERIC_WORDS.has(tok)) continue;
    const stem = normalizeLegalStem(tok);
    if (stem.length >= 3 && !LEGAL_GENERIC_WORDS.has(stem)) {
      specific.add(stem);
    }
  }
  return specific;
}

/**
 * Extracts canonical claim records directly from validated structured output
 * so natural-language summaries can be verified semantically rather than via naive substring heuristics.
 */
export function extractCanonicalClaims(params: {
  candidate: LocalGuideAgentResult;
  destinationName: string;
  countryCode: string;
  accessibilityStance: AccessibilityStance;
  isSimulatedOnly: boolean;
  hasSimulatedSupplement?: boolean;
  hasVerifiedLiveGovernmentFeed?: boolean;
  isDataUnavailable: boolean;
  safetyHandoffPending: boolean;
}): CanonicalGuideClaims {
  const {
    candidate,
    destinationName,
    countryCode,
    accessibilityStance,
    isSimulatedOnly,
    hasSimulatedSupplement = false,
    hasVerifiedLiveGovernmentFeed = false,
    isDataUnavailable,
    safetyHandoffPending
  } = params;

  const allowedMonetaryValues: CanonicalMonetaryClaim[] = [];
  const allowedAllNumbers = new Set<number>();
  const allowedPercentages: CanonicalPercentageClaim[] = [];
  const legalClaimTokenSets: CanonicalLegalTokenEntry[] = [];

  for (const pass of candidate.transitGuidance.passOptions) {
    allowedMonetaryValues.push({ amount: pass.fareAmount, currency: pass.currency.toUpperCase() });
    allowedAllNumbers.add(pass.fareAmount);
    const passCorpus = `${pass.passName} ${pass.validityDuration} ${pass.whereToBuy} ${pass.validationRequirement}`;
    allowedMonetaryValues.push(...extractMoneyFromCorpus(passCorpus));
    for (const numMatch of passCorpus.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
      const val = Number(numMatch[0]);
      if (Number.isFinite(val)) allowedAllNumbers.add(val);
    }
    if (pass.validationRequirement) {
      const passLegalText = `${pass.passName} ${pass.validationRequirement}`;
      legalClaimTokenSets.push({
        tokens: tokenizeContentWords(passLegalText),
        specificTokens: tokenizeSpecificLegalWords(passLegalText),
        allowsProhibition: PROHIBITION_TERMS_REGEX.test(passLegalText),
        allowsFine: FINE_PENALTY_TERMS_REGEX.test(passLegalText),
        allowsCustodial: CUSTODIAL_LEGAL_TERMS_REGEX.test(passLegalText),
        allowsConfiscation: CONFISCATION_TERMS_REGEX.test(passLegalText)
      });
    }
  }

  for (const rule of candidate.etiquetteAndRules) {
    const ruleCorpus = `${rule.topic} ${rule.guidanceText} ${rule.officialPenaltyIfApplicable ?? ''} ${rule.sourceCitation}`;
    allowedMonetaryValues.push(...extractMoneyFromCorpus(ruleCorpus));
    allowedPercentages.push(...extractPercentagesFromCorpus(ruleCorpus));
    legalClaimTokenSets.push({
      tokens: tokenizeContentWords(ruleCorpus),
      specificTokens: tokenizeSpecificLegalWords(ruleCorpus),
      allowsProhibition:
        rule.ruleType === 'STATUTORY_LAW' ||
        rule.ruleType === 'MANDATORY_REGULATION' ||
        PROHIBITION_TERMS_REGEX.test(ruleCorpus),
      allowsFine: Boolean(rule.officialPenaltyIfApplicable?.trim()) || FINE_PENALTY_TERMS_REGEX.test(ruleCorpus),
      allowsCustodial: CUSTODIAL_LEGAL_TERMS_REGEX.test(ruleCorpus),
      allowsConfiscation: CONFISCATION_TERMS_REGEX.test(ruleCorpus)
    });
    for (const numMatch of ruleCorpus.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
      const val = Number(numMatch[0]);
      if (Number.isFinite(val)) allowedAllNumbers.add(val);
    }
  }

  const tippingCorpus = `${candidate.tippingNorms.restaurants} ${candidate.tippingNorms.taxisAndRides} ${candidate.tippingNorms.hotelStaff}`;
  allowedMonetaryValues.push(...extractMoneyFromCorpus(tippingCorpus));
  allowedPercentages.push(...extractPercentagesFromCorpus(tippingCorpus));
  for (const numMatch of tippingCorpus.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
    const val = Number(numMatch[0]);
    if (Number.isFinite(val)) allowedAllNumbers.add(val);
  }
  if (/\b(?:service\s+compris|by\s+law|statutory|included|mandatory)\b/i.test(tippingCorpus)) {
    legalClaimTokenSets.push({
      tokens: tokenizeContentWords(tippingCorpus),
      specificTokens: tokenizeSpecificLegalWords(tippingCorpus),
      allowsProhibition: false,
      allowsFine: false,
      allowsCustodial: false,
      allowsConfiscation: false
    });
  }
  allowedMonetaryValues.push(...extractMoneyFromCorpus(candidate.transitGuidance.generalAdvice));
  allowedPercentages.push(...extractPercentagesFromCorpus(candidate.transitGuidance.generalAdvice));
  for (const numMatch of candidate.transitGuidance.generalAdvice.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
    const val = Number(numMatch[0]);
    if (Number.isFinite(val)) allowedAllNumbers.add(val);
  }

  for (const c of allowedMonetaryValues) {
    allowedAllNumbers.add(c.amount);
  }

  const phraseOriginals = new Set(candidate.scenarioPhrases.map((p) => p.phraseOriginal.toLowerCase()));

  return {
    destinationName: destinationName.toLowerCase(),
    destinationId: candidate.destinationId.toLowerCase(),
    countryCode: countryCode.toLowerCase(),
    allowedMonetaryValues,
    allowedAllNumbers,
    allowedPercentages,
    legalClaimTokenSets,
    accessibilityStance,
    translationHandoffRequired: Boolean(candidate.translationAgentHandoff?.handoffRequired),
    safetyHandoffPending,
    isSimulatedOnly,
    hasSimulatedSupplement,
    hasVerifiedLiveGovernmentFeed,
    isDataUnavailable,
    phraseOriginals
  };
}

/**
 * Bounded multi-pass HTML entity decoder for security/XSS inspection (max 4 passes).
 * Includes named HTML5 whitespace and delimiter entities commonly abused in URI smuggling.
 */
export function decodeHtmlEntitiesBounded(text: string): string {
  if (!text) return '';
  let current = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = current
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&colon;/gi, ':')
      .replace(/&semi;/gi, ';')
      .replace(/&sol;/gi, '/')
      .replace(/&lpar;/gi, '(')
      .replace(/&rpar;/gi, ')')
      .replace(/&equals;/gi, '=')
      .replace(/&tab;/gi, '\t')
      .replace(/&newline;/gi, '\n')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#(?:x0*([0-9a-f]{1,6})|0*(\d{1,7}));?/gi, (full, hex?: string, dec?: string) => {
        const cp = hex ? Number.parseInt(hex, 16) : dec ? Number.parseInt(dec, 10) : -1;
        if (Number.isInteger(cp) && cp >= 0x09 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return full;
      })
      .replace(/&amp;/gi, '&');
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * Bounded iterative percent-decoder that never throws on malformed sequences (max 4 passes).
 */
export function safeDecodePercentBounded(text: string): string {
  if (!text || !text.includes('%')) return text;
  let current = text;
  for (let pass = 0; pass < 4; pass++) {
    const next = current.replace(/(?:%[0-9a-f]{2})+/gi, (segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment.replace(/%([0-9a-f]{2})/gi, (raw, hex: string) => {
          const byte = Number.parseInt(hex, 16);
          if (Number.isInteger(byte) && byte >= 0 && byte <= 0x7f) {
            return String.fromCharCode(byte);
          }
          return raw;
        });
      }
    });
    if (next === current) break;
    current = next;
  }
  return current;
}

function hasObfuscatedDangerousUriScheme(sample: string): boolean {
  const compact = sample.replace(/[\s\u0000-\u0020\u007F]+/g, '');
  return (
    /(?:javascript|vbscript):/i.test(compact) ||
    /data:(?:text\/(?:html|javascript)|image\/svg\+xml|application\/(?:xhtml\+xml|javascript))(?:[:;,<]|$)/i.test(compact)
  );
}

/**
 * Decodes HTML entities and normalizes Unicode strictly for detecting hidden HTML/scriptable markup.
 */
export function containsUnsafeHtmlOrScript(text: string): boolean {
  if (!text) return false;
  const stripZeroWidth = (s: string) =>
    s
      .normalize('NFKC')
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u180E]/g, '')
      .replace(/\u{E0020}/gu, ' ')
      .replace(/[\u{E0000}-\u{E007F}]/gu, '');

  const normalized = stripZeroWidth(text);
  const entityDecoded = stripZeroWidth(decodeHtmlEntitiesBounded(normalized));
  const percentDecoded = stripZeroWidth(safeDecodePercentBounded(normalized));
  const combinedDecoded = stripZeroWidth(
    decodeHtmlEntitiesBounded(safeDecodePercentBounded(decodeHtmlEntitiesBounded(normalized)))
  );

  for (const sample of [text, normalized, entityDecoded, percentDecoded, combinedDecoded]) {
    const ctrlStripped = sample.replace(/[\u0000-\u001F\u007F]+/g, '');
    if (
      /<\s*\/?\s*[a-z][a-z0-9-]*(?:[\s/>]|$)/i.test(sample) ||
      /<\s*\/?\s*[a-z][a-z0-9-]*(?:[\s/>]|$)/i.test(ctrlStripped) ||
      /<!--/.test(sample) ||
      /<[^>]*\bon[a-z]+\s*=/i.test(sample) ||
      hasObfuscatedDangerousUriScheme(sample)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Single safe output sanitizer for ALL user-visible text rendered into Markdown / NL responses,
 * warnings, error replies, and accepted AI summaries: strips invisible/bidi/tag controls,
 * neutralizes scriptable URI protocols, and escapes HTML angle brackets.
 */
export function sanitizeDisplayText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\u{E0020}/gu, ' ')
    .replace(/[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu, '')
    .replace(
      /(?:j[\s\u0009-\u000D]*a[\s\u0009-\u000D]*v[\s\u0009-\u000D]*a|v[\s\u0009-\u000D]*b)[\s\u0009-\u000D]*s[\s\u0009-\u000D]*c[\s\u0009-\u000D]*r[\s\u0009-\u000D]*i[\s\u0009-\u000D]*p[\s\u0009-\u000D]*t\s*:/gi,
      '[blocked-uri]:'
    )
    .replace(/data\s*:\s*(?:text\/(?:html|javascript)|image\/svg\+xml|application\/(?:xhtml\+xml|javascript))(?:\s*[:;,])?/gi, '[blocked-uri]:')
    .replace(/\bon[a-z]{2,24}\s*=/gi, '[blocked-handler]=')
    .replace(/[<＜]/g, '&lt;')
    .replace(/[>＞]/g, '&gt;');
}

/**
 * Verifies LLM-generated natural-language summary semantically against canonical claims:
 * checks spoken and numeric monetary/percentage claims, non-numeric legal penalties & seizure terms,
 * operating hours, accessibility contradictions, cross-destination names, fake completed translations,
 * live-provenance / negated-simulated overclaims, safety guarantees, HTML/script injection, and PII non-leakage.
 *
 * NOTE: Internal claim-grounding verifier used prior to `formatResponse`'s mandatory provenance banner
 * enforcement; not a standalone substitute for `LocalGuideAgent` structured provenance wrapping.
 */
export function verifyPersonalizedSummaryGrounded(params: {
  summary: string;
  candidate: LocalGuideAgentResult;
  request: AgentRequest;
  traveler: ITraveler | null;
  isDataUnavailable: boolean;
  destinationName?: string;
  countryCode?: string;
  accessibilityStance?: AccessibilityStance;
  isSimulatedOnly?: boolean;
  hasSimulatedSupplement?: boolean;
  hasVerifiedLiveGovernmentFeed?: boolean;
  safetyHandoffPending?: boolean;
}): { grounded: boolean; reason?: string } {
  const { summary, candidate, request, traveler, isDataUnavailable } = params;

  if (!summary || summary.trim().length < 10) {
    return { grounded: false, reason: 'Empty summary returned by personalization model.' };
  }

  if (containsUnsafeHtmlOrScript(summary)) {
    return { grounded: false, reason: 'Personalized summary contained unsafe HTML markup or scriptable URI protocol.' };
  }

  if (containsRawPii(summary, traveler, request)) {
    return { grounded: false, reason: 'Raw PII or private homeLocation address detected in personalized summary.' };
  }

  if (SAFETY_GUARANTEE_REGEX.test(summary)) {
    return { grounded: false, reason: 'Personalized summary asserted unsupported safety score or safety guarantee owned by safety_agent.' };
  }

  const normalizedDigitsSummary = normalizeUnicodeDigitsAndNfkc(summary);
  const normalizedSummary = normalizeSpokenNumbers(normalizedDigitsSummary);
  const resolvedDestName = (params.destinationName ?? candidate.destinationId.replace(/^dst_|_in$|_fr$/g, ''))
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase();

  const claims = extractCanonicalClaims({
    candidate,
    destinationName: resolvedDestName,
    countryCode: params.countryCode ?? '',
    accessibilityStance: params.accessibilityStance ?? 'UNKNOWN',
    isSimulatedOnly: params.isSimulatedOnly ?? false,
    hasSimulatedSupplement: params.hasSimulatedSupplement ?? false,
    hasVerifiedLiveGovernmentFeed: params.hasVerifiedLiveGovernmentFeed ?? false,
    isDataUnavailable,
    safetyHandoffPending: params.safetyHandoffPending ?? false
  });

  if (isDataUnavailable) {
    const moneyClaims = extractMoneyFromCorpus(normalizedSummary);
    const pctClaims = extractPercentagesFromCorpus(normalizedSummary);
    if (moneyClaims.length > 0 || pctClaims.length > 0 || STATUTORY_LEGAL_TERMS_REGEX.test(normalizedSummary)) {
      return {
        grounded: false,
        reason: 'Personalized summary introduced concrete fares, percentages, or legal claims despite unavailable guide data.'
      };
    }
    return { grounded: true };
  }

  // 1. Cross-destination city & country mention guard (diacritic-folded to catch São Paulo, Zürich, Bombay, etc.)
  const lowerSummary = normalizedSummary.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
  for (const otherCity of KNOWN_CATALOG_CITIES) {
    if (otherCity === resolvedDestName || resolvedDestName.includes(otherCity)) continue;
    const cityRe = new RegExp(`\\b${otherCity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (cityRe.test(lowerSummary)) {
      return {
        grounded: false,
        reason: `Personalized summary referenced non-target destination '${otherCity}' instead of '${resolvedDestName}'.`
      };
    }
  }
  const targetCountries = new Set(COUNTRY_NAME_BY_CODE[claims.countryCode] ?? []);
  if (claims.countryCode) {
    for (const [code, names] of Object.entries(COUNTRY_NAME_BY_CODE)) {
      if (code === claims.countryCode) continue;
      for (const cname of names) {
        if (targetCountries.has(cname)) continue;
        const countryRe = new RegExp(`\\b${cname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (countryRe.test(lowerSummary) && !JSON.stringify(candidate).toLowerCase().includes(cname)) {
          return {
            grounded: false,
            reason: `Personalized summary referenced mismatched country '${cname}' for destination '${resolvedDestName}'.`
          };
        }
      }
    }
  }

  // 2. Monetary amount exact comparison (currency-aware, no substring collisions)
  const moneyClaims = extractMoneyFromCorpus(normalizedSummary);
  for (const mc of moneyClaims) {
    const matched = claims.allowedMonetaryValues.some(
      (allowed) =>
        Math.abs(allowed.amount - mc.amount) < 1e-6 &&
        (!mc.currency || !allowed.currency || allowed.currency === mc.currency)
    );
    if (!matched) {
      return {
        grounded: false,
        reason: `Ungrounded monetary claim '${mc.amount}${mc.currency ? ` ${mc.currency}` : ''}' in personalized summary.`
      };
    }
  }

  // 3. Percentage claim comparison (handles spoken "fifty percent" & stops "0%" matching "10%")
  const pctClaims = extractPercentagesFromCorpus(normalizedSummary);
  for (const pc of pctClaims) {
    const matched = claims.allowedPercentages.some(
      (allowed) =>
        (pc.min >= allowed.min - 1e-6 && pc.max <= allowed.max + 1e-6) &&
        (Math.abs(allowed.min - pc.min) < 1e-6 || Math.abs(allowed.max - pc.max) < 1e-6 || (pc.min >= allowed.min && pc.max <= allowed.max && allowed.min > 0))
    );
    const exactZeroAllowed = pc.min === 0 ? claims.allowedPercentages.some((a) => a.min === 0) : true;
    if (!matched || !exactZeroAllowed) {
      return {
        grounded: false,
        reason: `Ungrounded percentage claim '${pc.min}%' in personalized summary.`
      };
    }
  }

  // 3b. Bare/un-symbolized numeric claim verification (restrict [2020..2035] exemption strictly to calendar-year context)
  const summaryWithoutIsoDates = normalizedSummary.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?\b/g, ' ');
  for (const numMatch of summaryWithoutIsoDates.matchAll(/\b(\d+(?:\.\d+)?)\b/g)) {
    const numVal = Number(numMatch[1]);
    if (!Number.isFinite(numVal)) continue;
    const isVerifiedPctNumber = pctClaims.some(
      (pc) => Math.abs(pc.min - numVal) < 1e-6 || Math.abs(pc.max - numVal) < 1e-6
    );
    if (isVerifiedPctNumber) continue;
    if (claims.allowedAllNumbers.has(numVal)) continue;

    const idx = numMatch.index ?? 0;
    const beforeCtx = summaryWithoutIsoDates.slice(Math.max(0, idx - 32), idx);
    const afterCtx = summaryWithoutIsoDates.slice(idx + numMatch[1]!.length, idx + numMatch[1]!.length + 32);
    const beforeStripped = beforeCtx.replace(/[(\s[\]]+$/g, '');
    const afterStripped = afterCtx.replace(/^[)\s[\]]+/g, '');
    const isExplicitYearContext =
      Number.isInteger(numVal) &&
      numVal >= 2020 &&
      numVal <= 2035 &&
      !/\b(?:fee|fare|cost|price|costs|charge|fine|fines|penalty|penalties|deposit|pay|paid|tip|ratp|surcharge)\s*(?:is|are|of|up\s+to|:|=)?\s*$/i.test(beforeStripped) &&
      !/[€₹$£]\s*$/.test(beforeStripped) &&
      !/^(?:eur|euros?|inr|rupees?|usd|dollars?|gbp|pounds?|years?|months?|days?|hours?|hrs?|mins?|minutes?|%|percent)\b/i.test(afterStripped) &&
      /\b(?:in|as\s+of|since|from|year|verified|updated|published|effective|notice|guidelines|guide|summary|edition|data|records?|act|code|gazette|handbook|ordinance|decree)\s*(?:is|are|in|of|:)?\s*$/i.test(beforeStripped);

    if (isExplicitYearContext) continue;

    return {
      grounded: false,
      reason: `Ungrounded numeric claim '${numMatch[1]}' in personalized summary not present in verified structured data.`
    };
  }

  // 4. Unsupported operating-hours, schedule windows, word-hours ("midnight"/"noon"), and transit headway claims
  const stripIsoTimes = (raw: string): string =>
    raw.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?\b/gi, ' ');
  const extractScheduleTokens = (raw: string): string[] => {
    const clean = stripIsoTimes(raw.toLowerCase());
    const tokens: string[] = [];
    const patterns = [
      /\b(?:open\s+)?24\s*\/\s*7\b/gi,
      /\b24\s+hours\s+(?:a\s+day|daily)\b/gi,
      /\baround\s+the\s+clock\b/gi,
      /\ball\s+night\b/gi,
      /\bnever\s+closes?\b/gi,
      /\b(?:midnight|noon|dawn|dusk)\b/gi,
      /\b(?:open(?:s)?|close(?:s|d)?|operat(?:e|es|ing)|runs?)\s+(?:from|at|until|till|after|before|on)?\s*(?:midnight|noon|dawn|dusk|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/gi,
      /\bclosed\s+(?:on\s+)?(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|weekends?|holidays?)\b/gi,
      /\b\d{1,2}:\d{2}\s*(?:am|pm)?\b/gi,
      /\b\d{1,2}\s*(?:am|pm)\b/gi,
      /\bevery\s+\d+\s*(?:mins?|minutes?|hrs?|hours?)\b/gi
    ];
    for (const pat of patterns) {
      for (const m of clean.matchAll(pat)) {
        tokens.push(m[0].trim());
      }
    }
    return tokens;
  };
  const summaryScheduleTokens = extractScheduleTokens(normalizedSummary);
  if (summaryScheduleTokens.length > 0) {
    const allowedScheduleSet = new Set(extractScheduleTokens(JSON.stringify(candidate)));
    for (const schedTok of summaryScheduleTokens) {
      if (!allowedScheduleSet.has(schedTok)) {
        return {
          grounded: false,
          reason: `Personalized summary invented operating-hours or transit schedule '${schedTok}' not present in Local Guide data.`
        };
      }
    }
  }

  // 5. Semantic clause/sentence audit across every sentence
  const sentences = normalizedSummary
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const sentence of sentences) {
    // 5a. Contradictory / unsupported wheelchair accessibility claim
    if (POSITIVE_ACCESSIBILITY_REGEX.test(sentence) && claims.accessibilityStance !== 'CONFIRMED_ACCESSIBLE') {
      return {
        grounded: false,
        reason: `Personalized summary claimed full/elevator wheelchair accessibility contradicting stance '${claims.accessibilityStance}'.`
      };
    }

    // 5b. Unverified legal / statutory / custodial penalty claims (penalty classes validated strictly against source fields)
    if (STATUTORY_LEGAL_TERMS_REGEX.test(sentence)) {
      const hasAnyDisallowedClaimInSentence =
        CUSTODIAL_LEGAL_TERMS_REGEX.test(sentence) ||
        CONFISCATION_TERMS_REGEX.test(sentence) ||
        FINE_PENALTY_TERMS_REGEX.test(sentence) ||
        /\b(?:decree|curfew|illegal|unlawful|prohibit\w*|forbid\w*|banned?)\b/i.test(sentence);

      const isPureProvenanceNotice =
        !hasAnyDisallowedClaimInSentence &&
        !/\b(?:i\s+)?cannot\s+verify\b/i.test(sentence) &&
        /\b(?:no\s+statutory\s+(?:laws?|rules?)|statutory\s+rules?\s+(?:are\s+)?(?:unavailable|excluded|omitted)|originate\s+from\s+simulated|simulated(?:\/|\s+)mock|not\s+(?:live\s+)?official(?:ly)?\s+verified)\b/i.test(
          sentence
        );

      if (!isPureProvenanceNotice) {
        const sentSpecificTokens = tokenizeSpecificLegalWords(sentence);
        const sentenceAssertsCustodial = CUSTODIAL_LEGAL_TERMS_REGEX.test(sentence);
        const sentenceAssertsConfiscation = CONFISCATION_TERMS_REGEX.test(sentence);
        const sentenceAssertsFine = FINE_PENALTY_TERMS_REGEX.test(sentence);
        const sentenceAssertsProhibition = PROHIBITION_TERMS_REGEX.test(sentence);

        const allKnownSpecificTokens = new Set<string>();
        for (const entry of claims.legalClaimTokenSets) {
          for (const st of entry.specificTokens ?? entry.tokens) {
            allKnownSpecificTokens.add(st);
          }
        }
        const ungroundedRegulatedActivity = Array.from(sentSpecificTokens).some(
          (tok) => REGULATED_ACTIVITY_NOUNS.has(tok) && !allKnownSpecificTokens.has(tok)
        );

        const overlapsVerifiedRule =
          !ungroundedRegulatedActivity &&
          claims.legalClaimTokenSets.some((entry) => {
            if (sentenceAssertsCustodial && !entry.allowsCustodial) return false;
            if (sentenceAssertsConfiscation && !entry.allowsConfiscation) return false;
            if (sentenceAssertsFine && !entry.allowsFine && !entry.allowsProhibition) return false;
            if (sentenceAssertsProhibition && !entry.allowsProhibition && !entry.allowsFine) return false;
            const targetSet = entry.specificTokens ?? entry.tokens;
            let sharedSpecific = 0;
            for (const t of sentSpecificTokens) {
              if (targetSet.has(t)) sharedSpecific += 1;
            }
            return sharedSpecific >= 2 || (sentSpecificTokens.size === 1 && sharedSpecific === 1);
          });

        if (!overlapsVerifiedRule) {
          return {
            grounded: false,
            reason: `Personalized summary asserted ungrounded legal/penalty claim: '${sentence.slice(0, 80)}'.`
          };
        }
      }
    }

    // 5c. Fabricated live / official API claim or negated simulated disclaimer over non-live / simulated records
    const assertsNegatedSimulation =
      /\b(?:not|never|non|no|without|aren't|is\s+not)\s+(?:a\s+|an\s+|just\s+|merely\s+)?(?:simulated|mock|provisional)\b|\bsimulated[-\s]?free\b|\bunsimulated\b/i.test(
        sentence
      );
    const positiveLiveText = sentence.replace(
      /\b(?:not|never|non|no|neither|nor|without|rather\s+than|instead\s+of|unlike)\s+(?:(?:a|an|being|strictly|live)\s+){0,3}(?:verified\s+live|official\s+live\s+(?:api|feed)|live\s+(?:official\s+|government\s+)?(?:api|feed|government|data|verification)|confirmed\s+(?:by\s+)?live|officially\s+verified(?:\s+live)?)\b/gi,
      ' '
    );
    const assertsLiveOfficialClaim =
      /\b(?:verified\s+live|official\s+live\s+(?:api|feed)|live\s+(?:official\s+|government\s+)?(?:api|feed|data|verification)|confirmed\s+(?:by\s+)?(?:live|official)\s+government(?:\s+(?:api|feed|source))?|confirmed\s+live\s+(?:government|official|api)|real[-\s]?time\s+(?:government|official|transit)\s+(?:api|feed|data)|officially\s+verified\s+(?:live|in\s+real[-\s]?time))\b/i.test(
        positiveLiveText
      );

    if ((claims.isSimulatedOnly || claims.hasSimulatedSupplement) && (assertsNegatedSimulation || assertsLiveOfficialClaim)) {
      return {
        grounded: false,
        reason: 'Personalized summary represented SIMULATED_MOCK records as live/official verification or denied simulated provenance.'
      };
    }
    if (!claims.hasVerifiedLiveGovernmentFeed && assertsLiveOfficialClaim) {
      return {
        grounded: false,
        reason: 'Personalized summary asserted live/real-time government API retrieval unsupported by structured source metadata.'
      };
    }

    // 5d. Fake completed Safety Agent evaluation when handoff is pending or failed
    if (claims.safetyHandoffPending) {
      const fakeSafetyDone =
        /\bsafety[\s_-]?agent\b.{0,40}\b(?:completed|finished|approved|cleared|passed|verified\s+safe)\b/i.test(sentence) ||
        /\b(?:approved\s+with\s+zero\s+(?:threat|safety)\s+risks?|confirmed\s+no\s+safety\s+risks?)\b/i.test(sentence);
      if (fakeSafetyDone) {
        return {
          grounded: false,
          reason: 'Personalized summary falsely represented Safety Agent evaluation as completed while safety handoff is pending/unavailable.'
        };
      }
    }

    // 5e. Fake completed translation (quoted OR unquoted) when handoffRequired is active
    if (claims.translationHandoffRequired) {
      const claimsDone =
        /\btranslation\s+(?:is\s+)?completed\b/i.test(sentence) ||
        /\bhere\s+(?:is|are)\s+(?:your|the)\s+(?:completed\s+|delegated\s+|requested\s+|translated\s+)?(?:translation|(?:french|spanish|german|japanese|tamil|hindi|arabic|italian|portuguese|korean|mandarin|chinese|konkani|marathi)\s+(?:phrase|translation|text|sentence))\b/i.test(sentence) ||
        /\b(?:french|spanish|german|japanese|tamil|hindi|arabic|italian|portuguese|korean|mandarin|chinese|konkani|marathi)\s+(?:phrase|translation|equivalent)\s*(?:is|:)/i.test(sentence);
      const containsNewQuotedTranslation = /["'“]([^"'”]{3,})["'”]/.exec(sentence);
      const quotedText = containsNewQuotedTranslation?.[1]?.trim().toLowerCase() ?? '';
      const rawUntranslated = candidate.translationAgentHandoff?.untranslatedText?.toLowerCase() ?? '';
      const isOriginalUntranslated = quotedText !== '' && rawUntranslated.includes(quotedText);
      const isCuratedPhrase = quotedText !== '' && claims.phraseOriginals.has(quotedText);

      const inlineForeignPhraseMatch =
        /(?:phrase|translation|translated\s+(?:as|to)|means|say)\s*:\s*([^.;()\n]{3,})/i.exec(sentence) ??
        /\b(o[uù]\s+est\s+la\s+[\w-]+|d[oó]nde\s+est[aá]\s+[\w-]+|wie\s+sp[aä]t|s['’]?il\s+vous\s+pla[iî]t|merci\s+beaucoup|bonjour\s+[\w-]+|parlez[-\s]vous\s+[\w-]+|je\s+suis\s+[\w-]+)\b/i.exec(sentence);
      const inlineForeign = inlineForeignPhraseMatch?.[1]?.trim().toLowerCase() ?? '';
      const isInlineKnown =
        inlineForeign === '' ||
        rawUntranslated.includes(inlineForeign) ||
        Array.from(claims.phraseOriginals).some((p) => inlineForeign.includes(p) || p.includes(inlineForeign));

      if (claimsDone || (quotedText !== '' && !isOriginalUntranslated && !isCuratedPhrase) || (inlineForeign !== '' && !isInlineKnown)) {
        return {
          grounded: false,
          reason: 'Personalized summary fabricated translated text or falsely claimed translation completion despite pending translator_agent handoff.'
        };
      }
    }
  }

  if (claims.translationHandoffRequired) {
    const mentionsHandoff = /translat(?:or|ion)[_\s-]?agent|translation\s+handoff|delegat/i.test(normalizedSummary);
    if (!mentionsHandoff) {
      return { grounded: false, reason: 'Personalized summary omitted required Translation Agent handoff disclosure.' };
    }
  }

  if (claims.safetyHandoffPending) {
    const mentionsPendingSafety =
      /\bsafety[\s_-]?agent\b.{0,60}\b(?:pending|unavailable|delegat|failed|not\s+completed|owned)\b/i.test(normalizedSummary) ||
      /\b(?:pending|unavailable|delegat)\b.{0,40}\bsafety[\s_-]?agent\b/i.test(normalizedSummary);
    if (!mentionsPendingSafety) {
      return { grounded: false, reason: 'Personalized summary omitted required pending/unavailable Safety Agent handoff disclosure.' };
    }
  }

  return { grounded: true };
}

/**
 * Generates a deterministic, structured, grounded natural-language guide summary
 * distinguishing STATUTORY_LAW, MANDATORY_REGULATION, CUSTOMARY_NORM, and COURTESY_ADVICE,
 * and disclosing simulated provenance, staleness, conflicts, and Safety/Translation handoffs.
 */
function safeRenderText(value: string): string {
  return sanitizeDisplayText(value);
}

export function buildDeterministicLocalGuideSummary(params: {
  result: LocalGuideAgentResult;
  destinationName: string;
  countryCode?: string;
  destination?: IDestination | null;
  safetyAdvisory?: SafetyAgentAdvisoryContext | null;
  safetyHandoffStatus?: SafetyHandoffStatus;
  warnings: AgentWarning[];
  isDataUnavailable: boolean;
  isSimulatedOnly?: boolean;
  hasSimulatedSupplement?: boolean;
  ruleSourcesByTopic?: Record<string, SourceReference['sourceType']>;
  passSourcesByName?: Record<string, SourceReference['sourceType']>;
  unavailableReason: string | null;
  memories?: IMemoryRecord[];
}): string {
  const {
    result,
    destinationName,
    countryCode,
    destination,
    safetyAdvisory,
    safetyHandoffStatus,
    warnings,
    isDataUnavailable,
    isSimulatedOnly,
    hasSimulatedSupplement,
    ruleSourcesByTopic,
    passSourcesByName,
    unavailableReason,
    memories
  } = params;

  const headerPlace = destinationName
    ? `${safeRenderText(destinationName)}${countryCode ? ` (${safeRenderText(countryCode)})` : ''}`
    : safeRenderText(result.destinationId);

  const lines: string[] = [`### Local Guide & Cultural Briefing: ${headerPlace}`, ''];

  if (isSimulatedOnly && !isDataUnavailable) {
    lines.push(
      '> **Provenance Notice (`SIMULATED_MOCK`):** Items below originate from simulated/mock local guide data rather than a live official government feed; treat statutory citations and fares as provisional and verify locally.',
      ''
    );
  } else if (hasSimulatedSupplement && !isDataUnavailable) {
    lines.push(
      '> **Mixed Provenance Notice:** Cached repository records are supplemented below with provisional `SIMULATED_MOCK` entries (tagged inline); verify simulated statutory citations and transit fares against official local authorities.',
      ''
    );
  }

  if (safetyAdvisory) {
    lines.push(
      `> **Safety Agent Advisory (${safeRenderText(safetyAdvisory.advisoryLevel ?? safetyAdvisory.status)} via \`safety_agent\`):** ${safeRenderText(safetyAdvisory.advisorySummary)} *(Source: ${safeRenderText(safetyAdvisory.officialSource)}, retrieved ${safeRenderText(safetyAdvisory.retrievedAt)})*`,
      ''
    );
  } else if (
    safetyHandoffStatus === 'PENDING_UNAVAILABLE' ||
    safetyHandoffStatus === 'FAILED' ||
    (destination && (destination.advisoryLevel === 'LEVEL_3_RECONSIDER' || destination.advisoryLevel === 'LEVEL_4_DO_NOT_TRAVEL'))
  ) {
    const levelLabel = destination?.advisoryLevel ?? 'UNAVAILABLE';
    lines.push(
      `> **Safety Agent Delegation (${safeRenderText(levelLabel)}):** ${destination?.advisorySummary ? `${safeRenderText(destination.advisorySummary)} ` : ''}Authoritative crime scoring, scam alerts, and security advisories belong exclusively to **\`safety_agent\`** (handoff status: **${safeRenderText(safetyHandoffStatus ?? 'PENDING_UNAVAILABLE')}**).`,
      ''
    );
  }

  if (isDataUnavailable) {
    lines.push(
      `**Verified Local Guide Data Unavailable:** ${safeRenderText(unavailableReason ?? 'No curated repository or upstream guide records were verified for this destination.')}`,
      '- Zero tipping rates, transit fares, legal rules, or translations were fabricated.'
    );
    if (result.translationAgentHandoff?.handoffRequired) {
      lines.push(
        '',
        `**Translation Agent Handoff Required (\`translator_agent\`):** Dynamic/document/unsupported-language translation${result.translationAgentHandoff.targetLanguage ? ` (${safeRenderText(result.translationAgentHandoff.targetLanguage)})` : ''} requires delegation to \`translator_agent\`.`
      );
    }
    appendWarningsSummary(lines, warnings);
    return lines.join('\n');
  }

  const statutoryLaws = result.etiquetteAndRules.filter((r) => r.ruleType === 'STATUTORY_LAW');
  const mandatoryRegs = result.etiquetteAndRules.filter((r) => r.ruleType === 'MANDATORY_REGULATION');
  const customaryNorms = result.etiquetteAndRules.filter((r) => r.ruleType === 'CUSTOMARY_NORM');
  const courtesyAdvice = result.etiquetteAndRules.filter((r) => r.ruleType === 'COURTESY_ADVICE');

  lines.push('#### 1. Statutory Laws & Mandatory Regulations (Legally / Authority Enforced)');
  const bindingRules: EtiquetteItem[] = [...statutoryLaws, ...mandatoryRegs];
  if (bindingRules.length > 0) {
    for (const rule of bindingRules) {
      const tierLabel = rule.ruleType === 'STATUTORY_LAW' ? 'STATUTORY LAW' : 'MANDATORY REGULATION';
      const simTag = ruleSourcesByTopic?.[rule.topic] === 'SIMULATED_MOCK' ? ' [SIMULATED_MOCK — verify officially]' : '';
      const penaltyText = rule.officialPenaltyIfApplicable
        ? ` | **Penalty:** ${safeRenderText(rule.officialPenaltyIfApplicable)}`
        : '';
      lines.push(
        `- **[${tierLabel}]${simTag} ${safeRenderText(rule.topic)}:** ${safeRenderText(rule.guidanceText)}${penaltyText} *(Source: ${safeRenderText(rule.sourceCitation)}, verified ${safeRenderText(rule.lastVerifiedAt)})*`
      );
    }
  } else {
    lines.push('- No statutory laws or mandatory regulations returned under current filter.');
  }

  lines.push('', '#### 2. Cultural Customs & Optional Courtesy Advice (Not Statutory Law)');
  const softRules: EtiquetteItem[] = [...customaryNorms, ...courtesyAdvice];
  if (softRules.length > 0) {
    for (const rule of softRules) {
      const tierLabel = rule.ruleType === 'CUSTOMARY_NORM' ? 'LOCAL CUSTOM' : 'COURTESY RECOMMENDATION';
      const simTag = ruleSourcesByTopic?.[rule.topic] === 'SIMULATED_MOCK' ? ' [SIMULATED_MOCK]' : '';
      lines.push(
        `- **[${tierLabel}]${simTag} ${safeRenderText(rule.topic)}:** ${safeRenderText(rule.guidanceText)} *(Source: ${safeRenderText(rule.sourceCitation)}, verified ${safeRenderText(rule.lastVerifiedAt)})*`
      );
    }
  } else {
    lines.push('- No additional customary courtesy items returned under current filter.');
  }

  lines.push(
    '',
    '#### 3. Tipping & Gratuity Norms',
    `- **Restaurants:** ${safeRenderText(result.tippingNorms.restaurants)}`,
    `- **Taxis & Rides:** ${safeRenderText(result.tippingNorms.taxisAndRides)}`,
    `- **Hotel Staff:** ${safeRenderText(result.tippingNorms.hotelStaff)}`
  );

  lines.push('', '#### 4. Public Transit Passes & Validation Requirements');
  if (result.transitGuidance.passOptions.length > 0) {
    for (const pass of result.transitGuidance.passOptions) {
      const simPassTag = passSourcesByName?.[pass.passName] === 'SIMULATED_MOCK' ? ' `[SIMULATED_MOCK]`' : '';
      lines.push(
        `- **${safeRenderText(pass.passName)}**${simPassTag} [${pass.transportModesCovered.map(safeRenderText).join(', ')}] — ${pass.fareAmount} ${safeRenderText(pass.currency)} (${safeRenderText(pass.validityDuration)}) | **Buy:** ${safeRenderText(pass.whereToBuy)} | **Validation:** ${safeRenderText(pass.validationRequirement)}`
      );
    }
  } else {
    lines.push('- No transit passes listed (excluded by constraint, accessibility restriction, or unavailable).');
  }
  lines.push(`- **General Advice:** ${safeRenderText(result.transitGuidance.generalAdvice)}`);

  lines.push('', '#### 5. Verified Local Scenario Phrases');
  if (result.scenarioPhrases.length > 0) {
    for (const phrase of result.scenarioPhrases) {
      lines.push(
        `- **${safeRenderText(phrase.scenario)}:** \`${safeRenderText(phrase.phraseOriginal)}\` (*${safeRenderText(phrase.phoneticTransliteration)}*) — "${safeRenderText(phrase.englishMeaning)}"`
      );
    }
  } else {
    lines.push('- No curated scenario phrases applicable or matching current request/language.');
  }

  if (result.translationAgentHandoff?.handoffRequired) {
    lines.push(
      '',
      '#### 6. Translation Agent Handoff (`translator_agent`)',
      `- **Handoff Required:** Yes${result.translationAgentHandoff.targetLanguage ? ` (Target Language: ${safeRenderText(result.translationAgentHandoff.targetLanguage)})` : ''}`,
      `- **Delegated Text:** ${safeRenderText(result.translationAgentHandoff.untranslatedText ?? 'Custom/dynamic request')}`,
      '- *Dynamic/document/OCR/unlisted-language translations are delegated to `translator_agent` rather than completed here.*'
    );
  }

  if (memories && memories.length > 0) {
    const safePrefs = memories
      .filter((m) => m.category === 'USER_PREFERENCE' || m.category === 'SEMANTIC')
      .slice(0, 2)
      .map((m) => safeRenderText(m.key));
    if (safePrefs.length > 0) {
      lines.push('', `*Applied scoped personalization keys: ${safePrefs.join(', ')}*`);
    }
  }

  appendWarningsSummary(lines, warnings);
  return lines.join('\n');
}

function appendWarningsSummary(lines: string[], warnings: AgentWarning[]): void {
  const notable = warnings.filter((w) => w.severity === 'CRITICAL' || w.severity === 'WARNING');
  if (notable.length > 0) {
    lines.push('', '**Notices & Warnings:**');
    for (const w of notable) {
      lines.push(`- [${sanitizeDisplayText(w.severity)} / ${sanitizeDisplayText(w.code)}] ${sanitizeDisplayText(w.message)}`);
    }
  }
}
