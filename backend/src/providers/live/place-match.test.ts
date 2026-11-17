import { afterEach, describe, expect, it, vi } from 'vitest';
import { exactNameMatch, resultMatches, typoHub } from './place-match.js';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));
vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { resolvePlace } = await import('../index.js');

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const hit = (name: string, display: string, address: Record<string, string> = {}) => ({
  osm_type: 'node',
  osm_id: 9,
  lat: '12.97',
  lon: '77.59',
  name,
  display_name: display,
  category: 'place',
  type: 'town',
  addresstype: 'town',
  address,
});
const city = (name: string, state: string) => hit(name, `${name}, ${state}, India`, { city: name, state });
const MELPADI = hit('Melpadi', 'Melpadi, Katpadi, Vellore, Tamil Nadu, India', { village: 'Melpadi', state_district: 'Vellore', state: 'Tamil Nadu' });

function geocoder(byQuery: Record<string, unknown[]>, fallback: unknown[] = []) {
  return vi.fn(async (url: URL) => json(byQuery[new URL(String(url)).searchParams.get('q') ?? ''] ?? fallback));
}
const queriesSent = (fetchMock: ReturnType<typeof geocoder>) => fetchMock.mock.calls.map(([u]) => new URL(String(u)).searchParams.get('q'));

afterEach(() => vi.unstubAllGlobals());

describe('typoHub', () => {
  it.each([
    ['Banglore', 'Bengaluru'],
    ['Bengalru', 'Bengaluru'],
    ['Hyderbad', 'Hyderabad'],
    ['Hydrabad', 'Hyderabad'],
    ['Chenai', 'Chennai'],
    ['Mumbaai', 'Mumbai'],
    ['  KOLKOTA ', 'Kolkata'],
  ])('%s → %s, as the city itself', (input, hub) => {
    expect(typoHub(input)).toMatchObject({ hub: { city: hub }, isCity: true });
  });

  it('a typo of a state goes to its hub as a region', () => {
    expect(typoHub('Telangna')).toMatchObject({ hub: { city: 'Hyderabad' }, alias: 'telangana', isCity: false });
  });

  it('keeps the length rules: under 5 letters exact only, 1 edit for 5–6, 2 for 7+', () => {
    expect(typoHub('Puri')).toBeNull();
    expect(typoHub('Gaya')).toBeNull();
    expect(typoHub('Dehri')).toBeNull(); // 2 edits from Delhi, only 1 allowed
    expect(typoHub('Chenaai')).toMatchObject({ hub: { city: 'Chennai' } });
    expect(typoHub('Hydrabaad')).toMatchObject({ hub: { city: 'Hyderabad' } });
  });

  it('changes nothing on a tie: Haipur is one letter from both Jaipur and Raipur', () => {
    expect(typoHub('Haipur')).toBeNull();
  });

  it('leaves unrelated names alone', () => {
    expect(typoHub('Melpadi')).toBeNull();
    expect(typoHub('Nizampet, Hyderabad')).toBeNull();
  });
});

describe('exactNameMatch', () => {
  it('matches the hit name or city, or one comma part, ignoring case and punctuation', () => {
    expect(exactNameMatch('dehri', { name: 'Dehri' })).toBe(true);
    expect(exactNameMatch('Nizampet, Hyderabad', { name: 'Nizampet' })).toBe(true);
    expect(exactNameMatch('Banglore', { name: 'Melpadi', city: 'Melpadi' })).toBe(false);
  });
});

describe('resultMatches', () => {
  const place = (name: string, formatted: string, extra: Record<string, string> = {}) => ({ name, formatted, ...extra });

  it('accepts the same place, a spelling variant, a venue in the named city, or an old name', () => {
    expect(resultMatches('Vishakapatnam', place('Visakhapatnam', 'Visakhapatnam, Andhra Pradesh, India'))).toBe(true);
    expect(resultMatches('Taj Mahal Palace, Mumbai', place('The Taj Mahal Palace', 'The Taj Mahal Palace, Colaba, Mumbai, Maharashtra, India'))).toBe(true);
    expect(resultMatches('Bangalore', place('Bengaluru', 'Bengaluru, Karnataka, India'))).toBe(true);
    expect(resultMatches('Nizampet, Hyderabad', place('Nizampet', 'Nizampet, Hyderabad, Telangana, India'))).toBe(true);
  });

  it('rejects a place with nothing in common with the input', () => {
    expect(resultMatches('Banglore', place('Melpadi', 'Melpadi, Katpadi, Vellore, Tamil Nadu, India', { city: 'Melpadi', state: 'Tamil Nadu' }))).toBe(false);
    expect(resultMatches('Qwzxv', place('Kuppam', 'Kuppam, Chittoor, Andhra Pradesh, India'))).toBe(false);
  });
});

describe('resolvePlace: as typed first, then big-city typo correction', () => {
  it.each([
    ['Dehri', 'Bihar'],
    ['Puri', 'Odisha'],
  ])('%s is a real town the geocoder names exactly, so it stays itself', async (town, state) => {
    const fetchMock = geocoder({ [town]: [city(town, state)], 'New Delhi': [city('New Delhi', 'Delhi')], Pune: [city('Pune', 'Maharashtra')] });
    vi.stubGlobal('fetch', fetchMock);
    const place = await resolvePlace(town);
    expect(place).toMatchObject({ name: town, city: town, state });
    expect(place.resolvedFrom).toBeUndefined();
    expect(queriesSent(fetchMock)).toEqual([town]);
  });

  it.each([
    ['Banglore', 'Bengaluru', 'Karnataka'],
    ['Bengalru', 'Bengaluru', 'Karnataka'],
    ['Hyderbad', 'Hyderabad', 'Telangana'],
    ['Chenai', 'Chennai', 'Tamil Nadu'],
    ['Mumbaai', 'Mumbai', 'Maharashtra'],
  ])('%s: the as-typed hit is a random place, so it resolves to %s', async (typo, hub, state) => {
    const fetchMock = geocoder({ [hub]: [city(hub, state)] }, [MELPADI]);
    vi.stubGlobal('fetch', fetchMock);
    await expect(resolvePlace(typo)).resolves.toMatchObject({ city: hub, resolvedFrom: { input: typo, city: hub, reason: 'city' } });
    expect(queriesSent(fetchMock)).toEqual([typo, hub]);
  });

  it.each([
    ['Banglore', 'Bengaluru'],
    ['Hyderbad', 'Hyderabad'],
  ])('%s with no as-typed hit at all resolves to %s', async (typo, hub) => {
    vi.stubGlobal('fetch', geocoder({ [hub]: [city(hub, 'S')] }));
    await expect(resolvePlace(typo)).resolves.toMatchObject({ city: hub, resolvedFrom: { input: typo, city: hub } });
  });

  it('a corrected hub still resolves when the geocoder is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => (new URL(String(url)).searchParams.get('q') === 'Banglore' ? json([]) : new Response('down', { status: 503 }))));
    await expect(resolvePlace('Banglore')).resolves.toMatchObject({ city: 'Bengaluru', placeId: 'hub:bengaluru', resolvedFrom: { input: 'Banglore' } });
  });

  it('a tie is not corrected, and the unrelated hit is refused', async () => {
    const fetchMock = geocoder({}, [MELPADI]);
    vi.stubGlobal('fetch', fetchMock);
    await expect(resolvePlace('Haipur', 'destination')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'destination', value: 'Haipur' } });
    // India as typed, then the worldwide lookup (world-places.ts); the unrelated hit is refused both times.
    expect(queriesSent(fetchMock)).toEqual(['Haipur', 'Haipur']);
  });

  it('fails with hub suggestions instead of saving a random place', async () => {
    vi.stubGlobal('fetch', geocoder({}, [MELPADI]));
    await expect(resolvePlace('Bangalorre Nagar')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { suggestions: expect.any(Array) } });
    await expect(resolvePlace('Qwzxv Plkjhgf')).rejects.toMatchObject({ details: { suggestions: [] } });
  });

  it('keeps a hit that resembles the input without being named exactly that', async () => {
    vi.stubGlobal('fetch', geocoder({ 'Taj Mahal Palace, Mumbai': [hit('The Taj Mahal Palace', 'The Taj Mahal Palace, Colaba, Mumbai, Maharashtra, India', { city: 'Mumbai', state: 'Maharashtra' })] }));
    await expect(resolvePlace('Taj Mahal Palace, Mumbai')).resolves.toMatchObject({ name: 'The Taj Mahal Palace' });
  });
});
