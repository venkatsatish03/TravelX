import { io, type Socket } from 'socket.io-client';
import type { SharingEvent } from './types';
import { baseUrl, ensureSession, getAccessToken } from './client';
import type { BookingUpdated, ExecutionUpdate, JourneyAlert, JourneyHealed, JourneyUpdated, StageStatusUpdated } from './types';
import type { CheckInView } from './client';
import { usePresenceStore } from '../store/presence';

export interface ServerEvents {
  'agent.execution.updated': (payload: ExecutionUpdate) => void;
  'journey.updated': (payload: JourneyUpdated) => void;
  'journey.healed': (payload: JourneyHealed) => void;
  /** To each traveller's and circle member's user room, on or off the trip screen. */
  'journey.alert': (payload: JourneyAlert) => void;
  'stage.status.updated': (payload: StageStatusUpdated) => void;
  /** To user rooms; circle members get no reference. */
  'booking.updated': (payload: BookingUpdated) => void;
  /** To each viewer's user room: travellers always, circle members when sharing allows. */
  'location.updated': (payload: { tripId: string; userId: string; lat: number; lng: number; capturedAt: string } | SharingEvent) => void;
  'circle.updated': (payload: { tripId: string }) => void;
  /** To the trip room: a traveller's app went online or offline. */
  'presence.updated': (payload: { tripId: string; userId: string; state?: 'online' | 'away' | 'offline'; online: boolean; lastSeenAt: string | null }) => void;
  /** To the trip room. Coordinates are never in this event. */
  'checkin.created': (payload: CheckInView) => void;
  /** To the travellers' user rooms. */
  'checkin.seen': (payload: { checkinId: string; userId: string; name: string; seenAt: string }) => void;
  /** To the trip room: a traveller finished the trip, or undid it. */
  'trip.completed': (payload: { tripId: string; completedAt: string | null }) => void;
  'trip.reopened': (payload: { tripId: string }) => void;
  /** To the trip room and circle members' user rooms: the owner deleted the trip. */
  'trip.deleted': (payload: { tripId: string; title: string; by: { userId: string; name: string }; deletedAt: string }) => void;
  'trip.restored': (payload: { tripId: string }) => void;
  'message.created': (payload: { id: string; tripId: string; senderId: string; body: string; sentAt: string }) => void;
}

interface ClientEvents {
  'trip:join': (payload: { tripId: string }, ack?: (res: { ok: boolean; code?: string }) => void) => void;
  'presence:heartbeat': () => void;
  'presence:away': () => void;
}

type TaviraSocket = Socket<ServerEvents, ClientEvents>;

const CONNECT_WAIT_MS = 4000;

let socket: TaviraSocket | null = null;
const joined = new Set<string>();

function waitConnected(s: TaviraSocket) {
  if (s.connected) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      s.off('connect', done);
      resolve();
    };
    const timer = setTimeout(done, CONNECT_WAIT_MS);
    s.on('connect', done);
  });
}

export async function getSocket(): Promise<TaviraSocket> {
  if (!baseUrl) throw new Error('EXPO_PUBLIC_API_URL is not set');
  await ensureSession();
  if (!socket) {
    const next: TaviraSocket = io(baseUrl, {
      transports: ['websocket'],
      auth: (cb: (data: object) => void) => cb({ token: getAccessToken() }),
    });
    next.on('connect', () => {
      joined.forEach((tripId) => next.emit('trip:join', { tripId }));
      // Tell the circle we're back at once, without waiting for the next 30 s beat.
      next.emit('presence:heartbeat');
    });
    socket = next;
  }
  await waitConnected(socket);
  return socket;
}

export async function joinTrip(tripId: string): Promise<TaviraSocket> {
  const s = await getSocket();
  if (!joined.has(tripId)) {
    joined.add(tripId);
    if (s.connected) s.emit('trip:join', { tripId });
  }
  return s;
}

/** One presence heartbeat; reconnects first if the socket dropped (e.g. after airplane mode). */
export function sendHeartbeat(): void {
  if (!socket) return;
  if (socket.connected) socket.emit('presence:heartbeat');
  else socket.connect(); // the 'connect' handler sends the heartbeat
}

/** The app went to the background: tell the circle it's away while the socket is still up. */
export function sendAway(): void {
  if (socket?.connected) socket.emit('presence:away');
}

/** Drops the socket (on sign-out) so the next user connects with their own token. */
export function closeSocket(): void {
  socket?.disconnect();
  socket = null;
  joined.clear();
  usePresenceStore.getState().reset();
}
