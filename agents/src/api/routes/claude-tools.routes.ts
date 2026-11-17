/**
 * Fastify route handlers for internal Claude tools endpoints.
 *
 * Exposes:
 *  - POST /internal/tools/search_transport
 *  - POST /internal/tools/search_stays
 *  - POST /internal/tools/estimate_commute
 */

import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import {
  generateTransportCards,
  generateStays,
  estimateCommuteInternal,
} from '../../integrations/claude/claude-tools-server.js';

export const claudeToolsRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.post('/internal/tools/search_transport', async (request, reply) => {
    const body = (request.body as any) || {};
    const tripId = body.tripId || 'chennai';
    const mode = body.mode || 'train';
    const from = body.from;
    const to = body.to;
    const date = body.date;
    const result = generateTransportCards(tripId, mode, from, to, date);
    return reply.status(200).send(result);
  });

  fastify.post('/internal/tools/search_stays', async (request, reply) => {
    const body = (request.body as any) || {};
    const tripId = body.tripId || 'chennai';
    const near = body.near || 'Chennai Consulate';
    const checkIn = body.checkIn;
    const checkOut = body.checkOut;
    const result = generateStays(tripId, near, checkIn, checkOut);
    return reply.status(200).send(result);
  });

  fastify.post('/internal/tools/estimate_commute', async (request, reply) => {
    const body = (request.body as any) || {};
    const from = body.from;
    const to = body.to;
    const mode = body.mode || 'cab';
    const result = estimateCommuteInternal(from, to, mode);
    return reply.status(200).send(result);
  });
};
