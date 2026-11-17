declare module 'fastify' {
  interface FastifyRequest {
    user?: { id: string };
    correlationId: string;
  }
}

export {};
