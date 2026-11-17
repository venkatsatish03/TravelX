import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { User, UserPreferences } = await import('../../shared/models.js');

const recorded = (name: string): unknown[] => JSON.parse(readFileSync(new URL(`../../testing/recorded/${name}`, import.meta.url), 'utf8'));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function item(name: string, addresstype: string, lat: string, lon: string, address: Record<string, string>) {
  const settlement = addresstype === 'city' || addresstype === 'town';
  return { osm_type: 'relation', osm_id: name.length, lat, lon, name, display_name: `${name}, India`, addresstype, category: settlement ? 'place' : 'boundary', type: settlement ? addresstype : 'administrative', address };
}

const BANGALORE_URBAN = item('Bangalore Urban', 'state_district', '13.0', '77.5', { state_district: 'Bangalore Urban', state: 'Karnataka' });
const BENGALURU = item('Bengaluru', 'city', '12.97', '77.59', { city: 'Bengaluru', state_district: 'Bangalore Urban', state: 'Karnataka' });
const WARANGAL = item('Warangal', 'city', '17.97', '79.59', { city: 'Warangal', state: 'Telangana' });

/** A fake Nominatim: free-text searches keyed `q` or `q|featureType`; state searches answer the Goa towns list. */
const BY_QUERY: Record<string, unknown[]> = {
  goa: recorded('nominatim-goa.json'),
  bangalore: [BANGALORE_URBAN],
  'bangalore|settlement': [BENGALURU],
  warangal: [WARANGAL],
};
const geocoder = vi.fn(async (url: URL | string) => {
  const params = new URL(String(url)).searchParams;
  if (params.has('state')) return json(recorded('nominatim-goa-towns.json'));
  const key = [params.get('q')?.toLowerCase(), params.get('featureType')].filter(Boolean).join('|');
  return json(BY_QUERY[key] ?? []);
});

let app: FastifyInstance;
let w: { owner: string };

const setHome = (homeCity: string) => app.inject({ method: 'PATCH', url: '/v1/me/preferences', headers: { authorization: `Bearer ${signUserToken(w.owner)}` }, payload: { homeCity } });

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  geocoder.mockClear();
  vi.stubGlobal('fetch', geocoder);
  w = { owner: String((await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' }))._id) };
});

describe('PATCH /v1/me/preferences homeCity uses the search_transport place resolver', () => {
  it('Delhi → New Delhi (region hub), with no geocoder call; the typed name is the label', async () => {
    const res = await setHome('Delhi');
    expect(res.statusCode, res.body).toBe(200);
    const home = res.json().data.preferences.homeCity;
    expect(home).toMatchObject({ name: 'New Delhi', city: 'New Delhi', label: 'Delhi', resolvedFrom: { input: 'Delhi', city: 'New Delhi', reason: 'region_hub' } });
    expect(home.lat).toBeCloseTo(28.61, 1);
    expect(geocoder).not.toHaveBeenCalled();
    const stored = await UserPreferences.findOne({ userId: w.owner }).lean();
    expect(stored?.homeCity).toMatchObject({ name: 'New Delhi', city: 'New Delhi', resolvedFrom: { reason: 'region_hub' } });
  });

  it('Goa (recorded state response) → Goa, nothing swapped', async () => {
    const res = await setHome('Goa');
    expect(res.statusCode, res.body).toBe(200);
    const home = res.json().data.preferences.homeCity;
    expect(home).toMatchObject({ name: 'Goa', city: 'Goa', label: 'Goa' });
    expect(home.resolvedFrom).toBeUndefined();
  });

  it('Bangalore (the geocoder gives the district) → Bengaluru, and Bangalore Urban → Bengaluru', async () => {
    const res = await setHome('Bangalore');
    expect(res.json().data.preferences.homeCity).toMatchObject({ name: 'Bengaluru', city: 'Bengaluru', label: 'Bangalore', lat: 12.97, lng: 77.59, resolvedFrom: { input: 'Bangalore', city: 'Bengaluru', reason: 'city' } });
    const urban = await setHome('Bangalore Urban');
    expect(urban.json().data.preferences.homeCity).toMatchObject({ name: 'Bengaluru', city: 'Bengaluru', label: 'Bangalore Urban', resolvedFrom: { input: 'Bangalore Urban', city: 'Bengaluru', reason: 'region_hub' } });
  });

  it('a normal town keeps the typed name, with the resolved city and no resolvedFrom', async () => {
    const res = await setHome('  Warangal ');
    const home = res.json().data.preferences.homeCity;
    expect(home).toEqual({ name: 'Warangal', city: 'Warangal', label: 'Warangal', lat: 17.97, lng: 79.59 });
    expect(geocoder).toHaveBeenCalledTimes(1);
  });

  it('an unknown name is 400 VALIDATION_FAILED on homeCity with details.suggestions; a tied near miss suggests both hubs', async () => {
    const res = await setHome('Qwzxv Plkjhgf');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'homeCity', value: 'Qwzxv Plkjhgf', suggestions: [] } });
    expect((await setHome('Haipur')).json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'homeCity', suggestions: ['Jaipur', 'Raipur'] } });
    expect(await UserPreferences.countDocuments()).toBe(0);
  });

  it('a trip without an origin starts from the resolved home city', async () => {
    await setHome('Delhi');
    const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: { authorization: `Bearer ${signUserToken(w.owner)}` }, payload: { message: 'Plan something' } });
    expect(res.statusCode, res.body).toBe(202);
    const trip = await app.inject({ method: 'GET', url: `/v1/trips/${res.json().data.tripId}`, headers: { authorization: `Bearer ${signUserToken(w.owner)}` } });
    expect(trip.json().data.origin).toMatchObject({ label: 'Delhi', name: 'New Delhi', city: 'New Delhi' });
  });
});
