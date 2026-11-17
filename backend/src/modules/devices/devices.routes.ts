import type { FastifyInstance } from 'fastify';
import { currentUser } from '../../shared/http.js';
import { RegisterDeviceBody } from './devices.schemas.js';
import { registerDevice } from './devices.service.js';

export async function devicesRoutes(app: FastifyInstance): Promise<void> {
  app.post('/devices', async (req) => registerDevice(currentUser(req).id, RegisterDeviceBody.parse(req.body)));
}
