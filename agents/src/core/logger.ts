import pino from 'pino';
import { getEnv } from '../config/env.js';

const env = getEnv();

export const logger = pino({
  level: env.LOG_LEVEL || 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-api-key"]',
      '*.password',
      '*.secret',
      '*.token',
      '*.apiKey',
      '*.geminiApiKey',
      '*.JWT_SECRET',
      '*.GEMINI_API_KEY',
      '*.GOOGLE_MAPS_API_KEY',
      '*.WEATHER_API_KEY',
      '*.TRANSLATION_API_KEY',
      'JWT_SECRET',
      'GEMINI_API_KEY',
      'GOOGLE_MAPS_API_KEY',
      'WEATHER_API_KEY',
      'TRANSLATION_API_KEY',
    ],
    remove: false,
    censor: '********',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  transport:
    env.APP_ENV === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined,
});

export function getLogger(name: string): pino.Logger {
  return logger.child({ module: name });
}
