import type { PlaceInput, ToolHandlers } from '../shared/contracts/tools.js';
import { bookingsForTrip } from '../modules/booking/booking.service.js';
import { findTrip, travellersOf } from '../modules/trips/trips.service.js';
import { DATE_PASSED, accessFor, accessNote, datePassed, estimateCommute, placeFor, resolvePlace, searchStays, searchTransport, type Place, type ResolvedFrom } from './index.js';
import { daysBetween } from './live/ist.js';
import type { MapPoint } from '../shared/contracts/journey.js';
import { readToolHandlers } from './read-tools.js';
import { countryOf } from './live/world-places.js';

const PASSED_TITLES = { train: 'Trains', flight: 'Flights', bus: 'Buses' } as const;

/** `{ field: resolvedFrom }` for the places that were swapped for a hub, or {} when none were. */
function resolvedFields<K extends string>(places: Record<K, Place>): { resolvedFrom?: Partial<Record<K, ResolvedFrom>> } {
  const swapped = Object.entries(places).flatMap(([field, place]) => ((place as Place).resolvedFrom ? [[field, (place as Place).resolvedFrom]] : []));
  return swapped.length ? { resolvedFrom: Object.fromEntries(swapped) as Partial<Record<K, ResolvedFrom>> } : {};
}

async function pointFor(input: PlaceInput, field: string): Promise<{ point: MapPoint; country: string | null; place?: Place }> {
  if (typeof input !== 'string') return { point: input, country: countryOf(input) };
  const place = await resolvePlace(input, field);
  return { point: { name: place.name, lat: place.lat, lng: place.lng }, country: countryOf(place), place };
}

export const toolHandlers: ToolHandlers = {
  async search_transport(input) {
    const trip = await findTrip(input.tripId);
    if (datePassed(input.date)) return { title: PASSED_TITLES[input.mode], subtitle: input.date, note: DATE_PASSED, filters: [], cards: [] };
    const [typedFrom, typedTo] = await Promise.all([placeFor(input.from, 'from'), placeFor(input.to, 'to')]);
    // A town with no airport or station for this mode is searched from or to the nearest hub that has one.
    const [origin, destination] = await Promise.all([accessFor(typedFrom, input.mode), accessFor(typedTo, input.mode)]);
    const query = { origin, destination, date: input.date, deadline: input.arriveBy ?? null, travellers: travellersOf(trip) };
    const window = { ...(input.departAfter ? { departAfter: input.departAfter } : {}), ...(input.arriveBy ? { arriveBy: input.arriveBy } : {}) };
    const { warnings: _warnings, ...found } = await searchTransport(query, input.mode, window);
    const access = accessNote([origin, destination], input.mode);
    const search = { ...found, ...(access ? { note: found.note ? `${access}. ${found.note}` : access } : {}), ...resolvedFields({ from: origin, to: destination }) };
    if (!input.travelClass || !search.filters.includes(input.travelClass)) return search;
    return { ...search, filters: [input.travelClass, ...search.filters.filter((f) => f !== input.travelClass)] };
  },

  async search_stays(input) {
    const trip = await findTrip(input.tripId);
    if (datePassed(input.checkIn)) return { stays: [], note: DATE_PASSED };
    const near = await placeFor(input.near, 'near');
    const nights = daysBetween(input.checkIn, input.checkOut);
    const { stays, warnings } = await searchStays(near, input.checkIn, nights, travellersOf(trip));
    return {
      stays: stays.map(({ id, name, subtitle, amount, valueState, handoffUrl, lat, lng }) => ({
        id,
        name,
        subtitle,
        amount,
        nights,
        totalAmount: amount * nights,
        valueState,
        handoffUrl,
        ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
      })),
      ...(warnings[0] ? { note: warnings[0] } : {}),
      ...resolvedFields({ near }),
    };
  },

  async estimate_commute(input) {
    await findTrip(input.tripId);
    const [from, to] = await Promise.all([pointFor(input.from, 'from'), pointFor(input.to, 'to')]);
    const typed = { ...(from.place ? { from: from.place } : {}), ...(to.place ? { to: to.place } : {}) } as Record<'from' | 'to', Place>;
    return {
      fromPoint: from.point,
      toPoint: to.point,
      ...(await estimateCommute(from.point, to.point, input.mode, input.departAt)),
      ...(from.country ? { fromCountry: from.country } : {}),
      ...(to.country ? { toCountry: to.country } : {}),
      ...(from.place ? { fromCity: from.place.city } : {}),
      ...(to.place ? { toCity: to.place.city } : {}),
      ...resolvedFields(typed),
    };
  },

  async get_booking_status(input) {
    const trip = await findTrip(input.tripId);
    return { bookings: await bookingsForTrip(String(trip._id)) };
  },

  ...readToolHandlers,
};
