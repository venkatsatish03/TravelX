import { Schema, model, type Document, type Types } from 'mongoose';

export type ApprovalStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled';
export type BookableKind = 'train' | 'flight' | 'stay';

export interface IApprovalItem {
  legId: string;
  kind: BookableKind;
  title: string;
  amount: number;
  provider: string;
  handoffUrl?: string | null;
}

export interface IApproval extends Document {
  tripId: Types.ObjectId;
  userId: Types.ObjectId;
  planId: string;
  version: number;
  items: IApprovalItem[];
  total: number;
  status: ApprovalStatus;
  expiresAt: Date;
  confirmedAt?: Date;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ApprovalItemSchema = new Schema<IApprovalItem>(
  {
    legId: { type: String, required: true },
    kind: { type: String, required: true, enum: ['train', 'flight', 'stay'] satisfies BookableKind[] },
    title: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    provider: { type: String, required: true },
    handoffUrl: { type: String, default: null },
  },
  { _id: false },
);

const ApprovalSchema = new Schema<IApproval>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    planId: { type: String, required: true },
    version: { type: Number, required: true, min: 1 },
    items: { type: [ApprovalItemSchema], required: true },
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['pending', 'confirmed', 'expired', 'cancelled'] satisfies ApprovalStatus[], default: 'pending' },
    expiresAt: { type: Date, required: true },
    confirmedAt: { type: Date },
    idempotencyKey: { type: String },
  },
  { timestamps: true, collection: 'approvals' },
);

ApprovalSchema.index({ tripId: 1, createdAt: -1 });
ApprovalSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });

export const Approval = model<IApproval>('Approval', ApprovalSchema);
