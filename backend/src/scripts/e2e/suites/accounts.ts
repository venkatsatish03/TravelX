import { AI_URL } from '../env.js';
import { del, expectStatus, get, patch, post, put, secrets, type Actor, type Res } from '../http.js';
import { eq, ok, rec } from '../record.js';
import { toolToken, type World } from '../world.js';
import { nowMs } from '../../../shared/clock.js';

const S = 'Accounts and onboarding' as const;

const PASSWORD = 'Ghats2026trip';
const NEHA = { name: 'Neha Rao', age: 31, email: 'neha@tavira.demo', phone: '+919811112222', password: PASSWORD };
const LOCKED = { name: 'Lock Test', age: 40, email: 'lock@tavira.demo', phone: '+919811113333', password: PASSWORD };
const MEERA = { name: 'Meera', age: 58, email: 'meera@tavira.demo', phone: '+919848012345', password: PASSWORD };

export const AARAV_SEEDED = {
  interests: ['heritage', 'food', 'mountains'],
  transport: { preferred: ['train', 'flight'], avoid: ['bus'] },
  trainClass: '3A',
  budgetStyle: 'mid',
  pace: 'BALANCED',
  travelsWith: ['solo', 'friends'],
  diet: 'veg',
  stay: ['budget_hotel', 'homestay'],
  homeCity: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
};

const SCREENS: { name: string; body: Record<string, unknown> }[] = [
  { name: '1 home city', body: { homeCity: 'Hyderabad' } },
  { name: '2 interests', body: { interests: ['beaches', 'food', 'nature'] } },
  { name: '3 getting around', body: { transport: { preferred: ['train'], avoid: ['bus', 'road'] }, trainClass: '2A' } },
  { name: '4 budget', body: { budgetStyle: 'comfort' } },
  { name: '5 pace', body: { pace: 'RELAXED' } },
  { name: '6 travels with', body: { travelsWith: ['family', 'friends'] } },
  { name: '7 food and stay', body: { diet: 'jain', stay: ['homestay', 'premium'] } },
];

const people: Record<string, Actor> = {};

function actorFrom(res: Res, password: string): Actor {
  const user = res.data.user;
  secrets.emailsById.set(user.id, user.email);
  secrets.passwords.add(password);
  return { key: user.email, name: user.name, phone: user.phone, id: user.id, token: res.data.accessToken };
}

const signup = (body: Record<string, unknown>) => post('/v1/auth/signup', { body });
const login = (email: string, password: string) => post('/v1/auth/login', { body: { email, password } });
const withoutRequestId = (res: Res) => ({ ...res.body, requestId: null });

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sortedKeys(v)]));
}

const same = (actual: unknown, expected: unknown, what: string) => eq(sortedKeys(actual), sortedKeys(expected), what);

function allAnswers(): Record<string, unknown> {
  return Object.assign({}, ...SCREENS.map((screen) => screen.body));
}

export async function accountsFlow(w: World): Promise<void> {
  secrets.passwords.add(PASSWORD);

  await rec.case(S, 'signup: 201 with a token, the user and onboardingComplete false', 'POST /v1/auth/signup', async () => {
    const res = await signup(NEHA);
    expectStatus(res, 201);
    eq(Object.keys(res.data).sort(), ['accessToken', 'onboardingComplete', 'user'], 'keys');
    eq(res.data.user, { id: res.data.user.id, name: NEHA.name, email: NEHA.email, phone: NEHA.phone, age: NEHA.age }, 'user');
    eq(res.data.onboardingComplete, false, 'onboardingComplete');
    people['neha'] = actorFrom(res, PASSWORD);
  });

  await rec.case(S, 'signup: the same email in another case is 409 EMAIL_TAKEN', 'POST /v1/auth/signup', async () => {
    expectStatus(await signup({ ...NEHA, email: ' Neha@Tavira.DEMO ', phone: '+919811119999' }), 409, 'EMAIL_TAKEN');
  });

  await rec.case(S, 'signup: the same phone written as "98111 12222" is 409 PHONE_TAKEN', 'POST /v1/auth/signup', async () => {
    expectStatus(await signup({ ...NEHA, email: 'neha2@tavira.demo', phone: '98111 12222' }), 409, 'PHONE_TAKEN');
    expectStatus(await signup({ ...NEHA, email: 'neha3@tavira.demo', phone: '+91 98111-12222' }), 409, 'PHONE_TAKEN');
    eq(await w.db.collection('users').countDocuments({ phone: NEHA.phone }), 1, 'accounts with that phone');
  });

  await rec.case(S, 'signup: 400 for a short password, a password without a digit, age 12, a bad email or phone', 'POST /v1/auth/signup', async () => {
    for (const bad of [{ password: 'short1' }, { password: 'onlyletters' }, { age: 12 }, { email: 'neha.tavira.demo' }, { phone: '12345' }]) {
      const res = await signup({ ...NEHA, email: 'bad@tavira.demo', phone: '+919811110000', ...bad });
      expectStatus(res, 400, 'VALIDATION_FAILED');
      eq(res.body.details.map((d: any) => d.path[0]), [Object.keys(bad)[0]], `field for ${Object.keys(bad)[0]}`);
    }
  });

  await rec.case(S, 'login: success with the email in another case and with spaces', 'POST /v1/auth/login', async () => {
    const res = await login('  NEHA@tavira.Demo ', PASSWORD);
    expectStatus(res, 200);
    eq([res.data.user.id, res.data.user.email, res.data.onboardingComplete], [people['neha']!.id, NEHA.email, false], 'same account');
  });

  await rec.case(S, 'login: a wrong password and an unknown email give the same 401 INVALID_CREDENTIALS', 'POST /v1/auth/login', async () => {
    const wrong = await login(NEHA.email, `${PASSWORD}x`);
    const unknown = await login('nobody@tavira.demo', PASSWORD);
    expectStatus(wrong, 401, 'INVALID_CREDENTIALS');
    expectStatus(unknown, 401, 'INVALID_CREDENTIALS');
    eq(withoutRequestId(wrong), withoutRequestId(unknown), 'identical bodies');
  });

  await rec.case(S, 'login: 5 failures lock the email (429 TOO_MANY_ATTEMPTS even with the right password); other emails are unaffected', 'POST /v1/auth/login', async () => {
    people['locked'] = actorFrom(await signup(LOCKED), PASSWORD);
    for (let i = 1; i <= 5; i += 1) expectStatus(await login(LOCKED.email, `wrong-${i}-pass`), 401, 'INVALID_CREDENTIALS');
    const blocked = await login(LOCKED.email, PASSWORD);
    expectStatus(blocked, 429, 'TOO_MANY_ATTEMPTS');
    ok(blocked.body.details.retryAfterSec > 800 && blocked.body.details.retryAfterSec <= 900, `retryAfterSec ${blocked.body.details.retryAfterSec}`);
    expectStatus(await login(NEHA.email, PASSWORD), 200);
  });
  rec.decide('The e2e run raises AUTH_IP_LIMIT_PER_MIN to 1000 so its own logins are not throttled; the 20 per IP per minute limit and the 15-minute reset are covered by unit tests (signup-login.test.ts).');

  await rec.case(S, 'onboarding: GET before any answer is empty and not complete', 'GET /v1/me/preferences', async () => {
    const res = await get('/v1/me/preferences', { as: people['neha'] });
    expectStatus(res, 200);
    eq(res.data, { preferences: {}, onboardingComplete: false }, 'empty');
  });

  for (const [index, screen] of SCREENS.entries()) {
    await rec.case(S, `onboarding: PATCH screen ${screen.name}, earlier answers kept`, 'PATCH /v1/me/preferences', async () => {
      const res = await patch('/v1/me/preferences', { as: people['neha'], body: screen.body });
      expectStatus(res, 200);
      const sofar: Record<string, unknown> = {};
      for (const s of SCREENS.slice(0, index + 1)) Object.assign(sofar, s.body);
      if (sofar['homeCity']) {
        const city = res.data.preferences.homeCity;
        ok(city?.name === 'Hyderabad' && Math.abs(city.lat - 17.385) < 0.3 && Math.abs(city.lng - 78.487) < 0.3, `homeCity geocoded: ${JSON.stringify(city)}`);
        sofar['homeCity'] = city;
      }
      same(res.data.preferences, sofar, 'answers so far');
      eq(res.data.onboardingComplete, false, 'not complete yet');
    });
  }

  await rec.case(S, 'onboarding: invalid values, unknown keys, an unknown city and a preferred/avoid conflict are 400 and change nothing', 'PATCH /v1/me/preferences', async () => {
    const before = (await get('/v1/me/preferences', { as: people['neha'] })).data;
    for (const body of [{ pace: 'relaxed' }, { travelsWith: 'family' }, { travelsWith: ['family', 'colleagues'] }, { interests: ['casinos'] }, { budget: 'mid' }, { transport: { preferred: ['flight'], avoid: ['flight'] } }]) {
      expectStatus(await patch('/v1/me/preferences', { as: people['neha'], body }), 400, 'VALIDATION_FAILED');
    }
    const conflict = await patch('/v1/me/preferences', { as: people['neha'], body: { transport: { preferred: ['train', 'bus'], avoid: ['bus'] } } });
    eq(conflict.body.details[0].path, ['transport', 'avoid'], 'conflict path');
    const city = await patch('/v1/me/preferences', { as: people['neha'], body: { homeCity: 'Qwzxv Plkjhgf Nowhere' } });
    expectStatus(city, 400, 'VALIDATION_FAILED');
    eq(city.body.details.field, 'homeCity', 'field');
    same((await get('/v1/me/preferences', { as: people['neha'] })).data, before, 'unchanged');
  });

  await rec.case(S, 'onboarding: PUT replaces every answer, and PUT back restores them', 'PUT /v1/me/preferences', async () => {
    const before = (await get('/v1/me/preferences', { as: people['neha'] })).data.preferences;
    const replaced = await put('/v1/me/preferences', { as: people['neha'], body: { pace: 'PACKED' } });
    expectStatus(replaced, 200);
    eq(replaced.data.preferences, { pace: 'PACKED' }, 'only pace');
    const restored = await put('/v1/me/preferences', { as: people['neha'], body: allAnswers() });
    same(restored.data.preferences, before, 'restored');
  });

  await rec.case(S, 'onboarding: complete sets the flag, a repeat keeps the first time; /me and the next login say true', 'POST /v1/me/onboarding/complete', async () => {
    const first = await post('/v1/me/onboarding/complete', { as: people['neha'] });
    expectStatus(first, 200);
    eq(first.data.onboardingComplete, true, 'complete');
    const again = await post('/v1/me/onboarding/complete', { as: people['neha'] });
    eq(again.data.onboardingCompletedAt, first.data.onboardingCompletedAt, 'same time');
    const me = await get('/v1/me', { as: people['neha'] });
    eq([me.data.onboardingComplete, me.data.email, me.data.age, me.data.homeCity?.name], [true, NEHA.email, NEHA.age, 'Hyderabad'], '/v1/me');
    const next = await login(NEHA.email, PASSWORD);
    eq(next.data.onboardingComplete, true, 'next login');
  });

  await rec.case(S, 'onboarding: complete with every question skipped', 'POST /v1/me/onboarding/complete', async () => {
    const res = await post('/v1/me/onboarding/complete', { as: people['locked'] });
    expectStatus(res, 200);
    eq((await get('/v1/me/preferences', { as: people['locked'] })).data, { preferences: {}, onboardingComplete: true }, 'skipped all');
  });

  await rec.case(S, 'trips: no origin starts from the home city; no home city is 400 on origin', 'POST /v1/trips', async () => {
    const startDate = new Date(nowMs() + 20 * 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);
    const created = await post('/v1/trips', { as: people['neha'], body: { destination: 'Chennai', startDate } });
    expectStatus(created, 201);
    const trip = await get(`/v1/trips/${created.data.id}`, { as: people['neha'] });
    eq([trip.data.origin.label, trip.data.origin.city], ['Hyderabad', 'Hyderabad'], 'origin');
    const missing = await post('/v1/trips', { as: people['locked'], body: { destination: 'Chennai', startDate } });
    expectStatus(missing, 400, 'VALIDATION_FAILED');
    eq(missing.body.details.field, 'origin', 'field');
  });
}

async function receivedRuns(tripId: string): Promise<any[]> {
  const res = await fetch(`${AI_URL}/received?tripId=${encodeURIComponent(tripId)}`);
  return ((await res.json()) as { runs: any[] }).runs;
}

export async function agentContextChecks(w: World): Promise<void> {
  const { aarav, priya, kiran } = w.actors;

  await rec.case(S, "agent context: every planning run on Aarav's trip carries his preferences and age", null, async () => {
    const runs = await receivedRuns(w.trip.key);
    ok(runs.length > 0, 'the fake AI recorded runs for the trip');
    for (const run of runs) {
      same(run.context.preferences, AARAV_SEEDED, `preferences in ${run.requestId}`);
      eq(run.context.travellerAge, 26, `travellerAge in ${run.requestId}`);
    }
  });

  await rec.case(S, "agent context: a clone run carries the cloner's (Kiran's) preferences and age", null, async () => {
    ok(w.community.cloneTripId, 'a clone was made in Flow 5');
    const runs = await receivedRuns(w.community.cloneTripId);
    ok(runs.length > 0, 'the fake AI recorded the clone run');
    for (const run of runs) eq([run.userId, run.context.preferences, run.context.travellerAge], [kiran.id, {}, 25], `clone run ${run.requestId}`);
  });

  await rec.case(S, "get_traveller_preferences: the token's user only; another trip is 403 TOOL_SCOPE_DENIED", 'POST /internal/tools/:name', async () => {
    const tool = (sub: string, tripId: string) =>
      post('/internal/tools/get_traveller_preferences', { token: toolToken({ sub, tripId: w.trip.id, requestId: `prefs-${w.runId}` }), body: { tripId } });
    const own = await tool(aarav.id, w.trip.id);
    expectStatus(own, 200);
    same(own.data, { preferences: AARAV_SEEDED, travellerAge: 26, onboardingComplete: true }, 'Aarav');
    eq((await tool(priya.id, w.trip.id)).data, { preferences: {}, travellerAge: 54, onboardingComplete: false }, 'Priya gets her own, not Aarav’s');
    expectStatus(await tool(aarav.id, w.chennai.key), 403, 'TOOL_SCOPE_DENIED');
  });

  await rec.case(S, "circle members can't read another user's preferences: 404 for any other path, own answers only", 'GET /v1/me/preferences', async () => {
    for (const path of [`/v1/users/${aarav.id}/preferences`, `/v1/trips/${w.trip.id}/preferences`, `/v1/me/preferences/${aarav.id}`]) {
      expectStatus(await get(path, { as: priya }), 404, 'NOT_FOUND');
    }
    eq((await get('/v1/me/preferences', { as: priya })).data, { preferences: {}, onboardingComplete: false }, 'Priya sees her own');
    expectStatus(await get('/v1/me/preferences'), 401, 'UNAUTHENTICATED');
    const events = await w.db.collection('toolInvocations').find({ tool: 'get_traveller_preferences' }).toArray();
    ok(events.length >= 2, 'tool calls were audited');
    ok(events.every((e) => !JSON.stringify(e).includes('heritage') && !('travellerAge' in (e['sanitisedOutput'] ?? {}))), 'the audit log has no answers or age');
  });

  await rec.case(S, 'circle join: an invite saved as "98480 12345" matches a member who signed up as +919848012345', 'POST /v1/circle/join', async () => {
    const invite = await post(`/v1/trips/${w.trip.id}/circle`, { as: aarav, body: { name: 'Meera', phone: '98480 12345', role: 'family' } });
    expectStatus(invite, 201);
    eq(invite.data.phone, '+919848012345', 'stored normalised');
    const meera = actorFrom(await signup(MEERA), PASSWORD);
    const joined = await post('/v1/circle/join', { as: meera, body: { inviteCode: invite.data.inviteCode } });
    expectStatus(joined, 200);
    eq([joined.data.inviteStatus, joined.data.userId], ['accepted', meera.id], 'accepted');
    const removed = await del(`/v1/trips/${w.trip.id}/circle/${invite.data.id}`, { as: aarav });
    eq(removed.data.inviteStatus, 'removed', 'removed again so later sweeps see the usual circle');
  });
}
