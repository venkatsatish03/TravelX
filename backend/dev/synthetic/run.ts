import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { e2eWorld } from '../../src/testing/e2e-world.js';
import { fakeApis } from '../../src/testing/fake-apis.js';

export const PROVIDER_HOSTS = new Set(['nominatim.openstreetmap.org', 'api.railradar.in', 'serpapi.com', 'router.project-osrm.org']);

const target = process.argv[2];
if (!target) throw new Error('usage: tsx dev/synthetic/run.ts <script>');
process.argv.splice(2, 1);

const apis = fakeApis(e2eWorld());
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  return PROVIDER_HOSTS.has(url.host) ? apis.fetch(url, init) : realFetch(input, init);
}) as typeof fetch;

await import(pathToFileURL(resolve(target)).href);
