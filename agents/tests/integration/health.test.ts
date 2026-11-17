import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';

describe('Health and Diagnostics API', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health should return 200 OK with app metadata', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('ok');
    expect(body.appName).toBe('journey-ai-engine');
    expect(body.timestamp).toBeDefined();
  });

  it('GET /ready should return readiness probe response', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/ready',
    });

    // In dev/test environment without local live Mongo/Redis, returns 200 degraded
    expect([200, 503]).toContain(response.statusCode);
    const body = response.json();
    expect(body.status).toBeDefined();
    expect(body.dependencies).toBeDefined();
    expect(body.dependencies.mongodb).toBeDefined();
    expect(body.dependencies.redis).toBeDefined();
    expect(body.providers).toBeDefined();
  });
});
