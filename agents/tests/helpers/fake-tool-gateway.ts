/**
 * A geo-aware fake of the backend tool gateway (/internal/tools/*) for planner tests.
 * - estimate_commute resolves names from `places`, and prices and times the ride from the distance.
 * - search_transport returns the timetable cards on that route that leave on the requested IST date.
 * - search_stays returns `stays` (all of them, wherever `near` is).
 * - a place named in `regions` fails like the backend's resolvePlace for a state: 400 VALIDATION_FAILED
 *   with details { field, value, reason: 'region', suggestions }.
 * No network, no paid providers. Every call is recorded in `calls`.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MapPoint } from '../../src/shared/contracts/journey.js';
import type { StayResult, TransportOption } from '../../src/shared/contracts/tools.js';
import { withBackendEnvelope } from './backend-envelope.js';

export interface FakeGateway {
  url: string;
  calls: Array<{ tool: string; body: any; auth: string }>;
  close: () => Promise<void>;
}

export interface FakeGatewayOptions {
  /** Lower-case name or alias -> point. */
  places: Record<string, MapPoint>;
  timetable: TransportOption[];
  stays: StayResult[];
  /** Lower-case region name -> the towns the backend would suggest. */
  regions?: Record<string, string[]>;
  /** Places abroad: estimate_commute names the country of a point within 150 km of one (fromCountry / toCountry). */
  countries?: Array<{ point: MapPoint; country: string }>;
  /**
   * Towns with no airport or station, like the backend's access hubs: search_transport to or from a point within
   * 20 km of `town` searches the hub of the mode instead (cards are matched against the hub).
   */
  accessHubs?: Array<{ town: MapPoint; flight?: MapPoint; train?: MapPoint }>;
  /** Lower-case country name -> its main city and the cities to offer; estimate_commute answers like resolvePlace. */
  countryHubs?: Record<string, { hub: MapPoint; options: string[] }>;
  /** Lower-case alias -> the town estimate_commute reports as toCity / fromCity. */
  cities?: Record<string, string>;
}

class RegionError extends Error {
  constructor(
    public readonly field: string,
    public readonly value: string,
    public readonly suggestions: string[],
  ) {
    super(`'${value}' is a state or region. Pick a town in it.`);
  }
}

export function km(a: MapPoint, b: MapPoint): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const istDate = (iso: string) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);

/** A transport card with the fields the contract needs. */
export function card(input: {
  id: string;
  mode: 'train' | 'flight';
  name: string;
  amount: number;
  departAt: string;
  arriveAt: string;
  fromPoint: MapPoint;
  toPoint: MapPoint;
  travelClass?: string;
  valueState?: 'quote' | 'estimate';
}): TransportOption {
  const durationMin = Math.round((Date.parse(input.arriveAt) - Date.parse(input.departAt)) / 60000);
  return {
    id: input.id,
    mode: input.mode,
    name: input.name,
    travelClass: input.travelClass ?? (input.mode === 'flight' ? 'Economy' : '3A'),
    amount: input.amount,
    depart: input.departAt.slice(11, 16),
    arrive: input.arriveAt.slice(11, 16),
    departAt: input.departAt,
    arriveAt: input.arriveAt,
    duration: `${Math.floor(durationMin / 60)}h ${String(durationMin % 60).padStart(2, '0')}m`,
    durationMin,
    from: input.fromPoint.name,
    tag: '',
    tone: 'ok',
    note: '',
    valueState: input.valueState ?? (input.mode === 'flight' ? 'quote' : 'estimate'),
    retrievedAt: '2026-11-14T10:00:00.000Z',
    fromPoint: input.fromPoint,
    toPoint: input.toPoint,
  };
}

export function stay(id: string, name: string, amount: number, point: { lat: number; lng: number }): StayResult {
  return { id, name, subtitle: 'Hotel', amount, nights: 1, totalAmount: amount, valueState: 'quote', lat: point.lat, lng: point.lng };
}

export async function startFakeGateway(opts: FakeGatewayOptions): Promise<FakeGateway> {
  const calls: FakeGateway['calls'] = [];
  const resolve = (place: unknown, field = 'place'): MapPoint => {
    if (place && typeof place === 'object') return place as MapPoint;
    const text = String(place).toLowerCase();
    const region = opts.regions?.[text.trim()];
    if (region) throw new RegionError(field, String(place), region);
    const hit = Object.entries(opts.places).find(([alias]) => text.includes(alias));
    if (!hit) throw new Error(`fake gateway: unknown place '${String(place)}'`);
    return hit[1];
  };

  const handlers: Record<string, (body: any) => unknown> = {
    estimate_commute: (body) => {
      const countryHub = typeof body.to === 'string' ? opts.countryHubs?.[String(body.to).toLowerCase().trim()] : undefined;
      const from = resolve(body.from, 'from');
      const to = countryHub ? countryHub.hub : resolve(body.to, 'to');
      const cityOf = (p: unknown) => (typeof p === 'string' ? Object.entries(opts.cities ?? {}).find(([alias]) => p.toLowerCase().includes(alias))?.[1] : undefined);
      const toCity = countryHub ? countryHub.hub.name : cityOf(body.to);
      const fromCity = cityOf(body.from);
      const road = Math.round(km(from, to) * 1.25 * 10) / 10;
      const minutes = Math.max(5, Math.round((road / (road > 20 ? 45 : 25)) * 60));
      const country = (p: MapPoint) => opts.countries?.find((c) => km(c.point, p) <= 150)?.country;
      const fromCountry = country(from);
      const toCountry = country(to);
      return {
        fromPoint: from,
        toPoint: to,
        km: road,
        minutes,
        amount: Math.round(60 + road * 18),
        valueState: 'estimate',
        ...(fromCountry ? { fromCountry } : {}),
        ...(toCountry ? { toCountry } : {}),
        ...(toCity ? { toCity } : {}),
        ...(fromCity ? { fromCity } : {}),
        ...(countryHub ? { resolvedFrom: { to: { input: String(body.to).trim(), city: countryHub.hub.name, reason: 'country_hub', options: countryHub.options } } } : {}),
      };
    },
    search_transport: (body) => {
      const via = (p: MapPoint) => {
        const hub = opts.accessHubs?.find((h) => km(h.town, p) <= 20);
        return (hub && (body.mode === 'flight' ? hub.flight : body.mode === 'train' ? hub.train : undefined)) ?? p;
      };
      const from = via(resolve(body.from, 'from'));
      const to = via(resolve(body.to, 'to'));
      const cards = opts.timetable.filter(
        (c) =>
          c.mode === body.mode &&
          istDate(c.departAt) === body.date &&
          (!c.fromPoint || km(from, c.fromPoint) < 60) &&
          (!c.toPoint || km(to, c.toPoint) < 60),
      );
      return { title: `${body.mode} options`, subtitle: body.date, filters: [], cards };
    },
    search_stays: () => ({ stays: opts.stays }),
  };

  const server = http.createServer(
    withBackendEnvelope((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const tool = (req.url ?? '').split('/internal/tools/')[1]?.split('?')[0] ?? '';
        const body = raw ? JSON.parse(raw) : {};
        calls.push({ tool, body, auth: String(req.headers.authorization ?? '') });
        const handler = handlers[tool];
        try {
          if (!handler) throw new Error(`no tool ${tool}`);
          const out = handler(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(out));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          if (err instanceof RegionError) {
            const details = { field: err.field, value: err.value, reason: 'region', suggestions: err.suggestions };
            res.end(JSON.stringify({ status: 'failed', code: 'VALIDATION_FAILED', message: err.message, details }));
            return;
          }
          res.end(JSON.stringify({ error: (err as Error).message }));
        }
      });
    }),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
