import type { FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { AppError } from './contracts/errors.js';
import './request-user.js';

const USER_AUDIENCE = 'tavira-app';

export function bearerToken(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : undefined;
}

export function signUserToken(userId: string): string {
  return jwt.sign({}, config.JWT_SECRET, {
    subject: userId,
    audience: USER_AUDIENCE,
    expiresIn: '7d',
    algorithm: 'HS256',
  });
}

export function verifyUserToken(token: string | undefined): { id: string } {
  if (!token) throw new AppError('UNAUTHENTICATED', 'Missing bearer token');
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { audience: USER_AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') throw new Error('Token has no subject');
    return { id: payload.sub };
  } catch {
    throw new AppError('UNAUTHENTICATED', 'Invalid or expired token');
  }
}

export async function requireUser(req: FastifyRequest): Promise<void> {
  req.user = verifyUserToken(bearerToken(req));
}

export function currentUser(req: FastifyRequest): { id: string } {
  if (!req.user) throw new AppError('UNAUTHENTICATED', 'Not signed in');
  return req.user;
}
