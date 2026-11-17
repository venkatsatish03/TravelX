import { createRequire } from 'node:module';
import { pino, type LoggerOptions } from 'pino';
import { config } from './config.js';

function hasPinoPretty(): boolean {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

function loggerOptions(): LoggerOptions {
  const level = config.NODE_ENV === 'test' ? 'silent' : 'info';
  if (config.NODE_ENV === 'development' && hasPinoPretty()) {
    return { level, transport: { target: 'pino-pretty' } };
  }
  return { level };
}

export const logger = pino(loggerOptions());
