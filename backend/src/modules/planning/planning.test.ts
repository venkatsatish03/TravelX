import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';

const ids = vi.hoisted(() => ({
  aarav: '64b000000000000000000001',
  stranger: '64b000000000000000000009',
  chennai: '64c000000000000000000001',
}));

const fakes = vi.hoisted(() => {
  type Doc = Record<string, unknown> & { _id: string; save: () => Promise<Doc> };
  const executions = new Map<string, Doc>();
  let counter = 0;

  function makeDoc(data: Record<string, unknown>): Doc {
    counter += 1;
    const doc = {
      _id: `64e${counter.toString(16).padStart(21, '0')}`,
      steps: [],
      startedAt: new Date(),
      ...data,
      async save() {
        executions.set(doc._id, doc);
        return doc;
      },
    } as Doc;
    return doc;
  }

  const AgentExecution = {
    create: async (data: Record<string, unknown>) => {
      if ([...executions.values()].some((e) => e.requestId === data.requestId)) throw Object.assign(new Error('E11000'), { code: 11000 });
      return makeDoc(data).save();
    },
    findById: (id: string) => ({ exec: async () => executions.get(id) ?? null }),
    findOne: (query: Record<string, unknown>) => {
      const matching = () => [...executions.values()].filter((e) => Object.entries(query).every(([k, v]) => String((e as Record<string, unknown>)[k]) === String(v)));
      // sort(): newest first, as findOne().sort({ createdAt: -1 }) returns.
      return { exec: async () => matching()[0] ?? null, sort: () => ({ exec: async () => matching().at(-1) ?? null }) };
    },
  };

  return { executions, AgentExecution, savePlanVersion: vi.fn() };
});

vi.mock('../../shared/models.js', () => ({ AgentExecution: fakes.AgentExecution, ToolInvocation: { create: vi.fn() } }));

vi.mock('../trips/trips.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../trips/trips.service.js')>();
  const { AppError } = await import('../../shared/contracts/errors.js');
  const chennai = { _id: ids.chennai, slug: 'chennai', participants: [{ userId: ids.aarav }], criticalEvents: [], travellers: 1 };
  return {
    ...real,
    findTrip: vi.fn(async (idOrSlug: string) => {
      if (idOrSlug === 'chennai' || idOrSlug === ids.chennai) return chennai;
      throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
    }),
    assertTripMember: vi.fn(async (trip: typeof chennai, userId: string) => {
      if (!trip.participants.some((p) => p.userId === userId)) throw new AppError('NOT_TRIP_MEMBER', 'Not a member');
      return 'traveller';
    }),
    assertTraveller: vi.fn(async (trip: typeof chennai, userId: string) => {
      if (!trip.participants.some((p) => p.userId === userId)) throw new AppError('NOT_TRIP_MEMBER', 'Not a member');
    }),
    savePlanVersion: fakes.savePlanVersion,
  };
});

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { attachSockets, emitToTrip } = await import('../../shared/sockets.js');
const { enqueueAgentRun, startAgentRunner } = await import('../../shared/queues.js');
const { runAgentJob } = await import('./agent-run.js');

function nextTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function bearer(userId: string) {
  return { authorization: `Bearer ${signUserToken(userId)}` };
}

describe('in-process agent-run queue', () => {
  it('runs the handler once per enqueue', async () => {
    const handler = vi.fn(async () => {});
    startAgentRunner(handler);

    await enqueueAgentRun({ executionId: 'a' });
    await enqueueAgentRun({ executionId: 'b' });
    expect(handler).not.toHaveBeenCalled();
    await nextTick();

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenNthCalledWith(1, { executionId: 'a' });
    expect(handler).toHaveBeenNthCalledWith(2, { executionId: 'b' });
  });

  it('catches handler errors instead of crashing', async () => {
    const handler = vi.fn(async () => {
      throw new Error('boom');
    });
    startAgentRunner(handler);

    await enqueueAgentRun({ executionId: 'c' });
    await nextTick();
    await nextTick();

    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('planning routes and sockets', () => {
  let app: FastifyInstance;
  let url: string;
  const clients: ClientSocket[] = [];

  function client(token: string): ClientSocket {
    const socket = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    clients.push(socket);
    return socket;
  }

  beforeAll(async () => {
    app = await buildApp();
    attachSockets(app);
    url = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    clients.forEach((socket) => socket.close());
    await app.close();
  });

  beforeEach(() => {
    fakes.savePlanVersion.mockReset();
    fakes.savePlanVersion.mockResolvedValue({ version: 2 });
  });

  describe('sockets', () => {
    it('a member joins trip:chennai and receives trip emits', async () => {
      const socket = client(signUserToken(ids.aarav));
      expect(await socket.emitWithAck('trip:join', { tripId: 'chennai' })).toEqual({ ok: true });

      const received = new Promise((resolve) => socket.once('test.event', resolve));
      emitToTrip('chennai', 'test.event', { hello: 'chennai' });
      expect(await received).toEqual({ hello: 'chennai' });

      const byId = new Promise((resolve) => socket.once('test.event', resolve));
      emitToTrip(ids.chennai, 'test.event', { hello: 'id' });
      expect(await byId).toEqual({ hello: 'id' });
    });

    it('a non-member is refused with NOT_TRIP_MEMBER', async () => {
      const socket = client(signUserToken(ids.stranger));
      expect(await socket.emitWithAck('trip:join', { tripId: 'chennai' })).toEqual({ ok: false, code: 'NOT_TRIP_MEMBER' });
      expect(await socket.emitWithAck('trip:join', { tripId: 'goa' })).toEqual({ ok: false, code: 'TRIP_NOT_FOUND' });
      expect(await socket.emitWithAck('trip:join', {})).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    });

    it('an invalid token is rejected at handshake', async () => {
      const socket = client('not-a-jwt');
      const error = await new Promise<Error>((resolve) => socket.once('connect_error', resolve));
      expect(error.message).toBe('UNAUTHENTICATED');
    });
  });

  describe('POST /v1/agent/messages', () => {
    it('returns 202 and enqueues one agent run', async () => {
      const handler = vi.fn(async () => {});
      startAgentRunner(handler);

      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.aarav), payload: { tripId: 'chennai', message: 'Plan it' } });
      expect(res.statusCode).toBe(202);
      const data = res.json().data;
      expect(data).toMatchObject({ tripId: 'chennai', status: 'queued' });

      await nextTick();
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith({ executionId: data.executionId });

      const stored = fakes.executions.get(data.executionId);
      expect(stored).toMatchObject({ userId: ids.aarav, tripId: ids.chennai, agent: 'trip_planner_agent', goal: 'Plan it', status: 'queued' });
    });

    it('does not enqueue twice for a repeated correlation id', async () => {
      const handler = vi.fn(async () => {});
      startAgentRunner(handler);
      const headers = { ...bearer(ids.aarav), 'x-correlation-id': 'repeat-1' };

      const first = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers, payload: { tripId: 'chennai', message: 'Plan it' } });
      const second = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers, payload: { tripId: 'chennai', message: 'Plan it' } });
      await nextTick();

      expect(second.json().data.executionId).toBe(first.json().data.executionId);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('rejects a non-member with 403 NOT_TRIP_MEMBER', async () => {
      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.stranger), payload: { tripId: 'chennai', message: 'Plan it' } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ status: 'failed', code: 'NOT_TRIP_MEMBER' });
    });

    it('rejects an empty message with 400 VALIDATION_FAILED', async () => {
      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.aarav), payload: { tripId: 'chennai', message: '   ' } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ status: 'failed', code: 'VALIDATION_FAILED' });
    });

    it('requires a token', async () => {
      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', payload: { tripId: 'chennai', message: 'Plan it' } });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /v1/agent/executions/:id', () => {
    it('hides other users executions behind NOT_FOUND', async () => {
      startAgentRunner(async () => {});
      const created = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.aarav), payload: { tripId: 'chennai', message: 'Plan it' } });
      const { executionId } = created.json().data;

      const other = await app.inject({ method: 'GET', url: `/v1/agent/executions/${executionId}`, headers: bearer(ids.stranger) });
      expect(other.statusCode).toBe(404);
      const junk = await app.inject({ method: 'GET', url: '/v1/agent/executions/not-an-id', headers: bearer(ids.aarav) });
      expect(junk.statusCode).toBe(404);
    });
  });

  describe('agent run with no AI service configured', () => {
    it('fails with AI_SERVICE_FAILED "AI service not configured", emits it over the socket and saves nothing', async () => {
      startAgentRunner(runAgentJob);
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const socket = client(signUserToken(ids.aarav));
      expect(await socket.emitWithAck('trip:join', { tripId: 'chennai' })).toEqual({ ok: true });

      const updates: Array<{ status: string; message?: string }> = [];
      const ready = vi.fn();
      socket.on('trip.plan.ready', ready);
      const failed = new Promise<{ status: string; message?: string }>((resolve, reject) => {
        socket.on('agent.execution.updated', (payload: { status: string; message?: string }) => {
          updates.push(payload);
          if (payload.status === 'failed') resolve(payload);
        });
        setTimeout(() => reject(new Error('failed update not received within 2 s')), 2000);
      });

      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.aarav), payload: { tripId: 'chennai', message: 'Visa interview Thursday 10 AM' } });
      expect(res.statusCode).toBe(202);
      const { executionId } = res.json().data;

      expect(await failed).toMatchObject({ executionId, tripId: 'chennai', status: 'failed', agent: 'trip_planner_agent', message: 'AI_SERVICE_FAILED: AI service not configured' });
      expect(updates.map((u) => u.status)).toEqual(['running', 'failed']);
      expect(ready).not.toHaveBeenCalled();
      expect(fakes.savePlanVersion).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();

      const view = await app.inject({ method: 'GET', url: `/v1/agent/executions/${executionId}`, headers: bearer(ids.aarav) });
      expect(view.json().data).toMatchObject({ executionId, status: 'failed', errorMessage: 'AI_SERVICE_FAILED: AI service not configured' });
    });

    it('runAgentJob rejects with AI_SERVICE_FAILED', async () => {
      startAgentRunner(async () => {});
      const res = await app.inject({ method: 'POST', url: '/v1/agent/messages', headers: bearer(ids.aarav), payload: { tripId: 'chennai', message: 'Plan it' } });
      await expect(runAgentJob({ executionId: res.json().data.executionId })).rejects.toMatchObject({ code: 'AI_SERVICE_FAILED', message: 'AI service not configured' });
    });
  });
});
