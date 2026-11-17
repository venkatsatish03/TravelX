import { CircleMember, Consent, User } from '../shared/models.js';
import { createTrip } from '../modules/trips/trips.service.js';
import type { ConsentPurpose } from '../modules/consent/consent.model.js';
import { now as clockNow, nowMs } from '../shared/clock.js';

export interface CircleWorld {
  tripId: string;
  tripObjectId: string;
  owner: string;
  traveller: string;
  mum: string;
  friend: string;
  stranger: string;
}

export async function circleWorld(slug = 'family-trip'): Promise<CircleWorld> {
  const users = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Ravi', phone: '+919900000002', locale: 'en-IN' },
    { name: 'Mum', phone: '+919811111111', locale: 'en-IN' },
    { name: 'Friend', phone: '+919822222222', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  const [owner, traveller, mum, friend, stranger] = users.map((u) => String(u._id)) as [string, string, string, string, string];
  const day = new Date(nowMs() + 3 * 86400000).toISOString().slice(0, 10);
  const { id: tripObjectId, tripId } = await createTrip(
    { origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: day, endDate: null, deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: null, purpose: 'leisure' },
    owner,
    { slug, memberIds: [traveller] },
  );
  await CircleMember.insertMany([
    { tripId: tripObjectId, userId: mum, name: 'Mum', phone: '+919811111111', role: 'family', canSeeLocation: true, inviteStatus: 'accepted', inviteCode: 'MUMCODE2', invitedBy: owner, acceptedAt: clockNow() },
    { tripId: tripObjectId, userId: friend, name: 'Friend', phone: '+919822222222', role: 'friend', canSeeLocation: false, inviteStatus: 'accepted', inviteCode: 'FRNDCODE', invitedBy: owner, acceptedAt: clockNow() },
  ]);
  return { tripId, tripObjectId, owner, traveller, mum, friend, stranger };
}

export async function grant(userId: string, ...purposes: ConsentPurpose[]): Promise<void> {
  await Consent.insertMany(purposes.map((purpose) => ({ userId, purpose, scope: 'full', policyVersion: 'test' })));
}
