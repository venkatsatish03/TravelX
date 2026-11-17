import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../../shared/config.js';
import { LoginBody, SignupBody } from '../../shared/contracts/auth.js';
import { AppError } from '../../shared/contracts/errors.js';
import { currentUser, requireUser } from '../../shared/http.js';
import { countIpRequest } from './attempts.js';
import { DemoLoginBody } from './auth.schemas.js';
import { demoLogin, getMe, login, signup } from './auth.service.js';

async function limitByIp(req: FastifyRequest): Promise<void> {
  countIpRequest(req.ip);
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/signup', { preHandler: limitByIp }, async (req, reply) => {
    const created = await signup(SignupBody.parse(req.body));
    reply.code(201);
    return created;
  });

  app.post('/auth/login', { preHandler: limitByIp }, async (req) => login(LoginBody.parse(req.body)));

  app.post('/auth/demo-login', async (req) => {
    if (!config.DEMO_LOGIN) throw new AppError('NOT_FOUND', `Route ${req.method} ${req.url} not found`);
    const { phone } = DemoLoginBody.parse(req.body);
    return demoLogin(phone);
  });

  app.get('/me', { preHandler: requireUser }, async (req) => getMe(currentUser(req).id));
}
