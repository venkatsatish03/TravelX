import { AppError } from '../../shared/contracts/errors.js';
import { Device, type IDevice } from './devices.model.js';
import { ed25519PublicKey } from './devices.keys.js';
import type { RegisterDeviceBody } from './devices.schemas.js';

export interface DeviceView {
  deviceId: string;
  platform: IDevice['platform'];
  publicKey: string;
  updatedAt: string;
}

function view(d: IDevice): DeviceView {
  return { deviceId: d.deviceId, platform: d.platform, publicKey: d.publicKey, updatedAt: d.updatedAt.toISOString() };
}

export async function registerDevice(userId: string, body: RegisterDeviceBody): Promise<DeviceView> {
  if (!ed25519PublicKey(body.publicKey)) throw new AppError('VALIDATION_FAILED', 'publicKey must be an Ed25519 public key in base64 (raw 32 bytes or SPKI)');
  const device = await Device.findOneAndUpdate(
    { userId, deviceId: body.deviceId },
    { $set: { publicKey: body.publicKey, platform: body.platform } },
    { upsert: true, returnDocument: 'after' },
  ).exec();
  return view(device);
}

export async function publicKeysOf(userId: string): Promise<string[]> {
  const devices = await Device.find({ userId }, { publicKey: 1 }).exec();
  return devices.map((d) => d.publicKey);
}
