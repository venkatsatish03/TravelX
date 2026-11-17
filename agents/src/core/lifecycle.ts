import { FastifyInstance } from 'fastify';
import { mongoManager } from '../database/mongodb.js';
import { redisManager } from '../database/redis.js';
import { groqClient } from '../integrations/groq/index.js';
import { amadeusClient } from '../integrations/transport/amadeus.client.js';
import { liveFxClient } from '../integrations/finance/fx.client.js';
import { nominatimClient } from '../integrations/maps/nominatim.client.js';
import { osrmRoutingClient } from '../integrations/transport/osrm.client.js';
import { getLogger } from './logger.js';

const logger = getLogger('Lifecycle');

export async function setupLifecycle(app: FastifyInstance): Promise<void> {
  // Connect to databases and validate providers on startup
  app.addHook('onReady', async () => {
    logger.info('Initializing persistence and cache connections...');
    await mongoManager.connect();
    await redisManager.connect();

    // Startup Provider Validation Matrix
    const providerStatuses: Array<{
      name: string;
      category: string;
      status: 'ACTIVE' | 'DEGRADED' | 'NOT_CONFIGURED';
      notes?: string;
    }> = [
      {
        name: 'Groq Cloud LLM & Vision',
        category: 'Reasoning & Orchestration',
        status: groqClient.isConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED',
      },
      {
        name: 'MongoDB Persistence',
        category: 'Database Storage',
        status: mongoManager.isConnected() ? 'ACTIVE' : 'DEGRADED',
        notes: mongoManager.isConnected() ? undefined : 'Running in degraded in-memory state',
      },
      {
        name: 'Redis Distributed Cache',
        category: 'Cache & Rate Limiting',
        status: redisManager.isConnected() ? 'ACTIVE' : 'DEGRADED',
        notes: redisManager.isConnected() ? undefined : 'In-memory LRU cache fallback active',
      },
      {
        name: 'Frankfurter / ECB FX',
        category: 'Finance & Exchange Rates',
        status: liveFxClient.isConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED',
      },
      {
        name: 'OpenStreetMap Nominatim',
        category: 'Geocoding & Locations',
        status: nominatimClient.isConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED',
      },
      {
        name: 'OSRM Routing Engine',
        category: 'Transit & Distances',
        status: osrmRoutingClient.isConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED',
      },
      {
        name: 'Amadeus GDS Travel API',
        category: 'Flight & Hotel Offers',
        status: amadeusClient.isConfigured() ? 'ACTIVE' : 'NOT_CONFIGURED',
        notes: amadeusClient.isConfigured() ? undefined : 'Fails closed honestly without fake inventory',
      },
      {
        name: 'DeepL Translation API',
        category: 'Multilingual Translation',
        status: process.env.DEEPL_API_KEY ? 'ACTIVE' : 'DEGRADED',
        notes: process.env.DEEPL_API_KEY ? undefined : 'Groq multilingual fallback active',
      },
    ];

    logger.info('--- Production Provider Startup Readiness Matrix ---');
    for (const p of providerStatuses) {
      const extra = p.notes ? ` (${p.notes})` : '';
      if (p.status === 'ACTIVE') {
        logger.info(`[ACTIVE] ${p.name.padEnd(26)} - ${p.category}${extra}`);
      } else if (p.status === 'DEGRADED') {
        logger.warn(`[DEGRADED] ${p.name.padEnd(24)} - ${p.category}${extra}`);
      } else {
        logger.info(`[NOT_CONFIGURED] ${p.name.padEnd(18)} - ${p.category}${extra}`);
      }
    }
    logger.info('----------------------------------------------------');
    logger.info('Lifecycle startup sequence complete.');
  });

  // Disconnect from databases on shutdown
  app.addHook('onClose', async () => {
    logger.info('Executing application shutdown sequence...');
    await redisManager.disconnect();
    await mongoManager.disconnect();
    logger.info('Application shutdown sequence finished cleanly.');
  });
}
