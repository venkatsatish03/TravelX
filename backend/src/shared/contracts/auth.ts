import { z } from 'zod';
import { PhoneInput } from './phone.js';

export const Email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const Password = z
  .string()
  .min(8)
  .max(72)
  .regex(/[A-Za-z]/, 'Password needs at least one letter')
  .regex(/\d/, 'Password needs at least one digit');

export const SignupBody = z.object({
  name: z.string().trim().min(2).max(60),
  age: z.number().int().min(13).max(100),
  email: Email,
  phone: PhoneInput,
  password: Password,
});
export type SignupBody = z.infer<typeof SignupBody>;

export const LoginBody = z.object({
  email: Email,
  password: z.string().min(1).max(200),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const AuthUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  age: z.number().int(),
});
export type AuthUser = z.infer<typeof AuthUser>;

export const AuthResponse = z.object({
  accessToken: z.string(),
  user: AuthUser,
  onboardingComplete: z.boolean(),
});
export type AuthResponse = z.infer<typeof AuthResponse>;
