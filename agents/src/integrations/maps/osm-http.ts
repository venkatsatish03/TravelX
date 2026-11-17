/**
 * HTTP for the public OpenStreetMap services (Nominatim, Overpass), per their usage policies:
 * - a User-Agent that names the application and where to reach it (OSM_USER_AGENT overrides it,
 *   e.g. to add a deployment's contact address);
 * - at most one request per second per host, across the whole process: calls queue and start at
 *   least OSM_MIN_INTERVAL_MS (default 1100 ms) apart;
 * - results cached by the callers through osmCache (TTL, bounded size) so the same lookup is not repeated.
 */

export const OSM_USER_AGENT =
  process.env.OSM_USER_AGENT?.trim() || 'Tavira-Journey-Planner/0.1 (+https://github.com/Accurate-Hackathon/KL-Innov8)';

const MIN_INTERVAL_MS = Number(process.env.OSM_MIN_INTERVAL_MS ?? 1100);

/** Per host: when the next request may start. */
const nextSlot = new Map<string, number>();

/** Waits for this host's next free slot (one request per MIN_INTERVAL_MS) and reserves it. */
export async function osmSlot(host: string, intervalMs = MIN_INTERVAL_MS): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + intervalMs);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/**
 * fetch() with the OSM User-Agent and the per-host spacing. Other headers are kept. timeoutMs starts
 * after the wait for the slot, so queueing never eats into it.
 */
export async function osmFetch(url: string, init: RequestInit = {}, timeoutMs?: number): Promise<Response> {
  await osmSlot(new URL(url).host);
  const headers = new Headers(init.headers ?? {});
  headers.set('User-Agent', OSM_USER_AGENT);
  const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : init.signal;
  return fetch(url, { ...init, headers, ...(signal ? { signal } : {}) });
}

/** A small TTL cache with a size bound (oldest entries go first). */
export class OsmCache<T> {
  private readonly entries = new Map<string, { at: number; value: T; ttlMs: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > hit.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.value;
  }

  /** ttlMs: this entry only (e.g. shorter for an empty answer). */
  set(key: string, value: T, ttlMs = this.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { at: Date.now(), value, ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
