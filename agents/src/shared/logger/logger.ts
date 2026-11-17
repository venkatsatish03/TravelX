import pino from 'pino';
import { env } from '../../config/env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'authorization',
      'apiKey',
      'GEMINI_API_KEY',
      'password',
      'secret',
      'token',
      'creditCard',
      'cardNumber',
      'cvv',
      'signature'
    ],
    censor: '[REDACTED]'
  },
  timestamp: pino.stdTimeFunctions.isoTime
});

export type Logger = typeof logger;

