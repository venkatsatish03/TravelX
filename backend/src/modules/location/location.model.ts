import { Schema, model, type Document, type Types } from 'mongoose';

export type PointVia = 'direct';

export interface ILocationPoint extends Document {
  tripId: Types.ObjectId;
  userId: Types.ObjectId;
  clientPointId: string;
  lat: number;
  lng: number;
  position: { type: 'Point'; coordinates: [number, number] };
  accuracyM: number;
  speed?: number | null;
  heading?: number | null;
  battery?: number | null;
  capturedAt: Date;
  receivedAt: Date;
  via: PointVia;
}

const LocationPointSchema = new Schema<ILocationPoint>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    clientPointId: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    position: {
      type: { type: String, enum: ['Point'], required: true },
      coordinates: { type: [Number], required: true },
    },
    accuracyM: { type: Number, required: true },
    speed: { type: Number, default: null },
    heading: { type: Number, default: null },
    battery: { type: Number, default: null },
    capturedAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true },
    via: { type: String, enum: ['direct'] satisfies PointVia[], required: true, default: 'direct' },
  },
  { collection: 'locationPoints' },
);

LocationPointSchema.index({ userId: 1, clientPointId: 1 }, { unique: true });
LocationPointSchema.index({ tripId: 1, userId: 1, capturedAt: -1 });
LocationPointSchema.index({ position: '2dsphere' });

export const LocationPoint = model<ILocationPoint>('LocationPoint', LocationPointSchema);
