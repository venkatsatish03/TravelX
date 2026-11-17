import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { Device, User } = await import('../../shared/models.js');
const { verifyEd25519 } = await import('./devices.keys.js');

let app: FastifyInstance;
let userId: string;

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url').toString('base64');
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { raw, spki, privateKey };
}

const register = (payload: unknown) => app.inject({ method: 'POST', url: '/v1/devices', headers: { authorization: `Bearer ${signUserToken(userId)}` }, payload: payload as object });

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
});

beforeEach(async () => {
  await clearMemoryDb();
  userId = String((await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' }))._id);
});

describe('POST /v1/devices', () => {
  it('registers a raw Ed25519 key and upserts on repeat', async () => {
    const first = keyPair();
    expect((await register({ deviceId: 'phone-1', publicKey: first.raw, platform: 'android' })).json().data).toMatchObject({ deviceId: 'phone-1', publicKey: first.raw });
    const second = keyPair();
    await register({ deviceId: 'phone-1', publicKey: second.raw, platform: 'android' });
    expect(await Device.countDocuments({ userId })).toBe(1);
    expect((await Device.findOne({ userId }))?.publicKey).toBe(second.raw);
  });

  it('accepts an SPKI key too', async () => {
    expect((await register({ deviceId: 'phone-2', publicKey: keyPair().spki, platform: 'ios' })).statusCode).toBe(200);
  });

  it('rejects a key that is not Ed25519', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    for (const publicKey of ['not-a-key', Buffer.alloc(31).toString('base64'), rsa]) {
      const res = await register({ deviceId: 'x', publicKey, platform: 'web' });
      expect(res.statusCode).toBe(400);
    }
  });
});

describe('verifyEd25519', () => {
  it('verifies with raw and SPKI keys and rejects tampering', () => {
    const { raw, spki, privateKey } = keyPair();
    const payload = Buffer.from('hello');
    const signature = sign(null, payload, privateKey).toString('base64');
    expect(verifyEd25519(raw, payload, signature)).toBe(true);
    expect(verifyEd25519(spki, payload, signature)).toBe(true);
    expect(verifyEd25519(raw, Buffer.from('hellO'), signature)).toBe(false);
    expect(verifyEd25519(keyPair().raw, payload, signature)).toBe(false);
    expect(verifyEd25519(raw, payload, 'short')).toBe(false);
  });
});
