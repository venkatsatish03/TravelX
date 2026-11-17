import { Schema, model, type Document, type Types } from 'mongoose';

export type CheckInKind = 'ok' | 'delayed' | 'need_help' | 'sos';
export type CheckInVia = 'direct' | 'relay' | 'sms';

export interface ISeenBy {
  userId: Types.ObjectId;
  name: string;
  seenAt: Date;
}

export interface ICheckIn extends Document {
  tripId: Types.ObjectId;
  userId: Types.ObjectId;
  clientId: string;
  kind: CheckInKind;
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
  capturedAt: Date;
  receivedAt: Date;
  via: CheckInVia;
  seenBy: ISeenBy[];
}

const SeenBySchema = new Schema<ISeenBy>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    seenAt: { type: Date, required: true },
  },
  { _id: false },
);

const CheckInSchema = new Schema<ICheckIn>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    clientId: { type: String, required: true },
    kind: { type: String, required: true, enum: ['ok', 'delayed', 'need_help', 'sos'] satisfies CheckInKind[] },
    note: { type: String, default: null },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    capturedAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true },
    via: { type: String, required: true, enum: ['direct', 'relay', 'sms'] satisfies CheckInVia[], default: 'direct' },
    seenBy: { type: [SeenBySchema], default: [] },
  },
  { collection: 'checkIns' },
);

CheckInSchema.index({ userId: 1, clientId: 1 }, { unique: true });
CheckInSchema.index({ tripId: 1, capturedAt: -1 });

export const CheckIn = model<ICheckIn>('CheckIn', CheckInSchema);
