/**
 * Health check utilities for Groq AI inference.
 */

import { GroqClient } from './groq.client.js';
import { GroqHealthStatus } from './groq.types.js';

export async function checkGroqHealth(client: GroqClient): Promise<GroqHealthStatus> {
  return client.healthCheck();
}

