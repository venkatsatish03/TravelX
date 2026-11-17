import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { advisoryService } from '../../agents/safety-agent/services/advisory.service.js';
import { destinationSafetyService } from '../../agents/safety-agent/services/destination-safety.service.js';
import { emergencyContactsService } from '../../agents/safety-agent/services/emergency-contacts.service.js';
import { SafetyInputSchema } from '../../agents/safety-agent/schemas.js';

export const safetyRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // 1. Comprehensive Safety Assessment endpoint
  fastify.post('/safety/assess', async (request, reply) => {
    const parseResult = SafetyInputSchema.safeParse(request.body);
    if (!parseResult.success) {
      const fieldErrors = parseResult.error.issues.map(issue => ({
        field: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      }));

      return reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        message: 'Invalid request body provided for safety assessment',
        details: parseResult.error.flatten(),
        fieldErrors,
        timestamp: new Date().toISOString(),
      });
    }

    const userId = (request.headers['x-user-id'] as string) || undefined;
    const assessment = await destinationSafetyService.assessDestination(parseResult.data, userId);
    return reply.status(200).send(assessment);
  });

  // 2. Government Advisories Query endpoint
  fastify.get('/safety/advisories', async (request, reply) => {
    const { country } = request.query as { country?: string };
    if (!country || !country.trim()) {
      return reply.status(400).send({
        error: "Missing required query parameter 'country'",
        code: 'MISSING_QUERY_PARAMETER',
        timestamp: new Date().toISOString(),
      });
    }

    const result = await advisoryService.getAdvisoriesForDestination(country);
    return reply.status(200).send(result);
  });

  // 3. Emergency Contacts Query endpoint
  fastify.get('/safety/emergency-contacts', async (request, reply) => {
    const { country, city, nationality } = request.query as {
      country?: string;
      city?: string;
      nationality?: string;
    };

    if (!country || !country.trim()) {
      return reply.status(400).send({
        error: "Missing required query parameter 'country'",
        code: 'MISSING_QUERY_PARAMETER',
        timestamp: new Date().toISOString(),
      });
    }

    const contacts = await emergencyContactsService.getContactsForDestination(
      country,
      city,
      nationality,
    );
    return reply.status(200).send(contacts);
  });
};
