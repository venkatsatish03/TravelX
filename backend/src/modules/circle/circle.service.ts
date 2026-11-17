import { OFFLINE, presenceFor, type PresenceView } from '../presence/presence.service.js';
import { randomInt } from 'node:crypto';
import { isValidObjectId, type Types } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import { normalisePhone } from '../../shared/contracts/phone.js';
import { User } from '../../shared/models.js';
import type { ITrip } from '../trips/trips.model.js';
import { findTrip, travellerIdsOf, tripKey, type TripRole } from '../trips/trips.service.js';
import { CircleMember, type ICircleMember } from './circle.model.js';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH, type InviteBody } from './circle.schemas.js';
import { now as clockNow } from '../../shared/clock.js';
import { emitToTrip } from '../../shared/sockets.js';

/** Tells everyone on the trip that the circle changed (invite, join, removal), so screens refetch it. */
function announceCircle(trip: ITrip): void {
  emitToTrip(tripKey(trip), 'circle.updated', { tripId: tripKey(trip) });
}

const CODE_ATTEMPTS = 5;

export interface CircleMemberView {
  id: string;
  tripId: string;
  userId: string | null;
  name: string;
  phone: string;
  role: ICircleMember['role'];
  canSeeLocation: boolean;
  inviteStatus: ICircleMember['inviteStatus'];
  acceptedAt: string | null;
}

export interface CirclePeerView {
  name: string;
  role: ICircleMember['role'];
}

export interface TravellerContact {
  userId: string;
  name: string;
  phone: string;
}

export interface TravellerWithPresence extends TravellerContact {
  presence: PresenceView;
}

/** A pending member as a traveller sees it in the list: with the code to resend. */
export interface PendingMemberView extends CircleMemberView {
  inviteCode?: string;
}

export interface CircleListView {
  members: (PendingMemberView | CirclePeerView)[];
  travellers: TravellerWithPresence[];
}

export interface InviteView extends CircleMemberView {
  inviteCode: string;
}

function isDuplicateKey(err: unknown, field?: string): boolean {
  if (typeof err !== 'object' || err === null || (err as { code?: number }).code !== 11000) return false;
  return !field || field in ((err as { keyPattern?: Record<string, unknown> }).keyPattern ?? {});
}

export function generateInviteCode(): string {
  return Array.from({ length: INVITE_CODE_LENGTH }, () => INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)]).join('');
}

export function isTripOwner(trip: ITrip, userId: string): boolean {
  return String(trip.ownerId) === userId;
}

export function assertTripOwner(trip: ITrip, userId: string): void {
  if (!isTripOwner(trip, userId)) throw new AppError('NOT_TRIP_OWNER', 'Only the trip owner can do this');
}

function memberView(member: ICircleMember, tripId: string): CircleMemberView {
  return {
    id: String(member._id),
    tripId,
    userId: member.userId ? String(member.userId) : null,
    name: member.name,
    phone: member.phone,
    role: member.role,
    canSeeLocation: member.canSeeLocation,
    inviteStatus: member.inviteStatus,
    acceptedAt: member.acceptedAt?.toISOString() ?? null,
  };
}

function inviteView(member: ICircleMember, tripId: string): InviteView {
  return { ...memberView(member, tripId), inviteCode: member.inviteCode };
}

async function activeMemberByPhone(tripId: Types.ObjectId, phone: string): Promise<ICircleMember | null> {
  return CircleMember.findOne({ tripId, phone, inviteStatus: { $in: ['invited', 'accepted'] } }).exec();
}

export async function inviteToCircle(trip: ITrip, userId: string, body: InviteBody): Promise<{ member: InviteView; created: boolean }> {
  assertTripOwner(trip, userId);
  const key = tripKey(trip);
  const existing = await activeMemberByPhone(trip._id, body.phone);
  if (existing) return { member: inviteView(existing, key), created: false };
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
    try {
      const member = await CircleMember.create({ tripId: trip._id, invitedBy: userId, inviteCode: generateInviteCode(), ...body });
      announceCircle(trip);
      return { member: inviteView(member, key), created: true };
    } catch (err) {
      if (isDuplicateKey(err, 'inviteCode')) continue;
      if (isDuplicateKey(err)) {
        const raced = await activeMemberByPhone(trip._id, body.phone);
        if (raced) return { member: inviteView(raced, key), created: false };
      }
      throw err;
    }
  }
  throw new AppError('INTERNAL', 'Could not generate a unique invite code');
}

function acceptedBy(member: ICircleMember | null, userId: string): boolean {
  return member?.inviteStatus === 'accepted' && String(member.userId) === userId;
}

export function samePhone(a: string, b: string): boolean {
  const left = normalisePhone(a);
  return left !== null && left === normalisePhone(b);
}

export async function joinCircle(userId: string, inviteCode: string): Promise<CircleMemberView> {
  const invalid = new AppError('NOT_FOUND', 'This invite code is not valid');
  const [user, found] = await Promise.all([User.findById(userId, { phone: 1 }).exec(), CircleMember.findOne({ inviteCode }).exec()]);
  let member = found;
  if (!member || !user?.phone || !samePhone(user.phone, member.phone)) throw invalid;
  if (member.inviteStatus === 'invited') {
    const accepted = await CircleMember.findOneAndUpdate(
      { _id: member._id, inviteStatus: 'invited' },
      { $set: { userId, inviteStatus: 'accepted', acceptedAt: clockNow() } },
      { returnDocument: 'after' },
    ).exec();
    member = accepted ?? (await CircleMember.findById(member._id).exec());
  }
  if (!member || !acceptedBy(member, userId)) throw invalid;
  const trip = await findTrip(String(member.tripId)).catch(() => null);
  if (!trip) throw invalid;
  if (found?.inviteStatus === 'invited') announceCircle(trip);
  return memberView(member, tripKey(trip));
}

export async function listCircle(trip: ITrip): Promise<CircleMemberView[]> {
  const members = await CircleMember.find({ tripId: trip._id, inviteStatus: { $in: ['invited', 'accepted'] } }).sort({ createdAt: 1 }).exec();
  return members.map((m) => memberView(m, tripKey(trip)));
}

export async function travellerContacts(trip: ITrip): Promise<TravellerContact[]> {
  const ids = travellerIdsOf(trip);
  const users = await User.find({ _id: { $in: ids } }, { name: 1, phone: 1 }).exec();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return ids.flatMap((id) => {
    const user = byId.get(id);
    return user ? [{ userId: id, name: user.name, phone: user.phone }] : [];
  });
}

export function visibleMembers<T extends Pick<CircleMemberView, 'userId' | 'name' | 'role'>>(members: T[], viewerId: string, role: TripRole): (T | CirclePeerView)[] {
  if (role === 'traveller') return members;
  return members.map((m) => (m.userId === viewerId ? m : { name: m.name, role: m.role }));
}

/** Members still at 'invited' carry their inviteCode, for travellers only. Accepted members never do. */
function listedMember(member: ICircleMember, tripId: string, role: TripRole): PendingMemberView {
  const view = memberView(member, tripId);
  return role === 'traveller' && member.inviteStatus === 'invited' ? { ...view, inviteCode: member.inviteCode } : view;
}

export async function circleFor(trip: ITrip, viewerId: string, role: TripRole): Promise<CircleListView> {
  const [docs, travellers] = await Promise.all([
    CircleMember.find({ tripId: trip._id, inviteStatus: { $in: ['invited', 'accepted'] } }).sort({ createdAt: 1 }).exec(),
    travellerContacts(trip),
  ]);
  const members = docs.map((m) => listedMember(m, tripKey(trip), role));
  const presence = await presenceFor(travellers.map((t) => t.userId));
  return {
    members: visibleMembers(members, viewerId, role),
    travellers: travellers.map((t) => ({ ...t, presence: presence.get(t.userId) ?? OFFLINE })),
  };
}

export async function removeFromCircle(trip: ITrip, userId: string, memberId: string): Promise<CircleMemberView> {
  const notFound = new AppError('NOT_FOUND', `No circle member '${memberId}'`);
  if (!isValidObjectId(memberId)) throw notFound;
  const member = await CircleMember.findOne({ _id: memberId, tripId: trip._id }).exec();
  if (!member) throw notFound;
  const isSelf = member.userId !== null && member.userId !== undefined && String(member.userId) === userId;
  if (!isSelf) assertTripOwner(trip, userId);
  if (member.inviteStatus !== 'removed') {
    member.inviteStatus = 'removed';
    member.removedAt = clockNow();
    await member.save();
    announceCircle(trip);
  }
  return memberView(member, tripKey(trip));
}

export async function acceptedCircleMember(tripId: Types.ObjectId, userId: string): Promise<ICircleMember | null> {
  if (!isValidObjectId(userId)) return null;
  return CircleMember.findOne({ tripId, userId, inviteStatus: 'accepted' }).exec();
}
