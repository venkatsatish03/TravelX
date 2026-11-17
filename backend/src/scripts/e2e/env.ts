import 'dotenv/config';
import { join } from 'node:path';

export const API_PORT = Number(process.env['E2E_API_PORT'] ?? 3110);
export const FAKE_AI_PORT = Number(process.env['E2E_FAKE_AI_PORT'] ?? 4110);
export const BASE_URL = `http://127.0.0.1:${API_PORT}`;
export const AI_URL = `http://127.0.0.1:${FAKE_AI_PORT}`;

export const AUTH_IP_LIMIT = 1000;

export const EMAILS = {
  aarav: 'aarav@tavira.demo',
  ravi: 'ravi@tavira.demo',
  kiran: 'kiran@tavira.demo',
  priya: 'priya@tavira.demo',
} as const;

export type E2eMode = 'replay' | 'live' | 'record-live' | 'record-synthetic';

export const LIVE_BUDGET: Record<string, number> = { serpapi: 5, railradar: 3 };
export const NO_BUDGET: Record<string, number> = { serpapi: 0, railradar: 0 };
export const FIXTURES_DIR = join(process.cwd(), 'src', 'scripts', 'e2e', 'fixtures');

export const SYNTHETIC_BUDGET: Record<string, number> = { serpapi: 100000, railradar: 100000 };

export function e2eMode(argv: string[] = process.argv.slice(2)): E2eMode {
  const live = argv.includes('--live');
  const synthetic = argv.includes('--synthetic');
  if (live && synthetic) throw new Error('use --live or --synthetic, not both');
  if (argv.includes('--record')) {
    if (!live && !synthetic) throw new Error('--record needs --live (real providers) or --synthetic (the test world)');
    return live ? 'record-live' : 'record-synthetic';
  }
  if (synthetic) throw new Error('--synthetic only records: use --synthetic --record');
  return live ? 'live' : 'replay';
}

export function isRecording(mode: E2eMode): boolean {
  return mode === 'record-live' || mode === 'record-synthetic';
}

export function usesRealProviders(mode: E2eMode): boolean {
  return mode === 'live' || mode === 'record-live';
}

export function budgetFor(mode: E2eMode): Record<string, number> {
  if (mode === 'record-synthetic') return SYNTHETIC_BUDGET;
  return usesRealProviders(mode) ? LIVE_BUDGET : NO_BUDGET;
}

export function fixtureEnv(mode: E2eMode): Record<string, string> {
  if (mode === 'replay') return { PROVIDER_FIXTURES: 'replay', PROVIDER_FIXTURES_DIR: FIXTURES_DIR, DEMO_SAFE: 'false' };
  if (mode === 'record-synthetic') {
    return { PROVIDER_FIXTURES: 'record', PROVIDER_FIXTURES_DIR: FIXTURES_DIR, DEMO_SAFE: 'false', E2E_SYNTHETIC_PROVIDERS: 'true', NOMINATIM_URL: 'https://nominatim.openstreetmap.org', OSRM_URL: 'https://router.project-osrm.org' };
  }
  if (mode === 'record-live') return { PROVIDER_FIXTURES: 'record', PROVIDER_FIXTURES_DIR: FIXTURES_DIR, DEMO_SAFE: 'false' };
  return { PROVIDER_FIXTURES: 'off', PROVIDER_FIXTURES_DIR: '', DEMO_SAFE: 'false' };
}
export const DEFAULT_LIMITS: Record<string, number> = { serpapi: 240, railradar: 95 };

export const PHONES = {
  aarav: '+919900000001',
  ravi: '+919900000002',
  kiran: '+919900000003',
  priya: '+919900000004',
} as const;

export type ActorKey = keyof typeof PHONES;

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} must be set in .env for the e2e run`);
  return value;
}

export function sourceDbName(): string {
  const explicit = process.env['MONGODB_DB']?.trim();
  if (explicit) return explicit;
  const path = new URL(required('MONGODB_URL')).pathname.replace(/^\//, '');
  return decodeURIComponent(path) || 'test';
}

export function e2eDbName(): string {
  return `${sourceDbName()}_e2e`;
}

export function monthlyLimits(): Record<string, number> {
  const raw = process.env['PROVIDER_MONTHLY_LIMITS']?.trim();
  if (!raw) return { ...DEFAULT_LIMITS };
  return Object.fromEntries(raw.split(',').map((pair) => pair.split('=')).map(([k, v]) => [String(k), Number(v)]));
}
