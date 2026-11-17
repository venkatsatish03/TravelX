import { z } from 'zod';
import { PhoneInput } from '../../shared/contracts/phone.js';

export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 8;

export const InviteBody = z.object({
  name: z.string().trim().min(1).max(80),
  phone: PhoneInput,
  role: z.enum(['traveller', 'family', 'friend']),
  canSeeLocation: z.boolean().default(false),
});
export type InviteBody = z.infer<typeof InviteBody>;

export const JoinBody = z.object({
  inviteCode: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().length(INVITE_CODE_LENGTH).regex(new RegExp(`^[${INVITE_CODE_ALPHABET}]+$`))),
});

export const MemberParams = z.object({ id: z.string().min(1), memberId: z.string().min(1) });
