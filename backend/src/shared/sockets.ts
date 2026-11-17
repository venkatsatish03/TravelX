import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { AppError } from './contracts/errors.js';
import { verifyUserToken } from './http.js';
import { logger } from './logger.js';
import { assertTripMember, findTrip, tripKey } from '../modules/trips/trips.service.js';
import { away, heartbeat, socketConnected, socketDisconnected, travellerJoinedTrip } from '../modules/presence/presence.service.js';

const TripJoinPayload = z.object({ tripId: z.string().min(1) });

type JoinAck = (result: { ok: true } | { ok: false; code: string }) => void;

let io: Server | undefined;

function tripRoom(tripId: string): string {
  return `trip:${tripId}`;
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

async function joinTrip(socket: Socket, payload: unknown): Promise<void> {
  const { tripId } = TripJoinPayload.parse(payload);
  const trip = await findTrip(tripId);
  const role = await assertTripMember(trip, socket.data.userId as string);
  const rooms = [tripRoom(String(trip._id))];
  if (trip.slug) rooms.push(tripRoom(trip.slug));
  await socket.join(rooms);
  if (role === 'traveller') travellerJoinedTrip(socket.data.userId as string, tripKey(trip));
}

function errorCode(err: unknown): string {
  if (err instanceof AppError) return err.code;
  if (err instanceof z.ZodError) return 'VALIDATION_FAILED';
  return 'INTERNAL';
}

function onConnection(socket: Socket): void {
  const userId = socket.data.userId as string;
  void socket.join(userRoom(userId));
  socketConnected(userId, socket.id);
  socket.on('presence:heartbeat', () => heartbeat(userId));
  socket.on('presence:away', () => away(userId));
  socket.on('disconnect', () => socketDisconnected(userId, socket.id));

  socket.on('trip:join', async (payload: unknown, ack?: JoinAck) => {
    const reply: JoinAck = typeof ack === 'function' ? ack : () => {};
    try {
      await joinTrip(socket, payload);
      reply({ ok: true });
    } catch (err) {
      const code = errorCode(err);
      if (code === 'INTERNAL') logger.error({ err }, 'trip:join failed');
      reply({ ok: false, code });
    }
  });
}

export function attachSockets(app: FastifyInstance): void {
  // A dead connection is noticed within pingInterval + pingTimeout (~40 s); presence then applies its grace period.
  const server = new Server(app.server, { cors: { origin: '*' }, pingInterval: 20_000, pingTimeout: 20_000 });

  server.use((socket, next) => {
    try {
      const token: unknown = socket.handshake.auth?.token;
      socket.data.userId = verifyUserToken(typeof token === 'string' ? token : undefined).id;
      next();
    } catch {
      next(new Error('UNAUTHENTICATED'));
    }
  });
  server.on('connection', onConnection);

  app.addHook('preClose', async () => {
    server.disconnectSockets(true);
    server.engine.close();
    io = undefined;
  });
  io = server;
}

export function emitToTrip(tripId: string, event: string, payload: unknown): void {
  io?.to(tripRoom(tripId)).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(userRoom(userId)).emit(event, payload);
}
