import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decodeDates, encodeDates, FixtureStore } from './fixtures.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fixtures-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('date tokens', () => {
  it('dates become offsets from the anchor day and back, in plain dates and ISO times', () => {
    const text = '{"date":"2026-11-15","departAt":"2026-11-14T19:05:00+05:30","old":"1999-01-01","train":"12785"}';
    const encoded = encodeDates(text, '2026-11-14');
    expect(encoded).toBe('{"date":"@D+1@","departAt":"@D+0@T19:05:00+05:30","old":"1999-01-01","train":"12785"}');
    expect(decodeDates(encoded, '2026-11-20')).toBe('{"date":"2026-11-21","departAt":"2026-11-20T19:05:00+05:30","old":"1999-01-01","train":"12785"}');
    expect(decodeDates(encodeDates('2026-12-31 to 2027-01-02', '2026-12-30'), '2027-02-27')).toBe('2027-02-28 to 2027-03-02');
  });
});

describe('FixtureStore', () => {
  it('a recorded answer replays on a later day with its dates moved by the same number of days', () => {
    const dir = tempDir();
    const recorder = new FixtureStore({ mode: 'record', dir, today: () => '2026-11-14' });
    recorder.record('serpapi', ['flights', 'BLR', 'NMI', '2026-11-16'], [{ departAt: '2026-11-16T05:35:00+05:30', price: 19935 }]);

    const sameDay = new FixtureStore({ mode: 'replay', dir, today: () => '2026-11-14' });
    expect(sameDay.replay('serpapi', ['flights', 'BLR', 'NMI', '2026-11-16'])).toEqual([{ departAt: '2026-11-16T05:35:00+05:30', price: 19935 }]);

    const weekLater = new FixtureStore({ mode: 'replay', dir, today: () => '2026-11-21' });
    expect(weekLater.replay('serpapi', ['flights', 'BLR', 'NMI', '2026-11-23'])).toEqual([{ departAt: '2026-11-23T05:35:00+05:30', price: 19935 }]);
  });

  it('a key that was never recorded is PROVIDER_UNAVAILABLE with reason fixture_missing', () => {
    const store = new FixtureStore({ mode: 'replay', dir: tempDir(), today: () => '2026-11-14' });
    expect(() => store.replay('railradar', ['between', 'HYB', 'SBC', '2026-11-15'])).toThrow(expect.objectContaining({ code: 'PROVIDER_UNAVAILABLE', details: expect.objectContaining({ reason: 'fixture_missing', provider: 'railradar' }) }));
  });

  it('secrets are redacted from recorded values, and files live under the provider name', () => {
    const dir = tempDir();
    const store = new FixtureStore({ mode: 'record', dir, today: () => '2026-11-14', secrets: ['serp-secret-key-123'] });
    store.record('serpapi', ['hotels', 'hotels in Goa', '2026-11-15', '2026-11-16', 2], { link: 'https://x.test/?api_key=serp-secret-key-123', name: 'Hotel' });
    const [file] = readdirSync(join(dir, 'serpapi'));
    const text = readFileSync(join(dir, 'serpapi', file!), 'utf8');
    expect(text).not.toContain('serp-secret-key-123');
    expect(JSON.parse(text)).toEqual({ provider: 'serpapi', key: ['hotels', 'hotels in Goa', '@D+1@', '@D+2@', 2], value: { link: 'https://x.test/?api_key=[redacted]', name: 'Hotel' } });
  });

  it('off and replay never write, and record or replay need a directory', () => {
    const dir = tempDir();
    new FixtureStore({ mode: 'off', dir }).record('osrm', ['route'], { km: 1 });
    new FixtureStore({ mode: 'replay', dir }).record('osrm', ['route'], { km: 1 });
    expect(readdirSync(dir)).toEqual([]);
    expect(() => new FixtureStore({ mode: 'replay' })).toThrow(/PROVIDER_FIXTURES_DIR/);
  });
});
