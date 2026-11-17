import 'dotenv/config';
import { z } from 'zod';

const booleanString = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const monthlyLimits = z
  .string()
  .regex(/^[a-z0-9-]+=\d+(,[a-z0-9-]+=\d+)*$/, 'must look like serpapi=240,railradar=95')
  .transform((raw) => Object.fromEntries(raw.split(',').map((pair) => pair.split('=')).map(([k, v]) => [k as string, Number(v)])));

const EnvSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().min(1).default('0.0.0.0'),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    MONGODB_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    REDIS_URL: z.string().min(1).optional(),
    AI_SERVICE_URL: z.url().optional(),
    AI_TOOL_SECRET: z.string().min(16).optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
    PUBLIC_BASE_URL: z.url().optional(),
    DEMO_LOGIN: booleanString.optional(),
    DEMO_SAFE: booleanString.default(false),
    AUTH_IP_LIMIT_PER_MIN: z.coerce.number().int().positive().default(20),
    OSM_CONTACT_EMAIL: z.email(),
    SERPAPI_KEY: z.string().min(1),
    RAILRADAR_API_KEY: z.string().min(1),
    RAILRADAR_PLAN: z.enum(['free', 'paid']).default('free'),
    PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(6000),
    PROVIDER_CACHE_TTL_SEC: z.coerce.number().int().positive().default(21600),
    PROVIDER_MONTHLY_LIMITS: monthlyLimits.default({ serpapi: 240, railradar: 95 }),
    NOMINATIM_URL: z.url().default('https://nominatim.openstreetmap.org'),
    OSRM_URL: z.url().default('https://router.project-osrm.org'),
    METRO_FLAT_FARE: z.coerce.number().int().positive().optional(),
    PROVIDER_FIXTURES: z.enum(['off', 'record', 'replay']).default('off'),
    PROVIDER_FIXTURES_DIR: z.string().min(1).optional(),
    DEMO_TOOLS: booleanString.default(false),
    RAILRADAR_LIVE_STATUS: booleanString.default(false),
    HEAL_WATCHER: booleanString.optional(),
    HEAL_WATCH_INTERVAL_SEC: z.coerce.number().int().min(10).default(120),
    TWILIO_ACCOUNT_SID: z.string().regex(/^AC[0-9a-fA-F]{32}$/, 'must look like AC followed by 32 hex characters').optional(),
    TWILIO_AUTH_TOKEN: z.string().min(16).optional(),
    TWILIO_FROM: z.string().regex(/^\+[1-9]\d{7,14}$/, 'must be an E.164 number').optional(),
  })
  .superRefine((env, ctx) => {
    const twilio = [env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_FROM].filter(Boolean).length;
    if (twilio > 0 && twilio < 3) {
      ctx.addIssue({ code: 'custom', path: ['TWILIO_ACCOUNT_SID'], message: 'set all of TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM, or none' });
    }
    if (env.AI_SERVICE_URL && !env.AI_TOOL_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['AI_TOOL_SECRET'], message: 'required when AI_SERVICE_URL is set' });
    }
  });

export type Config = {
  PORT: number;
  HOST: string;
  NODE_ENV: 'development' | 'test' | 'production';
  MONGODB_URL: string;
  JWT_SECRET: string;
  REDIS_URL?: string;
  AI_SERVICE_URL?: string;
  AI_TOOL_SECRET?: string;
  AI_TIMEOUT_MS: number;
  PUBLIC_BASE_URL: string;
  DEMO_LOGIN: boolean;
  DEMO_SAFE: boolean;
  AUTH_IP_LIMIT_PER_MIN: number;
  OSM_CONTACT_EMAIL: string;
  SERPAPI_KEY: string;
  RAILRADAR_API_KEY: string;
  RAILRADAR_PLAN: 'free' | 'paid';
  PROVIDER_TIMEOUT_MS: number;
  PROVIDER_CACHE_TTL_SEC: number;
  PROVIDER_MONTHLY_LIMITS: Record<string, number>;
  NOMINATIM_URL: string;
  OSRM_URL: string;
  METRO_FLAT_FARE?: number;
  PROVIDER_FIXTURES: 'off' | 'record' | 'replay';
  PROVIDER_FIXTURES_DIR?: string;
  /** Turns on demo-only routes such as POST /v1/trips/:id/journey/simulate-disruption. */
  DEMO_TOOLS: boolean;
  /** Polls RailRadar live train status for on-board and next trains. Off by default: it spends quota. */
  RAILRADAR_LIVE_STATUS: boolean;
  /** Runs the auto-heal watcher. Defaults to on, except under NODE_ENV=test. */
  HEAL_WATCHER: boolean;
  HEAL_WATCH_INTERVAL_SEC: number;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
};

function blankToUndefined(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === '' ? undefined : v]));
}

export function parseConfig(env: NodeJS.ProcessEnv): { ok: true; config: Config } | { ok: false; problems: string[] } {
  const input = blankToUndefined(env);
  const result = EnvSchema.safeParse(input);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      const missing = issue.code === 'invalid_type' && input[name] === undefined;
      return `${name}: ${missing ? 'is required but not set' : issue.message}`;
    });
    return { ok: false, problems };
  }
  const env2 = result.data;
  return {
    ok: true,
    config: {
      ...env2,
      PUBLIC_BASE_URL: env2.PUBLIC_BASE_URL ?? `http://localhost:${env2.PORT}`,
      DEMO_LOGIN: env2.DEMO_LOGIN ?? env2.NODE_ENV !== 'production',
      HEAL_WATCHER: env2.HEAL_WATCHER ?? env2.NODE_ENV !== 'test',
      NOMINATIM_URL: env2.NOMINATIM_URL.replace(/\/$/, ''),
      OSRM_URL: env2.OSRM_URL.replace(/\/$/, ''),
    },
  };
}

function loadConfig(): Config {
  const result = parseConfig(process.env);
  if (!result.ok) {
    process.stderr.write(`Invalid environment configuration:\n${result.problems.map((p) => `  - ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  return result.config;
}

export const config: Readonly<Config> = Object.freeze(loadConfig());
