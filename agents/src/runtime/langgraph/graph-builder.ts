import { StateGraph, CompiledStateGraph, MemorySaver } from '@langchain/langgraph';
import { BaseCheckpointSaver } from '@langchain/langgraph-checkpoint';
import { BaseAgentState } from './state.js';
import { logger } from '../../shared/logger/logger.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';

/**
 * Replaceable in-memory development checkpointer.
 * Independent of MongoDB.
 */
export const devMemorySaver = new MemorySaver();

export interface GraphBuildOptions {
  checkpointer?: BaseCheckpointSaver;
  recursionLimit?: number;
}

export class SharedGraphBuilder {
  /**
   * Helper that wraps an agent's node execution in a try/catch block
   * to guarantee that unexpected errors are captured in the state rather than
   * crashing the entire process.
   */
  public static wrapNode<S extends BaseAgentState>(
    nodeName: string,
    fn: (state: S) => Promise<Partial<S>>
  ): (state: S) => Promise<Partial<S>> {
    return async (state: S): Promise<Partial<S>> => {
      const startTime = Date.now();
      try {
        logger.debug({ nodeName, threadId: state.threadId }, `Executing LangGraph node: ${nodeName}`);
        const result = await fn(state);
        const duration = Date.now() - startTime;
        logger.debug({ nodeName, durationMs: duration }, `Completed node: ${nodeName}`);
        return result;
      } catch (error) {
        const duration = Date.now() - startTime;
        logger.error({ nodeName, durationMs: duration, error }, `Node execution failed: ${nodeName}`);
        return {
          error: {
            code: 'INTERNAL_EXECUTION_ERROR',
            message: (error as Error).message,
            details: error
          }
        } as unknown as Partial<S>;
      }
    };
  }

  /**
   * Compiles an agent's StateGraph with a replaceable checkpointer.
   * Defaults to in-memory development checkpointer (MongoDB independent).
   */
  public static compileGraph<S extends BaseAgentState>(
    graph: StateGraph<any>,
    options?: GraphBuildOptions
  ): CompiledStateGraph<S, Partial<S>> {
    const saver = options?.checkpointer ?? devMemorySaver;
    return graph.compile({
      checkpointer: saver
    }) as unknown as CompiledStateGraph<S, Partial<S>>;
  }

  /**
   * Generates a deterministic thread ID following the convention:
   * tripId:agent:sessionId (or userId:agent:requestId)
   */
  public static createThreadId(request: AgentRequest): string {
    const tripPart = request.tripId ?? request.userId;
    const sessionPart = request.sessionId ?? request.requestId;
    return `${tripPart}:${request.agent}:${sessionPart}`;
  }
}
