import { AgentEvent } from '../contracts/agent.js';
import { logger } from '../../core/logger.js';

export type InternalAgentStatus = 'RUNNING' | 'COMPLETED' | 'WAITING_FOR_APPROVAL' | 'FAILED' | 'started' | 'finished' | 'needs_input' | 'failed';

export function mapStatusToEventStatus(status: InternalAgentStatus | string): 'started' | 'finished' | 'needs_input' | 'failed' {
  switch (status.toUpperCase()) {
    case 'RUNNING':
    case 'STARTED':
      return 'started';
    case 'COMPLETED':
    case 'FINISHED':
    case 'SUCCESS':
      return 'finished';
    case 'WAITING_FOR_APPROVAL':
    case 'NEEDS_INPUT':
    case 'REQUIRES_APPROVAL':
      return 'needs_input';
    case 'FAILED':
    case 'ERROR':
      return 'failed';
    default:
      return 'started';
  }
}

export async function emitAgentEvent(
  toolBaseUrl: string | undefined,
  authToken: string | undefined,
  event: {
    requestId: string;
    step: string;
    status: InternalAgentStatus | string;
    message?: string;
    agent?: string;
    durationMs?: number;
    sources?: Array<{ name: string; retrievedAt: string }>;
  },
): Promise<void> {
  if (!toolBaseUrl) {
    return;
  }

  const normalizedStatus = mapStatusToEventStatus(event.status);
  const payload: AgentEvent = {
    requestId: event.requestId,
    step: event.step,
    status: normalizedStatus,
    message: event.message,
    agent: event.agent,
    durationMs: event.durationMs !== undefined ? Math.max(0, Math.round(event.durationMs)) : undefined,
    sources: event.sources,
  };

  // Tavira backend contract: POST {toolBaseUrl}/internal/agent-events with the run's bearer token.
  const url = `${toolBaseUrl.replace(/\/+$/, '')}/internal/agent-events`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.warn({ url, status: res.status, step: payload.step }, 'Agent event was not accepted by the backend');
    }
  } catch (err) {
    logger.warn({ url, err: (err as Error).message, step: payload.step }, 'Failed to post agent event');
  }
}

