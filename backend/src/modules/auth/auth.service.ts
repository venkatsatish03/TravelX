import { isValidObjectId } from 'mongoose';
import type { AuthResponse, LoginBody, SignupBody } from '../../shared/contracts/auth.js';
import { AppError } from '../../shared/contracts/errors.js';
import { normalisePhone } from '../../shared/contracts/phone.js';
import type { HomeCity } from '../../shared/contracts/preferences.js';
import { signUserToken } from '../../shared/http.js';
import { User, type IUser } from '../../shared/models.js';
import { isOnboardingComplete, preferencesOf } from '../profile/profile.read.js';
import { loginFailures, tooManyAttempts } from './attempts.js';
import { hashPassword, verifyPassword } from './password.js';

export interface DemoAuthUser {
  id: string;
  name: string;
  phone: string;
}

export interface Me extends DemoAuthUser {
  locale: string;
  email: string | null;
  age: number | null;
  homeCity: HomeCity | null;
  onboardingComplete: boolean;
}

function authResponse(user: IUser): AuthResponse {
  const id = String(user._id);
  return {
    accessToken: signUserToken(id),
    user: { id, name: user.name, email: user.email ?? '', phone: user.phone, age: user.age ?? 0 },
    onboardingComplete: isOnboardingComplete(user),
  };
}

function duplicateField(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || (err as { code?: number }).code !== 11000) return null;
  const pattern = (err as { keyPattern?: Record<string, unknown> }).keyPattern ?? {};
  return Object.keys(pattern)[0] ?? null;
}

const EMAIL_TAKEN = () => new AppError('EMAIL_TAKEN', 'An account with this email already exists');
const PHONE_TAKEN = () => new AppError('PHONE_TAKEN', 'An account with this phone number already exists');

export async function signup(body: SignupBody): Promise<AuthResponse> {
  const [byEmail, byPhone] = await Promise.all([User.exists({ email: body.email }).exec(), User.exists({ phone: body.phone }).exec()]);
  if (byEmail) throw EMAIL_TAKEN();
  if (byPhone) throw PHONE_TAKEN();
  const passwordHash = await hashPassword(body.password);
  try {
    const user = await User.create({ name: body.name, age: body.age, email: body.email, phone: body.phone, passwordHash, locale: 'en-IN', roles: ['traveler'], onboardingCompletedAt: null });
    return authResponse(user);
  } catch (err) {
    const field = duplicateField(err);
    if (field === 'email') throw EMAIL_TAKEN();
    if (field === 'phone') throw PHONE_TAKEN();
    throw err;
  }
}

export async function login(body: LoginBody): Promise<AuthResponse> {
  const retry = loginFailures.blocked(body.email);
  if (retry !== null) throw tooManyAttempts(retry);
  const user = await User.findOne({ email: body.email }).select('+passwordHash').exec();
  const valid = await verifyPassword(body.password, user?.passwordHash);
  if (!user || !valid) {
    loginFailures.hit(body.email);
    throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  loginFailures.clear(body.email);
  return authResponse(user);
}

export async function demoLogin(rawPhone: string): Promise<{ accessToken: string; user: DemoAuthUser }> {
  const phone = normalisePhone(rawPhone);
  const user = phone ? await User.findOne({ phone }).exec() : null;
  if (!user) throw new AppError('USER_NOT_FOUND', `No user with phone ${phone ?? rawPhone}`);
  const id = String(user._id);
  return { accessToken: signUserToken(id), user: { id, name: user.name, phone: user.phone } };
}

export async function getMe(userId: string): Promise<Me> {
  const user = isValidObjectId(userId) ? await User.findById(userId).exec() : null;
  if (!user) throw new AppError('USER_NOT_FOUND', 'User no longer exists');
  const preferences = await preferencesOf(userId);
  return {
    id: String(user._id),
    name: user.name,
    phone: user.phone,
    locale: user.locale,
    email: user.email ?? null,
    age: user.age ?? null,
    homeCity: preferences.homeCity ?? null,
    onboardingComplete: isOnboardingComplete(user),
  };
}
