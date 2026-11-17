// Typo-tolerant matching of typed place names against the travel hubs, and a sanity
// check that a geocoder hit is actually the place that was asked for.
import { HUBS, cityNames, editDistance, normaliseName, type Hub } from './place-hubs.js';

const IGNORED_TOKENS = new Set(['the', 'city', 'near', 'india', 'of', 'and']);

/** Lower case, letters and digits only: "St. Mary's" → "st mary s". */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Short names get less slack so "Pune" never swallows "Puri" and "Goa" never swallows "Gaya".
export function typoTolerance(text: string): number {
  const length = text.replace(/\s/g, '').length;
  if (length < 5) return 0;
  if (length < 7) return 1;
  return 2;
}

export interface HubTypo {
  hub: Hub;
  /** The hub name the text is a typo of. */
  alias: string;
  /** The alias names the hub city itself (Bangalore), not a state or region it stands in for (Karnataka). */
  isCity: boolean;
}

/**
 * The hub this text is a typo of ("Banglore" → Bengaluru, "Hyderbad" → Hyderabad),
 * within 1 edit for 5–6 letters and 2 edits for 7 or more; shorter names must be exact.
 * Null when nothing is close, or two different hub cities are equally close.
 */
export function typoHub(text: string): HubTypo | null {
  const typed = normaliseName(text);
  const tolerance = typoTolerance(typed);
  if (!tolerance) return null;
  let best: { typo: HubTypo; distance: number } | null = null;
  let tied = false;
  for (const hub of HUBS) {
    for (const alias of [normaliseName(hub.city), ...hub.aliases]) {
      const distance = editDistance(typed, alias);
      if (distance > tolerance) continue;
      if (!best || distance < best.distance) {
        best = { typo: { hub, alias, isCity: cityNames(hub).includes(alias) }, distance };
        tied = false;
      } else if (distance === best.distance && best.typo.hub.city !== hub.city) {
        tied = true;
      }
    }
  }
  return best && !tied ? best.typo : null;
}

function parts(text: string): string[] {
  return text.split(',').map(normalize).filter(Boolean);
}

/** The geocoder's hit is named exactly what was typed (or one comma part of it): "Dehri" → a town called Dehri. */
export function exactNameMatch(input: string, result: { name: string; city?: string }): boolean {
  const names = [result.name, result.city].filter((n): n is string => Boolean(n)).map(normalize);
  return parts(input).some((part) => names.includes(part));
}

function tokens(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter((t) => t.length >= 3 && !IGNORED_TOKENS.has(t));
}

// Both the word and its hub city's names, so "Bangalore" matches a hit labelled "Bengaluru".
function withCityNames(word: string): string[] {
  const hub = HUBS.find((h) => cityNames(h).includes(word));
  return hub ? [word, ...cityNames(hub)] : [word];
}

function close(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = shorter === a ? b : a;
  if (shorter.length >= 4 && longer.includes(shorter)) return true;
  return editDistance(a, b) <= typoTolerance(shorter);
}

/**
 * Whether a geocoder hit is plausibly the place that was asked for: some part of the
 * input (a comma part or a word) must be close to some part of the hit's name or
 * address. Stops "Banglore" being saved as a village called "Melpadi".
 */
export function resultMatches(input: string, result: { name: string; formatted: string; city?: string; district?: string; state?: string }): boolean {
  const wanted = [...parts(input), ...tokens(input)].flatMap(withCityNames);
  const labels = [result.name, result.city, result.district, result.state, ...result.formatted.split(',')]
    .filter((l): l is string => Boolean(l))
    .map(normalize)
    .filter(Boolean);
  const got = [...labels, ...labels.flatMap(tokens)].flatMap(withCityNames);
  return wanted.some((w) => got.some((g) => close(w, g)));
}
