/**
 * The one wall clock for every time-based rule: past-date guards, departure windows, busy and stale runs, seed dates,
 * the auto-heal watcher and signals, check-in and location validation, and the fake AI.
 *
 * E2E_FAKE_NOW (an ISO time) pins it, outside production only, and it then advances with real elapsed time. The
 * moment it was pinned is E2E_FAKE_NOW_SET_AT (epoch ms), so the e2e runner, the API and the fake AI share one offset;
 * without it, the first read is that moment. Durations, rate limits and provider-cache expiry keep the real clock.
 * Read from process.env lazily, so the e2e runner can pin it in main() and the fake AI needs no API config.
 */
let offsetMs: number | null | undefined;

function offset(): number | null {
  if (offsetMs !== undefined) return offsetMs;
  const raw = process.env['E2E_FAKE_NOW']?.trim();
  if (!raw || process.env['NODE_ENV'] === 'production') return (offsetMs = null);
  const at = Date.parse(raw);
  if (Number.isNaN(at)) throw new Error(`E2E_FAKE_NOW is not a valid time: '${raw}'`);
  const setAt = Number(process.env['E2E_FAKE_NOW_SET_AT'] ?? '');
  return (offsetMs = at - (Number.isFinite(setAt) && setAt > 0 ? setAt : Date.now()));
}

export function nowMs(): number {
  return Date.now() + (offset() ?? 0);
}

export function now(): Date {
  return new Date(nowMs());
}

export function isClockPinned(): boolean {
  return offset() !== null;
}

/**
 * Pins the clock for this process and returns the env vars that pin child processes to the same offset.
 * Outside production only; used by the replay e2e runner.
 */
export function pinClock(at: string): { E2E_FAKE_NOW: string; E2E_FAKE_NOW_SET_AT: string } {
  const env = { E2E_FAKE_NOW: at, E2E_FAKE_NOW_SET_AT: String(Date.now()) };
  Object.assign(process.env, env);
  offsetMs = undefined;
  return env;
}

/** For tests: forget the pin so the next read looks at process.env again. */
export function resetClock(): void {
  offsetMs = undefined;
}

/** For mongoose `timestamps: { currentTime }`, so createdAt / updatedAt follow the same clock as the rules that read them. */
export const currentTime = nowMs;
