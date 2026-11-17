/**
 * Date and time helper utilities.
 */

export function getCurrentIsoTimestamp(): string {
  return new Date().toISOString();
}

export function isTimestampOlderThanMs(isoTimestamp: string, maxAgeMs: number): boolean {
  const time = new Date(isoTimestamp).getTime();
  if (Number.isNaN(time)) {
    return true;
  }
  return Date.now() - time > maxAgeMs;
}

export function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  return `${(durationMs / 1000).toFixed(2)}s`;
}
