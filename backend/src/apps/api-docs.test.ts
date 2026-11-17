import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

vi.mock('../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));

const { buildApp } = await import('./build-app.js');

const DOC = new URL('../../docs/API.md', import.meta.url);

function routesFromTree(tree: string): string[] {
  const stack: { depth: number; path: string }[] = [];
  const routes: string[] = [];
  for (const line of tree.split('\n')) {
    const match = /^(.*?)(?:├── |└── )(\S+)(?: \(([^)]+)\))?$/.exec(line);
    if (!match) continue;
    const depth = (match[1] ?? '').length;
    while (stack.length && (stack.at(-1)?.depth ?? -1) >= depth) stack.pop();
    const segment = match[2] ?? '';
    const parent = stack.at(-1)?.path ?? '';
    const path = parent === '' ? segment : parent.endsWith('/') || segment.startsWith('/') ? `${parent}${segment}` : `${parent}/${segment}`;
    stack.push({ depth, path });
    for (const method of (match[3] ?? '').split(',').map((m) => m.trim()).filter(Boolean)) {
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      routes.push(`${method} ${path.startsWith('/') ? path : `/${path}`}`);
    }
  }
  return [...new Set(routes)].sort();
}

function routesInDoc(markdown: string): string[] {
  const rows = [...markdown.matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \|/gm)].map((m) => `${m[1]} ${m[2]}`);
  return [...new Set(rows)].sort();
}

describe('docs/API.md', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists exactly the routes the app registers', () => {
    const registered = routesFromTree(app.printRoutes({ commonPrefix: false }));
    expect(registered.length).toBeGreaterThan(40);
    expect(routesInDoc(readFileSync(DOC, 'utf8'))).toEqual(registered);
  });
});
