/**
 * Main server entry point for Tavira — Intelligent Travel Companion & Planner in TypeScript.
 */

import { buildApp } from './app.js';
import { getEnv } from './config/env.js';
import { logger } from './core/logger.js';
import {
  startClaudeToolsServer,
  stopClaudeToolsServer,
} from './integrations/claude/claude-tools-server.js';

async function main(): Promise<void> {
  const env = getEnv();
  const app = await buildApp();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    try {
      await stopClaudeToolsServer();
      await app.close();
      logger.info('Server closed cleanly.');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during server shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', reason => {
    logger.error({ reason }, 'Unhandled Promise Rejection');
  });

  process.on('uncaughtException', err => {
    logger.fatal({ err }, 'Uncaught Exception');
    process.exit(1);
  });

  try {
    // The local companion tools server returns made-up cards and listens on the backend's port
    // (3000), so it only starts when explicitly asked for. Real tools come from the Tavira backend
    // at context.toolBaseUrl/internal/tools/*.
    if (process.env.ENABLE_LOCAL_TOOL_SERVER === '1') {
      await startClaudeToolsServer();
    } else {
      logger.info('Local tools server disabled (set ENABLE_LOCAL_TOOL_SERVER=1 to enable)');
    }

    const address = await app.listen({
      port: env.APP_PORT,
      host: env.APP_HOST,
    });
    logger.info(
      {
        appName: env.APP_NAME,
        environment: env.APP_ENV,
        address,
        port: env.APP_PORT,
      },
      'Tavira — Intelligent Travel Companion & Planner server is online and listening',
    );
  } catch (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  }
}

export { buildApp as createServer, buildApp };

// Only execute main when file is run directly
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  void main();
}

