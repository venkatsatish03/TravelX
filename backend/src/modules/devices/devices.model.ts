import { Schema, model, type Document, type Types } from 'mongoose';

export type DevicePlatform = 'ios' | 'android' | 'web';

export interface IDevice extends Document {
  userId: Types.ObjectId;
  deviceId: string;
  publicKey: string;
  platform: DevicePlatform;
  createdAt: Date;
  updatedAt: Date;
}

const DeviceSchema = new Schema<IDevice>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deviceId: { type: String, required: true },
    publicKey: { type: String, required: true },
    platform: { type: String, required: true, enum: ['ios', 'android', 'web'] satisfies DevicePlatform[] },
  },
  { timestamps: true, collection: 'devices' },
);

DeviceSchema.index({ userId: 1, deviceId: 1 }, { unique: true });

export const Device = model<IDevice>('Device', DeviceSchema);
