import { config } from '../shared/config.js';
import { logger } from '../shared/logger.js';
import { connectMongoDB } from '../shared/mongoose.js';
import { startAgentRunner, startHealWatcher, startSmsWorker } from '../shared/queues.js';
import { attachSockets } from '../shared/sockets.js';
import { processSmsNotification } from '../modules/notify/notify.service.js';
import { runAgentJob } from '../modules/planning/agent-run.js';
import { watchTick } from '../modules/autoheal/autoheal.watcher.js';
import { purgeDeletedTrips } from '../modules/trips/trips.lifecycle.js';
import { buildApp } from './build-app.js';

const PURGE_INTERVAL_MS = 3600000;

async function start(): Promise<void> {
  await connectMongoDB(config.MONGODB_URL);
  const app = await buildApp();
  attachSockets(app);
  startAgentRunner(runAgentJob);
  startSmsWorker(processSmsNotification);
  if (config.HEAL_WATCHER) await startHealWatcher(() => watchTick(), config.HEAL_WATCH_INTERVAL_SEC);
  const purge = () => void purgeDeletedTrips().then((n) => n && logger.info({ purged: n }, 'Purged deleted trips')).catch((err: unknown) => logger.error({ err }, 'Trip purge failed'));
  purge();
  setInterval(purge, PURGE_INTERVAL_MS).unref();
  await app.listen({ port: config.PORT, host: config.HOST });
}

start().catch((err: unknown) => {
  logger.error({ err }, 'API failed to start');
  process.exit(1);
});
