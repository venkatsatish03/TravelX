import { Schema, model, type Document, type Types } from 'mongoose';

/** One document per trip: the owner's live-sharing switch and only their latest point (no history). */
export interface ILocationShare extends Document {
  tripId: Types.ObjectId;
  userId: Types.ObjectId;
  enabled: boolean;
  point: { lat: number; lng: number; accuracyM: number; capturedAt: Date; receivedAt: Date } | null;
  updatedAt: Date;
}

const LocationShareSchema = new Schema<ILocationShare>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    enabled: { type: Boolean, required: true, default: false },
    point: {
      type: new Schema({ lat: Number, lng: Number, accuracyM: Number, capturedAt: Date, receivedAt: Date }, { _id: false }),
      default: null,
    },
  },
  { collection: 'locationShares', timestamps: { createdAt: false, updatedAt: true } },
);

export const LocationShare = model<ILocationShare>('LocationShare', LocationShareSchema);
