import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { ConsentParams, PutConsentBody } from './consent.schemas.js';
import { listConsents, setConsent } from './consent.service.js';

export async function consentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/consents', async (req) => listConsents(currentUser(req).id));

  app.put('/consents/:purpose', async (req) => {
    const { purpose } = ConsentParams.parse(req.params);
    const userAgent = req.headers['user-agent'];
    return setConsent(currentUser(req).id, purpose, PutConsentBody.parse(req.body), { ipAddress: req.ip, ...(userAgent ? { userAgent } : {}) });
  });
}
