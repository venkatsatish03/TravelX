import { Schema, model, type Document, type Types } from 'mongoose';

export type CircleRole = 'traveller' | 'family' | 'friend';
export type InviteStatus = 'invited' | 'accepted' | 'removed';

export interface ICircleMember extends Document {
  tripId: Types.ObjectId;
  userId?: Types.ObjectId | null;
  name: string;
  phone: string;
  role: CircleRole;
  canSeeLocation: boolean;
  inviteStatus: InviteStatus;
  inviteCode: string;
  invitedBy: Types.ObjectId;
  acceptedAt?: Date | null;
  removedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CircleMemberSchema = new Schema<ICircleMember>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
    role: { type: String, required: true, enum: ['traveller', 'family', 'friend'] satisfies CircleRole[] },
    canSeeLocation: { type: Boolean, required: true, default: false },
    inviteStatus: { type: String, required: true, enum: ['invited', 'accepted', 'removed'] satisfies InviteStatus[], default: 'invited' },
    inviteCode: { type: String, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    acceptedAt: { type: Date, default: null },
    removedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'circleMembers' },
);

CircleMemberSchema.index({ inviteCode: 1 }, { unique: true });
CircleMemberSchema.index({ tripId: 1, inviteStatus: 1 });
CircleMemberSchema.index({ userId: 1, inviteStatus: 1 });
CircleMemberSchema.index({ tripId: 1, phone: 1 }, { unique: true, partialFilterExpression: { inviteStatus: { $in: ['invited', 'accepted'] } } });

export const CircleMember = model<ICircleMember>('CircleMember', CircleMemberSchema);
