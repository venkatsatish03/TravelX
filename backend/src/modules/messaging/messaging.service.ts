import { isValidObjectId, type Types } from 'mongoose';
import { insertNew, type BatchAck, type Rejected } from '../../shared/batch.js';
import { emitToTrip } from '../../shared/sockets.js';
import { publicKeysOf } from '../devices/devices.service.js';
import { verifyEd25519 } from '../devices/devices.keys.js';
import { MAX_FUTURE_SKEW_MS } from '../location/location.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTripMember, findTrip, tripKey, tripRoleOf } from '../trips/trips.service.js';
import { Message, type IMessage } from './messaging.model.js';
import { decodeCursor, encodeCursor } from './messaging.cursor.js';
import { MessageInput, RelayedMessageInput } from './messaging.schemas.js';
import { relaySigningPayload } from './messaging.signing.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';

export interface MessageView {
  id: string;
  tripId: string;
  senderId: string;
  clientMessageId: string;
  body: string;
  sentAt: string;
  receivedAt: string;
  via: IMessage['via'];
  relayedBy: string | null;
  expiresAt: string | null;
  cursor: string;
}

interface MessageDoc {
  tripId: Types.ObjectId;
  senderId: string;
  clientMessageId: string;
  body: string;
  sentAt: Date;
  receivedAt: Date;
  via: IMessage['via'];
  relayedBy: string | null;
  expiresAt: Date | null;
}

interface Pending {
  id: string;
  key: string;
  doc: MessageDoc;
}

function view(m: IMessage, tripId: string): MessageView {
  return {
    id: String(m._id),
    tripId,
    senderId: String(m.senderId),
    clientMessageId: m.clientMessageId,
    body: m.body,
    sentAt: m.sentAt.toISOString(),
    receivedAt: m.receivedAt.toISOString(),
    via: m.via,
    relayedBy: m.relayedBy ? String(m.relayedBy) : null,
    expiresAt: m.expiresAt?.toISOString() ?? null,
    cursor: encodeCursor({ receivedAt: m.receivedAt, id: String(m._id) }),
  };
}

function idOf(raw: unknown): string | null {
  const id = (raw as { clientMessageId?: unknown } | null)?.clientMessageId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

function inFuture(iso: string, now: number): boolean {
  return Date.parse(iso) > now + MAX_FUTURE_SKEW_MS;
}

function senderKey(p: Pending): string {
  return `${p.doc.senderId}\n${p.id}`;
}

async function store(pending: Pending[], duplicates: string[]): Promise<string[]> {
  const unique: Pending[] = [];
  const seen = new Set<string>();
  for (const p of pending) {
    if (seen.has(senderKey(p))) duplicates.push(p.id);
    else {
      seen.add(senderKey(p));
      unique.push(p);
    }
  }
  const dupIndexes = await insertNew(Message, unique.map((p) => p.doc));
  unique.forEach((p, i) => dupIndexes.has(i) && duplicates.push(p.id));
  const created = unique.filter((_, i) => !dupIndexes.has(i));
  if (created.length) await announce(created);
  return created.map((p) => p.id);
}

async function announce(created: Pending[]): Promise<void> {
  const keyBySender = new Map(created.map((p) => [senderKey(p), p.key]));
  const rows = await Message.find({ $or: created.map((p) => ({ senderId: p.doc.senderId, clientMessageId: p.id })) }).sort({ receivedAt: 1, _id: 1 }).exec();
  for (const m of rows) {
    const key = keyBySender.get(`${String(m.senderId)}\n${m.clientMessageId}`) ?? String(m.tripId);
    emitToTrip(key, 'message.created', view(m, key));
  }
}

export async function postMessages(trip: ITrip, senderId: string, raw: unknown[]): Promise<BatchAck> {
  await assertTripMember(trip, senderId);
  const now = nowMs();
  const receivedAt = new Date(now);
  const rejected: Rejected[] = [];
  const duplicates: string[] = [];
  const pending: Pending[] = [];
  raw.forEach((item, index) => {
    const parsed = MessageInput.safeParse(item);
    if (!parsed.success) return void rejected.push({ id: idOf(item), index, reason: 'invalid' });
    const m = parsed.data;
    if (inFuture(m.sentAt, now)) return void rejected.push({ id: m.clientMessageId, index, reason: 'in_future' });
    if (m.expiresAt && Date.parse(m.expiresAt) <= now) return void rejected.push({ id: m.clientMessageId, index, reason: 'expired' });
    pending.push({
      id: m.clientMessageId,
      key: tripKey(trip),
      doc: { tripId: trip._id, senderId, clientMessageId: m.clientMessageId, body: m.body, sentAt: new Date(m.sentAt), receivedAt, via: 'direct', relayedBy: null, expiresAt: m.expiresAt ? new Date(m.expiresAt) : null },
    });
  });
  const accepted = await store(pending, duplicates);
  return { accepted, duplicates, rejected };
}

async function tripFor(cache: Map<string, ITrip | null>, id: string): Promise<ITrip | null> {
  if (!cache.has(id)) cache.set(id, await findTrip(id).catch(() => null));
  return cache.get(id) ?? null;
}

async function keysFor(cache: Map<string, string[]>, senderId: string): Promise<string[]> {
  if (!cache.has(senderId)) cache.set(senderId, isValidObjectId(senderId) ? await publicKeysOf(senderId) : []);
  return cache.get(senderId) ?? [];
}

async function relayProblem(m: RelayedMessageInput, trip: ITrip | null, relayerId: string, keys: string[], now: number): Promise<string | null> {
  if (!trip) return 'trip_not_found';
  if (!(await tripRoleOf(trip, relayerId))) return 'relayer_not_member';
  if (!isValidObjectId(m.senderId) || !(await tripRoleOf(trip, m.senderId))) return 'sender_not_member';
  if (!keys.length) return 'no_device_key';
  const payload = relaySigningPayload(m);
  if (!keys.some((k) => verifyEd25519(k, payload, m.signature))) return 'bad_signature';
  if (inFuture(m.sentAt, now)) return 'in_future';
  return null;
}

export async function relayMessages(relayerId: string, raw: unknown[]): Promise<BatchAck> {
  const now = nowMs();
  const receivedAt = new Date(now);
  const trips = new Map<string, ITrip | null>();
  const keys = new Map<string, string[]>();
  const rejected: Rejected[] = [];
  const duplicates: string[] = [];
  const pending: Pending[] = [];
  for (const [index, item] of raw.entries()) {
    const parsed = RelayedMessageInput.safeParse(item);
    if (!parsed.success) {
      rejected.push({ id: idOf(item), index, reason: 'invalid' });
      continue;
    }
    const m = parsed.data;
    const trip = await tripFor(trips, m.tripId);
    const problem = await relayProblem(m, trip, relayerId, await keysFor(keys, m.senderId), now);
    if (problem || !trip) {
      rejected.push({ id: m.clientMessageId, index, reason: problem ?? 'trip_not_found' });
      continue;
    }
    pending.push({
      id: m.clientMessageId,
      key: tripKey(trip),
      doc: { tripId: trip._id, senderId: m.senderId, clientMessageId: m.clientMessageId, body: m.body, sentAt: new Date(m.sentAt), receivedAt, via: 'relay', relayedBy: relayerId, expiresAt: null },
    });
  }
  const accepted = await store(pending, duplicates);
  return { accepted, duplicates, rejected };
}

export async function listMessages(trip: ITrip, viewerId: string, query: { after?: string | undefined; limit: number }): Promise<{ messages: MessageView[]; nextCursor: string | null }> {
  await assertTripMember(trip, viewerId);
  const filter: Record<string, unknown> = { tripId: trip._id, $or: [{ expiresAt: null }, { expiresAt: { $gt: clockNow() } }] };
  if (query.after) {
    const c = decodeCursor(query.after);
    filter['$and'] = [{ $or: [{ receivedAt: { $gt: c.receivedAt } }, { receivedAt: c.receivedAt, _id: { $gt: c.id } }] }];
  }
  const rows = await Message.find(filter).sort({ receivedAt: 1, _id: 1 }).limit(query.limit).exec();
  const key = tripKey(trip);
  const messages = rows.map((m) => view(m, key));
  return { messages, nextCursor: messages.at(-1)?.cursor ?? query.after ?? null };
}
