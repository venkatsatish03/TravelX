import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookablePlans } from '../testing/booking-world.js';
import { fakeApis } from '../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../testing/memory-db.js';
import { syntheticWorld } from '../testing/world.js';
import { toolSchemas, type ToolContext } from '../shared/contracts/tools.js';

vi.mock('../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('./live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { Trip, User } = await import('../shared/models.js');
const { createTrip, savePlanVersion } = await import('../modules/trips/trips.service.js');
const { confirmApproval, createApproval } = await import('../modules/approvals/approvals.service.js');
const { createBooking } = await import('../modules/booking/booking.service.js');
const { toolHandlers } = await import('./tools.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

function amountsIn(value: unknown, path = '$'): [string, unknown][] {
  if (Array.isArray(value)) return value.flatMap((v, i) => amountsIn(v, `${path}[${i}]`));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) =>
    /amount|total|budget|price|fare/i.test(key) && !/At$/.test(key) && typeof v !== 'object' ? [[`${path}.${key}`, v] as [string, unknown]] : amountsIn(v, `${path}.${key}`),
  );
}

let tripId: string;
let ctx: ToolContext;
let world: ReturnType<typeof syntheticWorld>;
let apis: ReturnType<typeof fakeApis>;

beforeAll(startMemoryDb);
afterAll(async () => {
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  world = syntheticWorld();
  world.flights = world.flights.map((f, i) => ({ ...f, price: f.price + [0.4, 0.5, 0.99][i % 3]! }));
  world.hotelPrices = world.hotelPrices.map((p) => p + 0.49);
  apis = fakeApis(world);
  vi.stubGlobal('fetch', apis.fetch);
  const user = await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' });
  ({ id: tripId } = await createTrip(
    { origin: 'Hyderabad', destination: 'Chennai', startDate: inDays(3), endDate: inDays(5), deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: 8000, purpose: 'leisure' },
    String(user._id),
  ));
  ctx = { userId: String(user._id), tripId, correlationId: 'test' };
});

describe('tool money', () => {
  it('every amount the tools return is a whole number of rupees, even from fractional provider prices', async () => {
    const outputs = {
      train: await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'train' }, ctx),
      flight: await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'flight' }, ctx),
      stays: await toolHandlers.search_stays({ tripId, near: 'Chennai', checkIn: inDays(3), checkOut: inDays(5) }, ctx),
    };
    toolSchemas.search_transport.output.parse(outputs.train);
    toolSchemas.search_transport.output.parse(outputs.flight);
    toolSchemas.search_stays.output.parse(outputs.stays);

    const amounts = amountsIn(outputs);
    expect(outputs.train.cards.length).toBeGreaterThan(0);
    expect(outputs.flight.cards.length).toBeGreaterThan(0);
    expect(outputs.stays.stays.length).toBeGreaterThan(0);
    expect(amounts.filter(([, v]) => !Number.isInteger(v))).toEqual([]);
    expect(amounts.length).toBeGreaterThanOrEqual(outputs.train.cards.length + outputs.flight.cards.length + outputs.stays.stays.length);
  });

  it('uses the SerpApi rupee price rounded to the nearest rupee, with no ×100', async () => {
    const { cards } = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'flight' }, ctx);
    for (const card of cards) {
      const source = world.flights.find((f) => card.name.endsWith(f.number));
      expect(card.amount).toBe(Math.round(source!.price));
    }
    const { stays } = await toolHandlers.search_stays({ tripId, near: 'Chennai', checkIn: inDays(3), checkOut: inDays(5) }, ctx);
    const rounded = world.hotelPrices.map(Math.round);
    expect(stays.every((s) => rounded.includes(s.amount))).toBe(true);
  });

  it('approval totals and get_booking_status amounts are whole rupees', async () => {
    await savePlanVersion(tripId, bookablePlans(tripId), ctx.userId);
    const { approval } = await createApproval(ctx.userId, { tripId, planId: `${tripId}-recommended` });
    const confirmed = await confirmApproval(ctx.userId, approval.id);
    await createBooking(ctx.userId, 'money-main-0001', { approvalId: approval.id, legId: 'main' });
    await createBooking(ctx.userId, 'money-stay-0001', { approvalId: approval.id, legId: 'stay' });
    const status = await toolHandlers.get_booking_status({ tripId }, ctx);
    toolSchemas.get_booking_status.output.parse(status);

    expect(confirmed.total).toBe((1675 + 3000) * 2);
    expect(status.bookings.map((b) => b.amount).sort((a, b) => a - b)).toEqual([3350, 6000]);
    const amounts = amountsIn({ confirmed, status });
    expect(amounts.filter(([, v]) => !Number.isInteger(v))).toEqual([]);
  });
});

describe('past travel dates', () => {
  it('search_transport, search_stays and estimate_commute return nothing with "Travel date has passed" and call no API', async () => {
    const before = { ...apis.calls };
    for (const mode of ['train', 'flight', 'bus'] as const) {
      const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(-1), mode }, ctx);
      expect(out).toMatchObject({ cards: [], filters: [], note: 'Travel date has passed' });
    }
    expect(await toolHandlers.search_stays({ tripId, near: 'Chennai', checkIn: inDays(-1), checkOut: inDays(1) }, ctx)).toEqual({ stays: [], note: 'Travel date has passed' });
    const home = { name: 'Home', lat: 17.39, lng: 78.49 };
    const station = { name: 'Hyderabad Central', lat: 17.4, lng: 78.5 };
    expect(await toolHandlers.estimate_commute({ tripId, from: home, to: station, mode: 'cab', departAt: `${inDays(-1)}T09:00:00+05:30` }, ctx)).toMatchObject({ amount: null, note: 'Travel date has passed' });
    expect(apis.calls).toEqual(before);
  });

  it('today is not in the past', async () => {
    const { datePassed } = await import('./index.js');
    const now = new Date('2026-11-12T20:00:00Z');
    expect(datePassed('2026-11-12', now)).toBe(true);
    expect(datePassed('2026-11-13', now)).toBe(false);
    expect(datePassed('2026-11-12', new Date('2026-11-12T18:00:00Z'))).toBe(false);
  });
});

describe('places that are states or regions', () => {
  it('search_transport to Delhi searches New Delhi and says so in resolvedFrom', async () => {
    const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Delhi', date: inDays(3), mode: 'bus' }, ctx);
    const parsed = toolSchemas.search_transport.output.parse(out);
    expect(parsed.title).toBe('Buses to New Delhi');
    expect(parsed.resolvedFrom).toEqual({ to: { input: 'Delhi', city: 'New Delhi', reason: 'region_hub' } });
  });

  it('search_transport leaves resolvedFrom out when nothing was swapped', async () => {
    const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'bus' }, ctx);
    expect(toolSchemas.search_transport.output.parse(out).resolvedFrom).toBeUndefined();
  });

  it('search_stays near Kerala searches Kochi and says so in resolvedFrom', async () => {
    const out = await toolHandlers.search_stays({ tripId, near: 'Kerala', checkIn: inDays(3), checkOut: inDays(5) }, ctx);
    expect(toolSchemas.search_stays.output.parse(out).resolvedFrom).toEqual({ near: { input: 'Kerala', city: 'Kochi', reason: 'region_hub' } });
  });
});
