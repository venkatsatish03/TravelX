import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { CircleMember, User } from '../shared/models.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../testing/memory-db.js';
import { migratePhones } from './phones.js';

beforeAll(startMemoryDb);
afterAll(stopMemoryDb);
beforeEach(clearMemoryDb);

function legacyInvite(phone: string, code: string, tripId = new Types.ObjectId()) {
  return { tripId, name: 'Mum', phone, role: 'family', canSeeLocation: true, inviteStatus: 'invited', inviteCode: code, invitedBy: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date() };
}

describe('migratePhones', () => {
  it('normalises users and circle invites once, and a second run changes nothing', async () => {
    await User.collection.insertMany([
      { name: 'A', phone: '98480 12345', roles: ['traveler'], locale: 'en' },
      { name: 'B', phone: '+919900000001', roles: ['traveler'], locale: 'en' },
      { name: 'C', phone: '091234', roles: ['traveler'], locale: 'en' },
    ]);
    await CircleMember.collection.insertMany([legacyInvite('09811111111', 'CODEAAAA'), legacyInvite('+91 98222-22222', 'CODEBBBB'), legacyInvite('+919833333333', 'CODECCCC')]);

    const first = await migratePhones();
    expect(first.users).toMatchObject({ checked: 3, updated: 1, conflicts: [] });
    expect(first.users.invalid).toHaveLength(1);
    expect(first.circleMembers).toMatchObject({ checked: 3, updated: 2, invalid: [], conflicts: [] });
    expect((await User.find({}).sort({ name: 1 }).lean()).map((u) => u.phone)).toEqual(['+919848012345', '+919900000001', '091234']);
    expect((await CircleMember.find({}).sort({ inviteCode: 1 }).lean()).map((m) => m.phone)).toEqual(['+919811111111', '+919822222222', '+919833333333']);

    const second = await migratePhones();
    expect(second.users.updated).toBe(0);
    expect(second.circleMembers.updated).toBe(0);
    expect((await User.find({}).sort({ name: 1 }).lean()).map((u) => u.phone)).toEqual(['+919848012345', '+919900000001', '091234']);
  });

  it('leaves a user alone when another account already has the normalised phone', async () => {
    await User.collection.insertMany([
      { name: 'Old', phone: '98480 12345', roles: ['traveler'], locale: 'en' },
      { name: 'New', phone: '+919848012345', roles: ['traveler'], locale: 'en' },
    ]);
    const report = await migratePhones();
    expect(report.users.conflicts).toHaveLength(1);
    expect(await User.countDocuments({ phone: '+919848012345' })).toBe(1);
  });

  it('reports a duplicate active invite on the same trip instead of failing', async () => {
    const tripId = new Types.ObjectId();
    await CircleMember.collection.insertMany([legacyInvite('+919811111111', 'CODEDDDD', tripId), legacyInvite('98111 11111', 'CODEEEEE', tripId)]);
    const report = await migratePhones();
    expect(report.circleMembers.conflicts).toHaveLength(1);
  });
});
