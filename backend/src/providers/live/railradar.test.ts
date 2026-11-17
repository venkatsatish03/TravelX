import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Place } from './types.js';

const flags = vi.hoisted(() => ({ plan: 'free' as 'free' | 'paid' }));
const cachedAt = vi.hoisted(() => ({ byKind: {} as Record<string, string> }));

vi.mock('../../shared/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/config.js')>();
  return { ...real, config: Object.create(real.config, { RAILRADAR_PLAN: { get: () => flags.plan } }) };
});

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_p: string, k: unknown, fn: () => Promise<unknown>) => ({
    value: await fn(),
    retrievedAt: cachedAt.byKind[String((k as unknown[])[0])] ?? '2026-11-10T10:00:00.000Z',
    fromCache: false,
  })),
}));

const { findStations, trainsBetween, fare, schedule, routeDistanceKm, liveStatus, liveStatusOf } = await import('./railradar.js');
const { searchTrains, FARES_FROM_TABLE_WARNING } = await import('./trains.js');
const { railFare } = await import('./rail-fares.js');

const origin: Place = { name: 'Origin', formatted: 'Origin', lat: 17.49, lng: 78.38, city: 'Origin City', state: 'S', placeId: 'osm:n1' };
const dest: Place = { name: 'Dest', formatted: 'Dest', lat: 13.08, lng: 80.27, city: 'Dest', state: 'S', placeId: 'osm:n2' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function station(code: string, lat: number, lng: number, haltCount: number) {
  return { code, name: `${code} Junction`, city: null, popularity: 1, isActive: true, lat, lng, haltCount };
}

function betweenTrain(number: string, dep: string, arr: string, arrDay: number, extra: { type?: string; name?: string; distance?: number | undefined } = {}) {
  return {
    train: { number, name: extra.name ?? `Test Express ${number}`, type: extra.type ?? 'Mail/Express', runDays: ['wed'], runningDaysBitmap: 4 },
    from: { code: 'AAA', name: 'AAA Junction', city: null, departure: dep, day: 1, sequence: 1 },
    to: { code: 'BBB', name: 'BBB Central', city: null, arrival: arr, day: arrDay, sequence: 9 },
    distance: 'distance' in extra ? extra.distance : 700,
    duration: 780,
    totalHaltsBetween: 8,
  };
}

function scheduleBody(number: string, classes: string[], route: Array<[string, number]> = [['AAA', 0], ['BBB', 700]]) {
  return {
    success: true,
    data: {
      train: { number, name: 'T', type: 'Mail/Express', classes, availableClasses: classes },
      route: route.map(([code, distance], i) => ({ sequence: i + 1, station: { code, name: code }, isHalt: true, distance })),
    },
  };
}

type Route = (url: URL) => Response | Promise<Response>;

function stubFetch(route: Route) {
  const fetchMock = vi.fn(async (input: URL, _init?: RequestInit) => route(new URL(String(input))));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function calls(fetchMock: ReturnType<typeof stubFetch>, test: (url: URL) => boolean): number {
  return fetchMock.mock.calls.filter(([u]) => test(new URL(String(u)))).length;
}

const isFare = (url: URL) => url.pathname.endsWith('/fare');
const isSchedule = (url: URL) => /^\/v1\/trains\/\d+$/.test(url.pathname);

beforeEach(() => {
  flags.plan = 'free';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('findStations', () => {
  it('returns the 2 nearest major stations and skips tiny halts', async () => {
    const fetchMock = stubFetch(() =>
      json({
        success: true,
        data: [
          station('FAR', 17.9, 78.9, 400),
          station('TINY', 17.495, 78.385, 3),
          station('NEAR', 17.45, 78.4, 120),
          station('MID', 17.43, 78.5, 300),
          { ...station('OFF', 17.49, 78.38, 500), isActive: false },
        ],
      }),
    );

    expect((await findStations(origin)).map((s) => s.code)).toEqual(['NEAR', 'MID']);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.railradar.in/v1/lookup/search/stations?q=Origin+City&limit=20');
    expect(init?.headers).toMatchObject({ 'X-Api-Key': 'test-railradar-key' });
  });

  it('retries with the first word of a multi-word city when nothing is found', async () => {
    const fetchMock = stubFetch((url) => json({ data: url.searchParams.get('q') === 'Origin' ? [station('ORG', 17.48, 78.37, 50)] : [] }));
    expect((await findStations(origin)).map((s) => s.code)).toEqual(['ORG']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('trainsBetween', () => {
  it('maps times to +05:30 ISO with the day offset, and keeps type and distance', async () => {
    const fetchMock = stubFetch(() => json({ success: true, data: { trains: [betweenTrain('12345', '17:30', '06:40', 2, { type: 'Superfast Express', distance: 796.6 })], count: 1 } }));
    const { trains, retrievedAt } = await trainsBetween('AAA', 'BBB', '2026-11-11');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://api.railradar.in/v1/trains/between/AAA/BBB?date=2026-11-11&byCity=true');
    expect(retrievedAt).toBe('2026-11-10T10:00:00.000Z');
    expect(trains[0]).toMatchObject({
      number: '12345',
      type: 'Superfast Express',
      departAt: '2026-11-11T17:30:00+05:30',
      arriveAt: '2026-11-12T06:40:00+05:30',
      durationMin: 790,
      distanceKm: 796.6,
    });
  });

  it('treats an unknown station as no trains', async () => {
    stubFetch(() => json({ success: false, error: { code: 'STATION_NOT_FOUND', message: 'x' } }, 404));
    expect((await trainsBetween('ZZZ', 'BBB', '2026-11-11')).trains).toEqual([]);
  });

  it('a 5xx is a provider failure', async () => {
    stubFetch(() => json({ success: false }, 503));
    await expect(trainsBetween('AAA', 'BBB', '2026-11-11')).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('schedule', () => {
  it('reads classes and route distances from /v1/trains/{number}', async () => {
    const fetchMock = stubFetch(() => json(scheduleBody('12345', ['1A', '2A', '3A', 'SL'], [['AAA', 12], ['MID', 300], ['BBB', 808.5]])));
    const sched = await schedule('12345');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://api.railradar.in/v1/trains/12345');
    expect(sched?.classes).toEqual(['1A', '2A', '3A', 'SL']);
    expect(routeDistanceKm(sched!, 'aaa', 'BBB')).toBe(796.5);
    expect(routeDistanceKm(sched!, 'BBB', 'AAA')).toBeNull();
  });
});

describe('fare (paid plan endpoint)', () => {
  it('returns the total fare in whole rupees', async () => {
    const fetchMock = stubFetch(() => json({ success: true, data: { breakdown: { totalFare: 1235 } } }));
    expect(await fare('12345', 'AAA', 'BBB', '3A', '2026-11-11')).toEqual({ amount: 1235, retrievedAt: '2026-11-10T10:00:00.000Z' });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://api.railradar.in/v1/trains/12345/fare?source=AAA&destination=BBB&journeyDate=2026-11-11&classCode=3A&quotaCode=GN',
    );
  });
});

describe('searchTrains', () => {
  function routes(
    trains: unknown[],
    classesFor: (train: string) => string[] | null,
    fareFor: (cls: string) => Response = () => json({}, 404),
    routeFor?: (train: string) => Array<[string, number]>,
  ): Route {
    return (url) => {
      if (url.pathname.endsWith('/lookup/search/stations')) {
        const q = url.searchParams.get('q');
        return json({ data: q === 'Dest' ? [station('BBB', 13.08, 80.27, 200)] : [station('AAA', 17.45, 78.4, 200)] });
      }
      if (url.pathname.includes('/trains/between/')) return json({ data: { trains } });
      if (isFare(url)) return fareFor(url.searchParams.get('classCode') ?? '');
      const number = url.pathname.split('/')[3] ?? '';
      const classes = classesFor(number);
      return classes ? json(scheduleBody(number, classes, routeFor?.(number))) : json({ success: false, error: { code: 'TRAIN_NOT_FOUND' } }, 404);
    };
  }

  it('free plan: prices only the classes the train has, from the IR table, as estimates', async () => {
    const fetchMock = stubFetch(routes([betweenTrain('12760', '18:00', '06:55', 2, { type: 'Superfast Express', distance: 796.6 })], () => ['2A', '3A', 'SL']));
    const { options, warnings } = await searchTrains(origin, dest, '2026-11-11', '2026-11-12T10:00:00+05:30');

    expect(warnings).toEqual([]);
    expect(calls(fetchMock, isFare)).toBe(0);
    expect(options.map((o) => o.travelClass)).toEqual(['SL', '3A', '2A']);
    const threeA = options.find((o) => o.travelClass === '3A');
    expect(threeA).toMatchObject({
      name: '12760 Test Express 12760',
      amount: 1190,
      tag: 'Fare per IR table',
      note: 'Seats not checked',
      tone: 'wait',
      valueState: 'estimate',
      depart: '18:00',
      arrive: '06:55',
    });
  });

  it('uses the route distance when trains-between has none', async () => {
    stubFetch(routes([betweenTrain('11111', '18:00', '06:00', 2, { distance: undefined })], () => ['3A'], undefined, () => [['AAA', 100], ['BBB', 900]]));
    const { options } = await searchTrains(origin, dest, '2026-11-11', null);
    expect(options[0]?.amount).toBe(railFare({ cls: '3A', distanceKm: 800, superfast: false })?.totalRupees);
  });

  it('leaves out trains that need a separate fare table, with the warning', async () => {
    stubFetch(routes([betweenTrain('12437', '16:00', '05:00', 2, { type: 'rajdhani', name: 'Secunderabad Rajdhani' }), betweenTrain('22222', '18:00', '06:00', 2)], () => ['3A']));
    const { options, warnings } = await searchTrains(origin, dest, '2026-11-11', null);
    expect(options.map((o) => o.name)).toEqual(['22222 Test Express 22222']);
    expect(warnings).toEqual(['12437 Secunderabad Rajdhani: Fare table for this train type not loaded yet']);
  });

  it('skips a train whose classes are not listed, with a warning', async () => {
    stubFetch(routes([betweenTrain('33333', '18:00', '06:00', 2)], () => null));
    const { options, warnings } = await searchTrains(origin, dest, '2026-11-11', null);
    expect(options).toEqual([]);
    expect(warnings[0]).toMatch(/Classes for 33333 .* not listed/);
  });

  it('prefers trains that meet the deadline and looks at no more than 3', async () => {
    const trains = [
      betweenTrain('11111', '20:00', '11:30', 2),
      betweenTrain('22222', '18:00', '06:00', 2),
      betweenTrain('33333', '19:00', '07:00', 2),
      betweenTrain('44444', '21:00', '08:00', 2),
      betweenTrain('55555', '21:30', '09:00', 2),
    ];
    const fetchMock = stubFetch(routes(trains, () => ['3A']));
    const { options } = await searchTrains(origin, dest, '2026-11-11', '2026-11-12T10:00:00+05:30');
    expect(options.map((o) => o.name.slice(0, 5))).toEqual(['44444', '55555', '22222']);
    expect(calls(fetchMock, isSchedule)).toBe(3);
  });

  it('paid plan: uses live fares, and falls back to the IR table if the endpoint is plan-gated', async () => {
    flags.plan = 'paid';
    const live = stubFetch(routes([betweenTrain('12760', '18:00', '06:55', 2)], () => ['3A'], () => json({ data: { breakdown: { totalFare: 1190 } } })));
    const first = await searchTrains(origin, dest, '2026-11-11', null);
    expect(first.options[0]).toMatchObject({ amount: 1190, valueState: 'quote', tag: 'Live fare' });
    expect(calls(live, isFare)).toBe(1);

    const gatedFetch = stubFetch(routes([betweenTrain('12760', '18:00', '06:55', 2)], () => ['3A', '2A'], () => json({ success: false, error: { code: 'PLAN_UPGRADE_REQUIRED' } }, 403)));
    const gated = await searchTrains(origin, dest, '2026-11-11', null);
    expect(gated.options.every((o) => o.valueState === 'estimate')).toBe(true);
    expect(gated.options).toHaveLength(2);
    expect(gated.warnings).toContain(FARES_FROM_TABLE_WARNING);
    expect(calls(gatedFetch, isFare)).toBe(1);
  });

  it('keeps retrievedAt as the timetable fetch time and stamps fareComputedAt when the fare is worked out', async () => {
    cachedAt.byKind = { between: '2026-11-05T09:00:00.000Z', fare: '2026-11-10T08:00:00.000Z' };
    try {
      stubFetch(routes([betweenTrain('12760', '18:00', '06:55', 2)], () => ['3A']));
      const before = Date.now();
      const table = await searchTrains(origin, dest, '2026-11-11', null);
      expect(table.options[0]?.retrievedAt).toBe('2026-11-05T09:00:00.000Z');
      expect(Date.parse(table.options[0]?.fareComputedAt ?? '')).toBeGreaterThanOrEqual(before);

      flags.plan = 'paid';
      stubFetch(routes([betweenTrain('12760', '18:00', '06:55', 2)], () => ['3A'], () => json({ data: { breakdown: { totalFare: 1190 } } })));
      const live = await searchTrains(origin, dest, '2026-11-11', null);
      expect(live.options[0]).toMatchObject({ retrievedAt: '2026-11-05T09:00:00.000Z', fareComputedAt: '2026-11-10T08:00:00.000Z', valueState: 'quote' });
    } finally {
      cachedAt.byKind = {};
    }
  });

  it('returns a warning and no options when there are no direct trains', async () => {
    stubFetch(routes([], () => ['3A']));
    const result = await searchTrains(origin, dest, '2026-11-11', null);
    expect(result.options).toEqual([]);
    expect(result.warnings[0]).toMatch(/No direct trains/);
  });
});

describe('liveStatus (GET /v1/trains/{number}/live, from the RailRadar docs)', () => {
  // The documented example, trimmed to the fields the adapter reads plus a few it ignores.
  const documented = {
    success: true,
    data: {
      trainNumber: '12919',
      trainName: 'Malwa SF Express',
      startDate: '2026-11-02',
      lastUpdatedAt: '2026-11-02T14:01:51+05:30',
      status: 'running',
      isLive: true,
      trackingMode: 'real-time',
      delayMinutes: 4,
      currentLocation: { stationCode: 'UJN', sequence: 19, status: 'at-station', isHalt: true, speedKmh: 0, delayMinutes: 4 },
      route: [],
      exceptions: [],
    },
    meta: { traceId: '550e8400-e29b-41d4-a716-446655440000', timestamp: '2026-11-02T14:02:28+05:30', executionTime: 21, source: 'hybrid' },
  };

  afterEach(() => vi.unstubAllGlobals());

  it('calls /trains/{number}/live with ?date= and reads delayMinutes, status and lastUpdatedAt', async () => {
    const fetchMock = stubFetch(() => json(documented));
    expect(await liveStatus('12919', '2026-11-02')).toEqual({ number: '12919', delayMin: 4, cancelled: false, status: 'running', lastUpdatedAt: '2026-11-02T14:01:51+05:30', retrievedAt: '2026-11-10T10:00:00.000Z' });
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect([url.pathname, url.searchParams.get('date'), url.searchParams.has('journeyDate')]).toEqual(['/v1/trains/12919/live', '2026-11-02', false]);
  });

  it('a CANCELLED exception (directly or inside MULTIPLE) is a cancellation; DIVERTED or RESCHEDULED is not', () => {
    const withExceptions = (exceptions: unknown[]) => liveStatusOf('12919', { ...documented, data: { ...documented.data, exceptions } });
    expect(withExceptions([{ type: 'CANCELLED', message: 'This train service has been cancelled/discontinued.' }]).cancelled).toBe(true);
    expect(withExceptions([{ type: 'MULTIPLE', message: 'x', multipleExceptions: [{ type: 'DIVERTED' }, { type: 'CANCELLED' }] }]).cancelled).toBe(true);
    expect(withExceptions([{ type: 'DIVERTED', message: 'x' }, { type: 'RESCHEDULED', message: 'y' }]).cancelled).toBe(false);
  });

  it('falls back to currentLocation.delayMinutes, and null when neither is there (e.g. not started)', () => {
    expect(liveStatusOf('1', { data: { status: 'running', currentLocation: { delayMinutes: 37 } } }).delayMin).toBe(37);
    expect(liveStatusOf('1', { data: { status: 'not-started' } })).toMatchObject({ delayMin: null, status: 'not-started', cancelled: false });
  });

  it('404 TRAIN_NOT_FOUND and 422 TRAIN_NOT_RUNNING give null, not an error', async () => {
    stubFetch(() => json({ success: false, error: { code: 'TRAIN_NOT_FOUND' } }, 404));
    expect(await liveStatus('99999', '2026-11-02')).toBeNull();
    stubFetch(() => json({ success: false, error: { code: 'TRAIN_NOT_RUNNING', candidates: [] } }, 422));
    expect(await liveStatus('12919', '2026-11-03')).toBeNull();
  });
});
