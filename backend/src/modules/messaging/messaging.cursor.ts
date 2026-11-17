import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';

export interface Cursor {
  receivedAt: Date;
  id: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.receivedAt.getTime()}_${c.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): Cursor {
  const invalid = new AppError('VALIDATION_FAILED', 'Invalid cursor');
  const [ms, id] = Buffer.from(raw, 'base64url').toString('utf8').split('_');
  const time = Number(ms);
  if (!id || !isValidObjectId(id) || !Number.isSafeInteger(time)) throw invalid;
  return { receivedAt: new Date(time), id };
}
