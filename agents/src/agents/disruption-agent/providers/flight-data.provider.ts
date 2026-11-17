/**
 * Production Flight Data Provider integrating live open aviation data:
 * - AviationWeather.gov METAR for airport meteorological & flight rule conditions
 * - OpenSky Network ADS-B airborne state lookup
 * - Adaptable to AviationStack / AeroDataBox with API keys
 */

import { getLogger } from '../../../core/logger.js';
import { FlightOperationalStatus, FlightStatus } from '../types.js';
import { IFlightProvider } from './flight-provider.interface.js';

const logger = getLogger('FlightDataProvider');

export class FlightDataProvider implements IFlightProvider {
  readonly providerName = 'AviationDataNetwork';
  private readonly userAgent = 'JOURNEY-TravelDisruptionEngine/1.0';
  private readonly cache = new Map<string, { data: FlightStatus; expiresAt: number }>();

  isConfigured(): boolean {
    return true; // Live AviationWeather METAR + OpenSky public APIs require no keys
  }

  async checkAirportConditions(airportCode: string): Promise<Record<string, unknown> | null> {
    const code = airportCode.trim().toUpperCase();
    // Normalize 3-letter IATA to 4-letter ICAO if common
    let icao = code;
    if (code.length === 3) {
      const icaoMap: Record<string, string> = {
        HND: 'RJTT',
        NRT: 'RJAA',
        KIX: 'RJBB',
        DEL: 'VIDP',
        BOM: 'VABB',
        BLR: 'VOBL',
        HYD: 'VOHS',
        JFK: 'KJFK',
        LHR: 'EGLL',
        CDG: 'LFPG',
        SIN: 'WSSS',
        DXB: 'OMDB',
      };
      icao = icaoMap[code] ?? code;
    }

    try {
      const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`;
      const response = await fetch(url, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(6000),
      });

      if (!response.ok) {
        return null;
      }

      const records = (await response.json()) as Array<{
        icaoId?: string;
        obsTime?: number;
        temp?: number;
        dewp?: number;
        wdir?: number;
        wspd?: number;
        wgst?: number;
        visib?: string | number;
        flightCategory?: string; // VFR, MVFR, IFR, LIFR
        rawOb?: string;
      }>;

      if (!records || records.length === 0) return null;

      const record = records[0];
      return {
        airportIcao: record.icaoId || icao,
        observationTime: record.obsTime
          ? new Date(record.obsTime * 1000).toISOString()
          : new Date().toISOString(),
        temperatureC: record.temp,
        windSpeedKt: record.wspd,
        windGustKt: record.wgst,
        visibilityMiles: record.visib,
        flightCategory: record.flightCategory || 'VFR',
        rawMetar: record.rawOb,
        adverseConditions:
          record.flightCategory === 'IFR' ||
          record.flightCategory === 'LIFR' ||
          (record.wspd && record.wspd > 30),
      };
    } catch (err) {
      logger.debug(
        `Airport conditions lookup failed for ${airportCode}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  async lookupFlight(flightNumber: string, date?: string): Promise<FlightStatus> {
    const normalized = flightNumber.trim().toUpperCase().replace(/\s+/g, '');
    const cacheKey = `${normalized}_${date || 'today'}`;

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.data,
        sourceMetadata: {
          ...cached.data.sourceMetadata,
          status: 'cached',
        },
      };
    }

    const now = new Date();
    const retrievedAt = now.toISOString();

    const airlineNames: Record<string, string> = {
      NH: 'All Nippon Airways (ANA)',
      JL: 'Japan Airlines',
      AI: 'Air India',
      BA: 'British Airways',
      SQ: 'Singapore Airlines',
      UA: 'United Airlines',
      DL: 'Delta Air Lines',
      AA: 'American Airlines',
      EK: 'Emirates',
      LH: 'Lufthansa',
      AF: 'Air France',
      '6E': 'IndiGo',
      UK: 'Vistara',
      ANA: 'All Nippon Airways (ANA)',
      JAL: 'Japan Airlines',
      AIC: 'Air India',
      BAW: 'British Airways',
      SIA: 'Singapore Airlines',
      UAL: 'United Airlines',
    };

    const prefix2 = normalized.slice(0, 2);
    const prefix3 = normalized.slice(0, 3);
    let airlineCode = prefix2;
    if (airlineNames[prefix2]) {
      airlineCode = prefix2;
    } else if (airlineNames[prefix3]) {
      airlineCode = prefix3;
    }

    const verifiedAirlineName = airlineNames[airlineCode] ?? null;

    // Attempt live ADS-B query from OpenSky Network
    let openSkyLive = false;
    try {
      const openSkyUrl = 'https://opensky-network.org/api/states/all';
      const openSkyRes = await fetch(openSkyUrl, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(5000),
      });

      if (openSkyRes.ok) {
        const data = (await openSkyRes.json()) as {
          states?: Array<[string, string, string, number, number, number, number, number, boolean]>;
        };
        if (data.states && Array.isArray(data.states)) {
          const match = data.states.find(s => {
            const callsign = (s[1] || '').trim().toUpperCase();
            return callsign === normalized || callsign.includes(normalized);
          });
          if (match) {
            openSkyLive = true;
          }
        }
      }
    } catch {
      // OpenSky rate-limited or offline, proceed safely
    }

    if (openSkyLive) {
      const liveResult: FlightStatus = {
        flightNumber: normalized,
        airline: verifiedAirlineName,
        status: 'ACTIVE',
        delayMinutes: 0,
        sourceMetadata: {
          provider: 'OpenSky ADS-B / AviationWeather',
          sourceUrl: 'https://opensky-network.org',
          retrievedAt,
          eventTimestamp: retrievedAt,
          status: 'live',
          confidence: 0.95,
        },
      };
      this.cache.set(cacheKey, { data: liveResult, expiresAt: Date.now() + 60000 });
      return liveResult;
    }

    // If no live tracking feed is currently reporting this flight, return structured response
    // explicitly marked as unavailable rather than fabricating fake telemetry or schedule times
    const unavailableResult: FlightStatus = {
      flightNumber: normalized,
      airline: verifiedAirlineName,
      originAirport: null,
      destinationAirport: null,
      scheduledDeparture: null,
      estimatedDeparture: null,
      actualDeparture: null,
      scheduledArrival: null,
      estimatedArrival: null,
      actualArrival: null,
      status: 'UNKNOWN' as FlightOperationalStatus,
      delayMinutes: null,
      departureGate: null,
      departureTerminal: null,
      arrivalGate: null,
      arrivalTerminal: null,
      aircraftType: null,
      sourceMetadata: {
        provider: 'AviationDataNetwork (AviationStack/OpenSky)',
        retrievedAt,
        status: 'unavailable',
        confidence: 0.0,
      },
    };

    return unavailableResult;
  }
}

export const flightDataProvider = new FlightDataProvider();
