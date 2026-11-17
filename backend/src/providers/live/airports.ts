import { readFileSync } from 'node:fs';
import type { MapPoint } from '../../shared/contracts/journey.js';

/**
 * The world's commercial airports by IATA code, bundled from OurAirports (src/providers/data/airports.json: large
 * and medium airports, and small ones with scheduled service, that have an IATA code). Every flight card gets its
 * airports' points from here first, so a flight abroad (HKT, KUL, DPS, DXB) is never dropped for missing coordinates.
 */
export interface Airport {
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
}

type Row = [name: string, city: string, country: string, lat: number, lng: number];

let table: Record<string, Row> | null = null;

function rows(): Record<string, Row> {
  if (!table) {
    const file = new URL('../data/airports.json', import.meta.url);
    table = (JSON.parse(readFileSync(file, 'utf8')) as { airports: Record<string, Row> }).airports;
  }
  return table;
}

/** The city a traveller knows an airport by, where OurAirports names the municipality it stands in (KUL is in Sepang). */
const CITY_NAMES: Record<string, string> = {
  KUL: 'Kuala Lumpur',
  DPS: 'Denpasar',
  BKK: 'Bangkok',
  DMK: 'Bangkok',
  SIN: 'Singapore',
  HYD: 'Hyderabad',
  BLR: 'Bengaluru',
  DEL: 'New Delhi',
  BOM: 'Mumbai',
  MAA: 'Chennai',
  CCU: 'Kolkata',
  COK: 'Kochi',
  GOI: 'Goa',
  GOX: 'Goa',
  MLE: 'Malé',
  CMB: 'Colombo',
  SGN: 'Ho Chi Minh City',
  HAN: 'Hanoi',
  NRT: 'Tokyo',
  HND: 'Tokyo',
};

export function airportByIata(code: string | undefined | null): Airport | null {
  const iata = code?.trim().toUpperCase();
  if (!iata || !/^[A-Z]{3}$/.test(iata)) return null;
  const row = rows()[iata];
  if (!row) return null;
  const [name, city, country, lat, lng] = row;
  return { iata, name, city: CITY_NAMES[iata] ?? (city || name), country, lat, lng };
}

/** The airport as a map point, named as the card names it (else the table's name). */
export function airportPoint(code: string | undefined | null, name?: string): MapPoint | null {
  const airport = airportByIata(code);
  return airport ? { name: name?.trim() || airport.name, lat: airport.lat, lng: airport.lng } : null;
}

/** "Kuala Lumpur" for KUL; the code itself when it is not in the table. */
export function airportCity(code: string): string {
  return airportByIata(code)?.city ?? code;
}
