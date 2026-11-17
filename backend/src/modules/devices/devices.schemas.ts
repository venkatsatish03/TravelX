import { z } from 'zod';

export const RegisterDeviceBody = z.object({
  deviceId: z.string().trim().min(1).max(128),
  publicKey: z.string().trim().min(1).max(256),
  platform: z.enum(['ios', 'android', 'web']),
});
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceBody>;
