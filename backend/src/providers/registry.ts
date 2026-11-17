import type { BookableKind } from '../modules/approvals/approvals.model.js';

export interface HandoffContext {
  from: string;
  to: string;
  date: string;
}

export interface ProviderCapability {
  provider: string;
  deepLink: (ctx: HandoffContext) => string | null;
}

export const IRCTC_SEARCH_URL = 'https://www.irctc.co.in/nget/train-search';

export function webUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function googleFlightsUrl({ from, to, date }: HandoffContext): string {
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${from} to ${to} on ${date}`)}`;
}

export const providerRegistry: Record<BookableKind, ProviderCapability> = {
  train: { provider: 'irctc', deepLink: () => IRCTC_SEARCH_URL },
  flight: { provider: 'airline', deepLink: googleFlightsUrl },
  stay: { provider: 'hotel', deepLink: () => null },
};

export function capabilityFor(kind: BookableKind): ProviderCapability {
  return providerRegistry[kind];
}
