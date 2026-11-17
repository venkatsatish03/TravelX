import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeBack, newCacheEntries, openDbs, prepare, usage, type Prepared } from './db.js';
import { AI_URL, API_PORT, AUTH_IP_LIMIT, BASE_URL, FAKE_AI_PORT, FIXTURES_DIR, budgetFor, e2eDbName, e2eMode, fixtureEnv, isRecording, usesRealProviders, monthlyLimits, sourceDbName } from './env.js';

const MODE = e2eMode();
const BUDGET = budgetFor(MODE);

function providerHttpCalls(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of readdirSync(LOG_DIR).filter((f) => f.endsWith('.log'))) {
    for (const line of readFileSync(join(LOG_DIR, file), 'utf8').split('\n')) {
      if (!line.includes('"provider http"')) continue;
      try {
        const provider = String((JSON.parse(line) as { provider?: string }).provider);
        counts[provider] = (counts[provider] ?? 0) + 1;
      } catch {
        counts['unparsed'] = (counts['unparsed'] ?? 0) + 1;
      }
    }
  }
  return counts;
}
import { LOG_DIR, portInUse, runOnce, start, stopAll, waitForHttp } from './procs.js';
import { secrets } from './http.js';
import { BudgetExceeded, rec } from './record.js';
import { writeReport } from './report.js';
import { accessSuite } from './suites/access.js';
import { bookFlow } from './suites/book.js';
import { checkinsFlow } from './suites/checkins.js';
import { communityFlow } from './suites/community.js';
import { familyFlow } from './suites/family.js';
import { accountsFlow, agentContextChecks } from './suites/accounts.js';
import { healthAndAuth } from './suites/health-auth.js';
import { planFlow } from './suites/plan.js';
import { requirementsSuite } from './suites/requirements.js';
import { socketsSuite } from './suites/sockets.js';
import { toolsSuite } from './suites/tools.js';
import { voiceFlow } from './suites/voice.js';
import { journeyChangesFlow } from './suites/journey-changes.js';
import { autohealFlow } from './suites/autoheal.js';
import { stageBookingsFlow } from './suites/stage-bookings.js';
import { newWorld } from './world.js';
import { pinClock } from '../../shared/clock.js';

function cappedLimits(prepared: Prepared): string {
  const limits = monthlyLimits();
  for (const [provider, budget] of Object.entries(BUDGET)) {
    limits[provider] = Math.min(limits[provider] ?? Infinity, (prepared.baseline[provider] ?? 0) + budget);
  }
  return Object.entries(limits).map(([p, n]) => `${p}=${n}`).join(',');
}

function seedPassword(): string {
  return process.env['SEED_DEMO_PASSWORD']?.trim() || `E2e${randomBytes(6).toString('hex')}7`;
}

function childEnv(prepared: Prepared, password: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'development',
    MONGODB_DB: e2eDbName(),
    PORT: String(API_PORT),
    HOST: '127.0.0.1',
    PUBLIC_BASE_URL: BASE_URL,
    AI_SERVICE_URL: AI_URL,
    FAKE_AI_PORT: String(FAKE_AI_PORT),
    REDIS_URL: '',
    DEMO_LOGIN: 'true',
    DEMO_TOOLS: '1',
    HEAL_WATCHER: 'false',
    SEED_DEMO_PASSWORD: password,
    AUTH_IP_LIMIT_PER_MIN: String(AUTH_IP_LIMIT),
    ...fixtureEnv(MODE),
    TWILIO_ACCOUNT_SID: '',
    TWILIO_AUTH_TOKEN: '',
    TWILIO_FROM: '',
    PROVIDER_MONTHLY_LIMITS: cappedLimits(prepared),
  };
}

/** 10:00 IST today: the replay's pinned clock, on the day the fixtures' @D+n@ dates are relative to. */
function replayNow(realNow: Date = new Date()): string {
  return `${new Date(realNow.getTime() + 330 * 60000).toISOString().slice(0, 10)}T10:00:00+05:30`;
}

async function main(): Promise<number> {
  const started = Date.now();
  // Replay pins every process to 10:00 IST so departure windows and past-date guards behave the same at any hour.
  if (MODE === 'replay') console.log(`Clock pinned to ${pinClock(replayNow()).E2E_FAKE_NOW} (advancing in real time)`);
  for (const port of [API_PORT, FAKE_AI_PORT]) if (await portInUse(port)) throw new Error(`port ${port} is busy; set E2E_API_PORT / E2E_FAKE_AI_PORT`);
  if (e2eDbName() === sourceDbName()) throw new Error('the e2e database must differ from the source database');

  process.stdout.write(`Mode: ${MODE}${MODE === 'replay' ? ' (recorded provider answers, no live calls)' : ''}\n`);
  if (isRecording(MODE)) {
    rmSync(FIXTURES_DIR, { recursive: true, force: true });
    mkdirSync(FIXTURES_DIR, { recursive: true });
    const source = MODE === 'record-live' ? 'live providers (RailRadar, SerpApi, Nominatim, OSRM)' : 'the synthetic test world (src/testing/e2e-world.ts), not real provider data';
    writeFileSync(join(FIXTURES_DIR, 'MANIFEST.json'), `${JSON.stringify({ recordedAt: new Date().toISOString(), mode: MODE, source, note: 'Provider answers at the cache layer. Dates are stored as @D+n@ offsets from the recording day.' }, null, 2)}\n`);
  }
  const dbs = await openDbs();
  const prepared = await prepare(dbs, usesRealProviders(MODE));
  const quotaBefore = { ...prepared.baseline };
  process.stdout.write(`Copied ${prepared.cacheCopied} cache and ${prepared.quotaCopied} quota rows into ${e2eDbName()}\n`);
  const w = newWorld(dbs.e2e);
  let aborted: string | null = null;
  let used: Record<string, number> = {};
  let http: Record<string, number> = {};

  try {
    w.mode = MODE;
    w.seedPassword = seedPassword();
    secrets.passwords.add(w.seedPassword);
    const env = childEnv(prepared, w.seedPassword);
    await runOnce('migrate-phones', 'src/scripts/migrate-phones.ts', env);
    await runOnce('migrate-events', 'src/scripts/migrate-events.ts', env);
    await runOnce('seed', 'src/seed/index.ts', env);
    start('fake-ai', 'dev/fake-ai/server.ts', env);
    start('api', 'src/apps/app.api.ts', env);
    await waitForHttp(`${AI_URL}/health`);
    await waitForHttp(`${BASE_URL}/health`);

    rec.setGuard(async () => {
      const now = await usage(dbs, prepared);
      for (const [provider, limit] of Object.entries(BUDGET)) {
        if ((now[provider] ?? 0) > limit) throw new BudgetExceeded(`${provider} used ${now[provider]} live calls, over the budget of ${limit}`);
      }
    });

    for (const suite of [healthAndAuth, accountsFlow, planFlow, voiceFlow, journeyChangesFlow, autohealFlow, bookFlow, stageBookingsFlow, familyFlow, checkinsFlow, communityFlow, agentContextChecks, toolsSuite, socketsSuite, accessSuite]) {
      await suite(w);
    }
  } catch (err) {
    aborted = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Run aborted: ${aborted}\n`);
  } finally {
    rec.setGuard(async () => {});
    for (const peer of Object.values(w.peers)) peer?.close();
    await stopAll();
    used = await usage(dbs, prepared);
    http = providerHttpCalls();
  }

  const quotaAfter = usesRealProviders(MODE) ? await mergeBack(dbs, prepared, used) : await mergeBack(dbs, prepared, {});
  await requirementsSuite(w, used, BUDGET, http);
  const file = writeReport({
    startedAt: new Date(started),
    totalMs: Date.now() - started,
    aborted,
    sourceDb: sourceDbName(),
    e2eDb: e2eDbName(),
    cacheCopied: prepared.cacheCopied,
    used,
    budget: BUDGET,
    mode: MODE,
    http,
    newCache: await newCacheEntries(dbs, prepared),
    quotaBefore,
    quotaAfter,
    logDir: 'logs/e2e/',
  });
  await dbs.close();

  const failed = rec.results.filter((c) => !c.ok);
  process.stdout.write(`\n${rec.results.length - failed.length}/${rec.results.length} passed · mode ${MODE} · quota calls ${JSON.stringify(used)} · provider HTTP requests ${JSON.stringify(http)} · report ${file} · logs ${LOG_DIR}\n`);
  return failed.length || aborted ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch(async (err: unknown) => {
    process.stderr.write(`e2e failed to run: ${err instanceof Error ? err.stack : String(err)}\n`);
    await stopAll();
    process.exit(1);
  });
