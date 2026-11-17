import { z } from 'zod';

const SEPARATORS = /[\s\-.()[\]{}]/g;
export const E164 = /^\+[1-9]\d{7,14}$/;

export function normalisePhone(raw: string): string | null {
  const digits = raw.trim().replace(SEPARATORS, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0\d{10}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  return E164.test(digits) ? digits : null;
}

export const PHONE_MESSAGE = 'Phone must be an Indian mobile number or E.164, like +919900000001';

export const PhoneInput = z.string().transform((value, ctx) => {
  const phone = normalisePhone(value);
  if (phone) return phone;
  ctx.addIssue({ code: 'custom', message: PHONE_MESSAGE });
  return z.NEVER;
});
