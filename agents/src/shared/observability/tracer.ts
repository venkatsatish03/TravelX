import { v4 as uuidv4 } from 'uuid';
import { logger } from '../logger/logger.js';
import { TraceInfo } from '../contracts/agent-response.schema.js';

export interface TraceContext {
  traceId: string;
  spanId: string;
  agent: string;
  requestId: string;
  userId: string;
  tripId?: string;
  startTime: number;
}

export class AgentTracer {
  public static startTrace(agent: string, requestId: string, userId: string, tripId?: string): TraceContext {
    const traceId = uuidv4();
    const spanId = uuidv4();
    const startTime = Date.now();

    logger.info(
      {
        traceId,
        spanId,
        agent,
        requestId,
        userRef: this.maskIdentifier(userId),
        tripRef: tripId ? this.maskIdentifier(tripId) : undefined
      },
      `Started trace for agent '${agent}'`
    );

    return {
      traceId,
      spanId,
      agent,
      requestId,
      userId,
      tripId,
      startTime
    };
  }

  public static completeTrace(
    context: TraceContext,
    details: {
      rsiIterations: number;
      rsiFinalScore?: number;
      rslVersionApplied?: string;
      tokenUsage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      };
    }
  ): TraceInfo {
    const durationMs = Date.now() - context.startTime;

    logger.info(
      {
        traceId: context.traceId,
        agent: context.agent,
        durationMs,
        rsiIterations: details.rsiIterations,
        rsiFinalScore: details.rsiFinalScore,
        tokenUsage: details.tokenUsage
      },
      `Completed trace for agent '${context.agent}' in ${durationMs}ms`
    );

    return {
      traceId: context.traceId,
      spanId: context.spanId,
      executionDurationMs: durationMs,
      tokenUsage: details.tokenUsage,
      rsiIterations: details.rsiIterations,
      rsiFinalScore: details.rsiFinalScore,
      rslAppliedVersion: details.rslVersionApplied
    };
  }

  public static recordToolInvocation(
    context: TraceContext,
    toolName: string,
    durationMs: number,
    success: boolean,
    error?: Error
  ): void {
    logger.info(
      {
        traceId: context.traceId,
        agent: context.agent,
        toolName,
        durationMs,
        success,
        error: error?.message
      },
      `Tool call '${toolName}' executed in ${durationMs}ms (Success: ${success})`
    );
  }

  private static maskIdentifier(id: string): string {
    if (id.length <= 8) return id;
    return `${id.substring(0, 4)}...${id.substring(id.length - 4)}`;
  }
}

