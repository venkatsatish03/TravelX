import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./geo.js', () => ({ geocode: vi.fn() }));

import { geocode } from './geo.js';
import type { StationMatch } from './railradar.js';
import { stationPoint } from './trains.js';
import type { Place } from './types.js';

const bengaluru: Place = { name: 'Bengaluru', formatted: 'Bengaluru, Karnataka', city: 'Bengaluru', state: 'Karnataka', placeId: 'blr', lat: 12.9768, lng: 77.5901 };
const known: StationMatch[] = [
  { code: 'YPR', name: 'Yesvantpur Junction', km: 6.1, lat: 13.0237, lng: 77.5503 },
  { code: 'SBC', name: 'KSR Bengaluru', km: 1.9, lat: 12.9776, lng: 77.5684 },
];

beforeEach(() => vi.mocked(geocode).mockReset());

describe('stationPoint', () => {
  it('uses the known station for a matching code', async () => {
    expect(await stationPoint('sbc', 'KSR BENGALURU', known, bengaluru)).toEqual({ name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 });
    expect(geocode).not.toHaveBeenCalled();
  });

  it('geocodes the station name when the code is not known', async () => {
    vi.mocked(geocode).mockResolvedValue({ lat: 12.9941, lng: 77.6625 } as never);
    expect(await stationPoint('BNC', 'Bengaluru Cantonment', known, bengaluru)).toEqual({ name: 'Bengaluru Cantonment', lat: 12.9941, lng: 77.6625 });
    expect(geocode).toHaveBeenCalledWith('Bengaluru Cantonment railway station');
  });

  it('falls back to the nearest known station when the name cannot be geocoded, so the option is kept', async () => {
    vi.mocked(geocode).mockResolvedValue(null as never);
    expect(await stationPoint('KJM', 'Krishnarajapuram', known, bengaluru)).toEqual({ name: 'Krishnarajapuram', lat: 12.9776, lng: 77.5684 });
  });

  it('falls back to the searched place when no station is known and the geocode lands too far away', async () => {
    vi.mocked(geocode).mockResolvedValue({ lat: 17.385, lng: 78.4867 } as never);
    expect(await stationPoint('KJM', 'Krishnarajapuram', [], bengaluru)).toEqual({ name: 'Krishnarajapuram', lat: 12.9768, lng: 77.5901 });
  });
});
