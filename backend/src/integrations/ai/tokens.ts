import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';

export interface ToolTokenClaims {
  sub: string;
  tripId: string;
  requestId: string;
  scope: 'tools';
}

const TOOL_AUDIENCE = 'tavira-tools';

const ToolTokenPayload = z.object({
  sub: z.string().min(1),
  tripId: z.string().min(1),
  requestId: z.string().min(1),
  scope: z.literal('tools'),
});

function toolSecret(): string {
  return config.AI_SERVICE_URL && config.AI_TOOL_SECRET ? config.AI_TOOL_SECRET : config.JWT_SECRET;
}

export function signToolToken(claims: Omit<ToolTokenClaims, 'scope'>): string {
  return jwt.sign({ tripId: claims.tripId, requestId: claims.requestId, scope: 'tools' }, toolSecret(), {
    subject: claims.sub,
    audience: TOOL_AUDIENCE,
    expiresIn: '10m',
    algorithm: 'HS256',
  });
}

export function verifyToolToken(token: string | undefined): ToolTokenClaims {
  if (!token) throw new AppError('UNAUTHENTICATED', 'Missing tool token');
  try {
    const payload = jwt.verify(token, toolSecret(), { audience: TOOL_AUDIENCE, algorithms: ['HS256'] });
    return ToolTokenPayload.parse(payload);
  } catch {
    throw new AppError('UNAUTHENTICATED', 'Invalid or expired tool token');
  }
}
