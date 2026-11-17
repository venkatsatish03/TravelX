import { EMAILS, PHONES, type ActorKey } from '../env.js';
import { expectStatus, get, post, secrets } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { objectId, userToken, type World } from '../world.js';

const S = 'Health and auth' as const;

const NAMES: Record<ActorKey, string> = { aarav: 'Aarav', ravi: 'Ravi', kiran: 'Kiran', priya: 'Priya' };
const AGES: Record<ActorKey, number> = { aarav: 26, ravi: 27, kiran: 25, priya: 54 };

export async function healthAndAuth(w: World): Promise<void> {
  await rec.case(S, 'GET / names the API', 'GET /', async () => {
    const res = await get('/');
    expectStatus(res, 200);
    ok(res.data.name && res.data.version && res.data.health === '/health', 'name, version and health are set');
  });

  await rec.case(S, 'GET /health reports the database connected', 'GET /health', async () => {
    const res = await get('/health');
    expectStatus(res, 200);
    eq(res.data.status, 'ok', 'status');
    eq(res.data.database.connected, true, 'database.connected');
  });

  await rec.case(S, 'GET /health/deep: mongo ok, AI reachable, redis off, quota listed', 'GET /health/deep', async () => {
    const res = await get('/health/deep');
    expectStatus(res, 200);
    eq(res.data.mongo, 'ok', 'mongo');
    eq(res.data.ai, 'ok', 'ai');
    eq(res.data.redis, 'off', 'redis');
    ok(res.data.providers?.quota?.serpapi && res.data.providers?.quota?.railradar, 'quota for serpapi and railradar');
  });

  for (const key of Object.keys(PHONES) as ActorKey[]) {
    await rec.case(S, `login as ${NAMES[key]} with the seeded email and password`, 'POST /v1/auth/login', async () => {
      const res = await post('/v1/auth/login', { body: { email: EMAILS[key], password: w.seedPassword } });
      expectStatus(res, 200);
      eq([res.data.user.name, res.data.user.email, res.data.user.phone, res.data.user.age], [NAMES[key], EMAILS[key], PHONES[key], AGES[key]], 'user');
      eq(res.data.onboardingComplete, key === 'aarav', 'onboardingComplete (Aarav seeded complete, the others not)');
      ok(typeof res.data.accessToken === 'string', 'accessToken');
      w.actors[key] = { key, name: NAMES[key], phone: PHONES[key], id: res.data.user.id, token: res.data.accessToken };
      secrets.emailsById.set(res.data.user.id, EMAILS[key]);
    });
  }
  secrets.ownerId = w.actors.aarav.id;
  secrets.ownerPhone = w.actors.aarav.phone;

  await rec.case(S, 'demo login by phone still works for an existing user, in any phone format', 'POST /v1/auth/demo-login', async () => {
    for (const phone of [PHONES.ravi, '99000 00002', '09900000002', '919900000002']) {
      const res = await post('/v1/auth/demo-login', { body: { phone } });
      expectStatus(res, 200);
      eq(res.data.user, { id: w.actors.ravi.id, name: 'Ravi', phone: PHONES.ravi }, `user for ${phone}`);
    }
  });

  await rec.case(S, 'demo login with a bad phone is 400', 'POST /v1/auth/demo-login', async () => {
    const res = await post('/v1/auth/demo-login', { body: { phone: '98765' } });
    expectStatus(res, 400, 'VALIDATION_FAILED');
  });

  await rec.case(S, 'demo login no longer creates an unknown phone: 404 USER_NOT_FOUND', 'POST /v1/auth/demo-login', async () => {
    expectStatus(await post('/v1/auth/demo-login', { body: { phone: '+919900000077' } }), 404, 'USER_NOT_FOUND');
    eq(await w.db.collection('users').countDocuments({ phone: '+919900000077' }), 0, 'users with that phone');
  });

  await rec.case(S, 'GET /v1/me returns the profile with email, age, home city and the onboarding flag', 'GET /v1/me', async () => {
    const res = await get('/v1/me', { as: w.actors.aarav });
    expectStatus(res, 200);
    eq(res.data, { id: w.actors.aarav.id, name: 'Aarav', phone: PHONES.aarav, locale: 'en-IN', email: EMAILS.aarav, age: 26, homeCity: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 }, onboardingComplete: true }, 'me');
    const priya = await get('/v1/me', { as: w.actors.priya });
    eq([priya.data.email, priya.data.age, priya.data.homeCity, priya.data.onboardingComplete], [EMAILS.priya, 54, null, false], 'Priya');
  });

  await rec.case(S, 'GET /v1/me without a token is 401', 'GET /v1/me', async () => {
    expectStatus(await get('/v1/me'), 401, 'UNAUTHENTICATED');
    expectStatus(await get('/v1/me', { token: 'not-a-jwt' }), 401, 'UNAUTHENTICATED');
  });

  await rec.case(S, 'GET /v1/me for a deleted user is 404 USER_NOT_FOUND', 'GET /v1/me', async () => {
    expectStatus(await get('/v1/me', { token: userToken(objectId()) }), 404, 'USER_NOT_FOUND');
  });

  await rec.case(S, 'x-correlation-id is echoed, and a bad one is replaced', 'GET /v1/me', async () => {
    const good = await get('/v1/me', { as: w.actors.aarav, headers: { 'x-correlation-id': `e2e-corr-${w.runId}` } });
    eq(good.body.requestId, `e2e-corr-${w.runId}`, 'requestId');
    eq(good.headers.get('x-correlation-id'), `e2e-corr-${w.runId}`, 'header');
    const bad = await get('/v1/me', { as: w.actors.aarav, headers: { 'x-correlation-id': 'bad id!' } });
    ok(bad.body.requestId !== 'bad id!' && /^[0-9a-f-]{36}$/.test(bad.body.requestId), 'a uuid replaces the bad id');
  });

  await rec.case(S, 'unknown route is 404 NOT_FOUND in the failure envelope', null, async () => {
    expectStatus(await get('/v1/nothing-here', { as: w.actors.aarav }), 404, 'NOT_FOUND');
  });
}
