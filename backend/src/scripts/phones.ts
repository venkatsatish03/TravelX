import { normalisePhone } from '../shared/contracts/phone.js';
import { CircleMember, User } from '../shared/models.js';

export interface PhoneMigrationReport {
  users: { checked: number; updated: number; invalid: string[]; conflicts: string[] };
  circleMembers: { checked: number; updated: number; invalid: string[]; conflicts: string[] };
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

export async function migratePhones(): Promise<PhoneMigrationReport> {
  const report: PhoneMigrationReport = {
    users: { checked: 0, updated: 0, invalid: [], conflicts: [] },
    circleMembers: { checked: 0, updated: 0, invalid: [], conflicts: [] },
  };

  for (const user of await User.find({}, { phone: 1 }).lean().exec()) {
    report.users.checked += 1;
    const phone = normalisePhone(user.phone ?? '');
    const id = String(user._id);
    if (!phone) report.users.invalid.push(id);
    else if (phone !== user.phone) {
      const taken = await User.exists({ phone, _id: { $ne: user._id } }).exec();
      if (taken) report.users.conflicts.push(id);
      else {
        await User.updateOne({ _id: user._id }, { $set: { phone } }).exec();
        report.users.updated += 1;
      }
    }
  }

  for (const member of await CircleMember.find({}, { phone: 1 }).lean().exec()) {
    report.circleMembers.checked += 1;
    const phone = normalisePhone(member.phone ?? '');
    const id = String(member._id);
    if (!phone) report.circleMembers.invalid.push(id);
    else if (phone !== member.phone) {
      try {
        await CircleMember.updateOne({ _id: member._id }, { $set: { phone } }).exec();
        report.circleMembers.updated += 1;
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        report.circleMembers.conflicts.push(id);
      }
    }
  }

  return report;
}
