import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface RouteDef {
  key: string;
  method: string;
  path: string;
  auth: string;
  pattern: RegExp;
  params: number;
}

const ROW = /^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|/;

export function documentedRoutes(file = join(process.cwd(), 'docs', 'API.md')): RouteDef[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => ROW.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, method = '', path = '', auth = '']) => {
      const params = (path.match(/:[A-Za-z]+/g) ?? []).length;
      const pattern = new RegExp(`^${path.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
      return { key: `${method} ${path}`, method, path, auth: auth.trim(), pattern, params };
    });
}

let cache: RouteDef[] | undefined;

export function routes(): RouteDef[] {
  cache ??= documentedRoutes();
  return cache;
}

export function routeFor(method: string, url: string): string | null {
  const path = url.split('?')[0] ?? url;
  const matches = routes()
    .filter((r) => r.method === method && r.pattern.test(path))
    .sort((a, b) => a.params - b.params);
  return matches[0]?.key ?? null;
}
