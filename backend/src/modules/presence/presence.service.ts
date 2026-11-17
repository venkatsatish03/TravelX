import { now } from '../../shared/clock.js';
import { logger } from '../../shared/logger.js';
import { emitToTrip } from '../../shared/sockets.js';
import { Presence } from './presence.model.js';

/** After the last socket drops, the traveller stays online this long (covers a quick reconnect). */
export const DISCONNECT_GRACE_MS = 60_000;
/** The app sends presence:heartbeat every 30 s while open; none for this long means offline. */
export const HEARTBEAT_TIMEOUT_MS = 90_000;
export const OFFLINE: PresenceView = { state: 'offline', online: false, lastSeenAt: null };

export type PresenceState = 'online' | 'away' | 'offline';

export interface PresenceView {
  /** 'away': the app told us it went to the background. 'offline': the socket dropped or heartbeats stopped without that. */
  state: PresenceState;
  /** state === 'online', kept for older clients. */
  online: boolean;
  lastSeenAt: string | null;
}

export interface PresenceUpdated extends PresenceView {
  tripId: string;
  userId: string;
}

interface UserState {
  state: PresenceState;
  lastSeenAt: Date | null;
  sockets: Set<string>;
  /** Trips (by key) this user joined as a traveller; presence.updated goes to each. */
  trips: Set<string>;
  graceTimer?: NodeJS.Timeout;
  heartbeatTimer?: NodeJS.Timeout;
}

const states = new Map<string, UserState>();

function stateOf(userId: string): UserState {
  let s = states.get(userId);
  if (!s) {
    s = { state: 'offline', lastSeenAt: null, sockets: new Set(), trips: new Set() };
    states.set(userId, s);
  }
  return s;
}

function view(s: UserState): PresenceView {
  return { state: s.state, online: s.state === 'online', lastSeenAt: s.lastSeenAt ? s.lastSeenAt.toISOString() : null };
}

function announce(userId: string, s: UserState, only?: string): void {
  for (const tripId of only ? [only] : s.trips) {
    const payload: PresenceUpdated = { tripId, userId, ...view(s) };
    emitToTrip(tripId, 'presence.updated', payload);
  }
}

/** Writes for one user run one after another, so a quick online → away can't land in the wrong order. */
const writes = new Map<string, Promise<void>>();

function persist(userId: string, at: Date, state: PresenceState): void {
  const prev = writes.get(userId) ?? Promise.resolve();
  const next = prev
    .then(() => Presence.updateOne({ userId }, { $set: { lastSeenAt: at, state } }, { upsert: true }).exec())
    .then(
      () => undefined,
      (err: unknown) => logger.warn({ err, userId }, 'presence: lastSeenAt not saved'),
    );
  writes.set(userId, next);
  void next.then(() => {
    if (writes.get(userId) === next) writes.delete(userId);
  });
}

function clearTimer(t: NodeJS.Timeout | undefined): void {
  if (t) clearTimeout(t);
}

function stopTimers(s: UserState): void {
  clearTimer(s.graceTimer);
  clearTimer(s.heartbeatTimer);
  s.graceTimer = undefined;
  s.heartbeatTimer = undefined;
}

/** Socket drop or heartbeat timeout. An 'away' user stays away: that closed-app state is already known. */
function goOffline(userId: string, s: UserState): void {
  stopTimers(s);
  if (s.state !== 'online') return;
  s.state = 'offline';
  persist(userId, s.lastSeenAt ?? now(), 'offline');
  announce(userId, s);
}

/** Marks the user seen now; flips to online (and announces) if they were offline. */
function seen(userId: string, s: UserState): void {
  s.lastSeenAt = now();
  clearTimer(s.graceTimer);
  s.graceTimer = undefined;
  clearTimer(s.heartbeatTimer);
  s.heartbeatTimer = setTimeout(() => goOffline(userId, s), HEARTBEAT_TIMEOUT_MS);
  s.heartbeatTimer.unref?.();
  if (s.state !== 'online') {
    s.state = 'online';
    persist(userId, s.lastSeenAt, 'online');
    announce(userId, s);
  }
}

export function socketConnected(userId: string, socketId: string): void {
  const s = stateOf(userId);
  s.sockets.add(socketId);
  seen(userId, s);
}

/** A traveller joined a trip room: presence for that trip is announced from now on. */
export function travellerJoinedTrip(userId: string, tripId: string): void {
  const s = stateOf(userId);
  const isNew = !s.trips.has(tripId);
  s.trips.add(tripId);
  if (s.sockets.size > 0) seen(userId, s);
  if (isNew) announce(userId, s, tripId);
}

export function heartbeat(userId: string): void {
  const s = stateOf(userId);
  if (s.sockets.size === 0) return;
  seen(userId, s);
}

/** The app went to the background: away at once, no heartbeat timeout; a socket drop after this keeps it away. */
export function away(userId: string): void {
  const s = stateOf(userId);
  if (s.sockets.size === 0) return;
  stopTimers(s);
  s.lastSeenAt = now();
  if (s.state === 'away') return;
  s.state = 'away';
  persist(userId, s.lastSeenAt, 'away');
  announce(userId, s);
}

export function socketDisconnected(userId: string, socketId: string): void {
  const s = states.get(userId);
  if (!s) return;
  s.sockets.delete(socketId);
  if (s.sockets.size > 0 || s.state !== 'online') return;
  s.lastSeenAt = now();
  clearTimer(s.graceTimer);
  s.graceTimer = setTimeout(() => goOffline(userId, s), DISCONNECT_GRACE_MS);
  s.graceTimer.unref?.();
}

/** Presence for each user id; users this process never saw fall back to the stored lastSeenAt. */
export async function presenceFor(userIds: string[]): Promise<Map<string, PresenceView>> {
  const out = new Map<string, PresenceView>();
  const missing: string[] = [];
  for (const id of userIds) {
    const s = states.get(id);
    if (s && (s.state !== 'offline' || s.lastSeenAt)) out.set(id, view(s));
    else missing.push(id);
  }
  if (missing.length > 0) {
    const docs = await Presence.find({ userId: { $in: missing } }).exec();
    const byId = new Map(docs.map((d) => [d.userId, d]));
    for (const id of missing) {
      const d = byId.get(id);
      // Nothing is connected to this process, so a stored 'online' is stale: the API restarted under it.
      out.set(id, { state: d?.state === 'away' ? 'away' : 'offline', online: false, lastSeenAt: d?.lastSeenAt.toISOString() ?? null });
    }
  }
  return out;
}

/** Test helper: forget every user and stop their timers. */
export function resetPresence(): void {
  for (const s of states.values()) {
    clearTimer(s.graceTimer);
    clearTimer(s.heartbeatTimer);
  }
  states.clear();
}
