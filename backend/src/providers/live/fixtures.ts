import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from '../../shared/contracts/errors.js';
import { stableStringify } from '../../shared/stable-json.js';
import { todayIst } from './ist.js';

export type FixtureMode = 'off' | 'record' | 'replay';

export interface FixtureEntry {
  provider: string;
  key: unknown;
  value: unknown;
}

export interface FixtureStoreOptions {
  mode: FixtureMode;
  dir?: string;
  secrets?: string[];
  today?: () => string;
}

const DATE = /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g;
const TOKEN = /@D([+-]\d+)@/g;
export const MAX_OFFSET_DAYS = 400;
export const REDACTED = '[redacted]';

function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);
}

export function encodeDates(text: string, anchor: string): string {
  const base = dayNumber(anchor);
  return text.replace(DATE, (match: string) => {
    const offset = dayNumber(match) - base;
    if (!Number.isFinite(offset) || Math.abs(offset) > MAX_OFFSET_DAYS) return match;
    return `@D${offset >= 0 ? '+' : ''}${offset}@`;
  });
}

export function decodeDates(text: string, anchor: string): string {
  const base = dayNumber(anchor);
  return text.replace(TOKEN, (_match: string, offset: string) => new Date((base + Number(offset)) * 86400000).toISOString().slice(0, 10));
}

export class FixtureStore {
  private readonly today: () => string;

  constructor(private readonly options: FixtureStoreOptions) {
    this.today = options.today ?? (() => todayIst());
    if (options.mode !== 'off' && !options.dir) throw new Error(`PROVIDER_FIXTURES=${options.mode} needs PROVIDER_FIXTURES_DIR`);
  }

  get mode(): FixtureMode {
    return this.options.mode;
  }

  private encodedKey(provider: string, keyParts: unknown): string {
    return encodeDates(stableStringify(keyParts), this.today());
  }

  pathFor(provider: string, keyParts: unknown): string {
    const hash = createHash('sha256').update(`${provider}\n${this.encodedKey(provider, keyParts)}`).digest('hex').slice(0, 24);
    return join(this.options.dir!, provider, `${hash}.json`);
  }

  private scrub(text: string): string {
    return (this.options.secrets ?? []).filter((s) => s.length >= 8).reduce((out, secret) => out.split(secret).join(REDACTED), text);
  }

  record(provider: string, keyParts: unknown, value: unknown): void {
    if (this.mode !== 'record') return;
    const anchor = this.today();
    const entry = {
      provider,
      key: JSON.parse(this.encodedKey(provider, keyParts)),
      value: JSON.parse(this.scrub(encodeDates(JSON.stringify(value ?? null), anchor))),
    };
    const path = this.pathFor(provider, keyParts);
    mkdirSync(join(this.options.dir!, provider), { recursive: true });
    writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`);
  }

  replay<T>(provider: string, keyParts: unknown): T {
    let text: string;
    try {
      text = readFileSync(this.pathFor(provider, keyParts), 'utf8');
    } catch {
      throw new AppError('PROVIDER_UNAVAILABLE', `${provider} has no recorded answer`, { provider, reason: 'fixture_missing', key: this.encodedKey(provider, keyParts) });
    }
    const entry = JSON.parse(decodeDates(text, this.today())) as FixtureEntry;
    return entry.value as T;
  }
}
