import { api, ApiError } from '../api/client';
import type { HomeCity } from '../api/types';
import { useOnboardingStore } from '../store/onboarding';
import type { PreferencesView } from '../api/client';

export type HomeCitySave =
  | { ok: true; city: HomeCity; shown: string; view: PreferencesView }
  | { ok: false; message: string; suggestions: string[] };

export const shownCity = (city: HomeCity) =>
  city.resolvedFrom && city.resolvedFrom.input.toLowerCase() !== city.resolvedFrom.city.toLowerCase()
    ? `${city.resolvedFrom.input} → ${city.resolvedFrom.city}`
    : city.name;

function failure(e: unknown): { message: string; suggestions: string[] } {
  if (!(e instanceof ApiError)) return { message: 'Couldn’t save your home city. Try again.', suggestions: [] };
  if (e.code === 'NETWORK') return { message: 'Can’t reach Tavira, check your connection.', suggestions: [] };
  if (e.code !== 'VALIDATION_FAILED') return { message: e.message, suggestions: [] };
  const d = e.details as { field?: string; reason?: string; suggestions?: unknown } | { path?: unknown[]; message?: string }[] | undefined;
  if (Array.isArray(d)) {
    const issue = d.find((i) => i.path?.[0] === 'homeCity');
    return { message: issue?.message ? `Home city: ${issue.message}` : 'Check the city name.', suggestions: [] };
  }
  const suggestions = Array.isArray(d?.suggestions) ? d.suggestions.filter((x): x is string => typeof x === 'string').slice(0, 3) : [];
  if (d?.reason === 'region') return { message: 'That looks like a state or region. Pick a town:', suggestions };
  return {
    message: suggestions.length ? 'We couldn’t find that city. Did you mean:' : 'We couldn’t find that city. Check the spelling or try a nearby city.',
    suggestions,
  };
}

export async function saveHomeCity(text: string): Promise<HomeCitySave> {
  const name = text.trim();
  if (!name) return { ok: false, message: 'Enter your home city.', suggestions: [] };
  try {
    const view = await api.patchPreferences({ homeCity: name });
    const city = view.preferences.homeCity;
    if (!city) return { ok: false, message: 'Couldn’t save your home city. Try again.', suggestions: [] };
    useOnboardingStore.getState().updatePreferences({ homeCity: city.name });
    return { ok: true, city, shown: shownCity(city), view };
  } catch (e) {
    return { ok: false, ...failure(e) };
  }
}
