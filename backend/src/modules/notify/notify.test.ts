import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, grant, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const twilio = vi.hoisted(() => ({ on: false }));
vi.mock('../../shared/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/config.js')>();
  const value = (v: string) => ({ get: () => (twilio.on ? v : undefined) });
  return {
    ...real,
    config: Object.create(real.config, {
      TWILIO_ACCOUNT_SID: value('AC0123456789abcdef0123456789abcdef'),
      TWILIO_AUTH_TOKEN: value('test-auth-token-123456'),
      TWILIO_FROM: value('+15005550006'),
    }),
  };
});
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { logger } = await import('../../shared/logger.js');
const { CircleMember, Notification } = await import('../../shared/models.js');
const { smsRetry, startSmsWorker } = await import('../../shared/queues.js');
const { processSmsNotification } = await import('./notify.service.js');
const { checkInAlertText } = await import('./notify.templates.js');

let app: FastifyInstance;
let w: CircleWorld;
let twilioReplies: Array<() => Response>;
let twilioCalls: { url: string; auth: string | null; form: URLSearchParams }[];

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const checkIn = (userId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/v1/trips/${w.tripId}/checkins`, headers: auth(userId), payload: { capturedAt: new Date(Date.now() - 1000).toISOString(), ...body } });

async function settled(): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (!(await Notification.exists({ status: 'queued' }))) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('notifications still queued');
}

const reply = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
  startSmsWorker(processSmsNotification);
  smsRetry.baseDelayMs = 1;
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  twilio.on = false;
  twilioReplies = [];
  twilioCalls = [];
  const world = fakeApis(syntheticWorld()).fetch;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.twilio.com/')) return world(input, init);
    twilioCalls.push({ url, auth: new Headers(init?.headers).get('authorization'), form: new URLSearchParams(String(init?.body)) });
    return (twilioReplies.shift() ?? reply(201, { sid: 'SM123', status: 'queued' }))();
  });
  w = await circleWorld();
  await grant(w.mum, 'sms_alerts');
  await grant(w.friend, 'sms_alerts');
});

describe('check-in SMS alerts', () => {
  it('an SOS check-in queues SMS to circle members with sms_alerts, skipped without Twilio config', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const res = await checkIn(w.owner, { clientId: 'sos-1', kind: 'sos', lat: 13.08, lng: 80.27, note: 'private note' });
    expect(res.statusCode).toBe(201);
    await settled();
    const sent = await Notification.find({}).sort({ to: 1 });
    expect(sent.map((n) => [n.to, n.status, n.error])).toEqual([
      ['+919811111111', 'skipped', 'sms_not_configured'],
      ['+919822222222', 'skipped', 'sms_not_configured'],
    ]);
    expect(twilioCalls).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'sms_not_configured' }), 'sms_not_configured');
    warn.mockRestore();
  });

  it('uses the fixed template, never the note, and a maps link only for family allowed to see location', async () => {
    await grant(w.owner, 'family_sharing');
    await checkIn(w.owner, { clientId: 'help-1', kind: 'need_help', lat: 13.08, lng: 80.27, note: 'private note' });
    await settled();
    const byPhone = Object.fromEntries((await Notification.find({})).map((n) => [n.to, checkInAlertText(n.params)]));
    expect(byPhone['+919811111111']).toMatch(/^Aarav checked in: need help at \d{1,2} \w{3}, \d{2}:\d{2} IST\. Last known location: https:\/\/maps\.google\.com\/\?q=13\.08000,80\.27000$/);
    expect(byPhone['+919822222222']).toMatch(/Last known location: not available$/);
    for (const text of Object.values(byPhone)) expect(text).not.toContain('private note');
  });

  it('without family_sharing nobody gets a location', async () => {
    await checkIn(w.owner, { clientId: 'sos-2', kind: 'sos', lat: 13.08, lng: 80.27 });
    await settled();
    for (const n of await Notification.find({})) expect(n.params.mapsLink).toBeNull();
  });

  it('ok and delayed check-ins, repeats, members without consent and pending invites send nothing extra', async () => {
    await checkIn(w.owner, { clientId: 'ok-1', kind: 'ok' });
    await checkIn(w.owner, { clientId: 'late-1', kind: 'delayed' });
    expect(await Notification.countDocuments({})).toBe(0);

    await CircleMember.create({ tripId: w.tripObjectId, name: 'Uncle', phone: '+919833333333', role: 'family', canSeeLocation: true, inviteCode: 'UNCLE234', invitedBy: w.owner });
    await CircleMember.updateOne({ userId: w.friend }, { $set: { inviteStatus: 'removed' } });
    const body = { clientId: 'sos-3', kind: 'sos' };
    await checkIn(w.owner, body);
    await checkIn(w.owner, body);
    await settled();
    expect((await Notification.find({})).map((n) => n.to)).toEqual(['+919811111111']);
  });

  it('sends through Twilio Messages API when configured', async () => {
    twilio.on = true;
    await CircleMember.updateOne({ userId: w.friend }, { $set: { inviteStatus: 'removed' } });
    await checkIn(w.owner, { clientId: 'sos-4', kind: 'sos' });
    await settled();
    expect(twilioCalls).toHaveLength(1);
    const call = twilioCalls[0];
    expect(call?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC0123456789abcdef0123456789abcdef/Messages.json');
    expect(call?.auth).toBe(`Basic ${Buffer.from('AC0123456789abcdef0123456789abcdef:test-auth-token-123456').toString('base64')}`);
    expect(call?.form.get('To')).toBe('+919811111111');
    expect(call?.form.get('From')).toBe('+15005550006');
    expect(call?.form.get('Body')).toMatch(/^Aarav checked in: SOS at .* Last known location: not available$/);
    expect(await Notification.findOne({})).toMatchObject({ status: 'sent', providerId: 'SM123', attempts: 1 });
  });

  it('retries server errors up to 3 times, and does not retry a rejected number', async () => {
    twilio.on = true;
    await CircleMember.updateOne({ userId: w.friend }, { $set: { inviteStatus: 'removed' } });
    twilioReplies = [reply(500, {}), reply(503, {}), reply(201, { sid: 'SM456', status: 'queued' })];
    await checkIn(w.owner, { clientId: 'sos-5', kind: 'sos' });
    await settled();
    expect(await Notification.findOne({ providerId: 'SM456' })).toMatchObject({ status: 'sent', attempts: 3 });

    twilioCalls = [];
    twilioReplies = [reply(400, { code: 21211, message: 'Invalid To', status: 400 })];
    await checkIn(w.owner, { clientId: 'sos-6', kind: 'sos' });
    await settled();
    expect(twilioCalls).toHaveLength(1);
    expect(await Notification.findOne({ error: 'twilio_21211' })).toMatchObject({ status: 'failed', attempts: 1 });

    twilioCalls = [];
    twilioReplies = [reply(500, {}), reply(500, {}), reply(500, {}), reply(500, {})];
    await checkIn(w.owner, { clientId: 'sos-7', kind: 'sos' });
    await settled();
    expect(twilioCalls).toHaveLength(4);
    expect(await Notification.findOne({ error: 'twilio_http_500' })).toMatchObject({ status: 'failed', attempts: 4 });
  });
});
