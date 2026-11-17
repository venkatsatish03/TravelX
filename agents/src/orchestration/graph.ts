/**
 * LangGraph workflow definition for JOURNEY agent orchestration in TypeScript.
 */

import { END, START, StateGraph } from '@langchain/langgraph';
import { ExecutionMode } from '../config/constants.js';
import { logger } from '../core/logger.js';
import { responseAggregatorNode } from './response-aggregator.js';
import { TravelState, TravelStateAnnotation } from './state.js';
import { executeMultiAgentsNode, executeSingleAgentNode, supervisorNode } from './supervisor.js';

export const DEFAULT_RECURSION_LIMIT = 25;

export function routeSupervisorOutput(state: TravelState): string {
  const mode = state.executionMode || ExecutionMode.SINGLE;

  if (mode === ExecutionMode.MULTI) {
    return 'execute_multi_agents';
  }
  if (mode === ExecutionMode.SINGLE) {
    return 'execute_single_agent';
  }
  // For ambiguous or unsupported requests, proceed directly to aggregator
  return 'aggregator';
}

type CompiledGraphType = ReturnType<
  ReturnType<(typeof TravelOrchestratorGraph.prototype)['buildGraph']>['compile']
>;

export class TravelOrchestratorGraph {
  public readonly recursionLimit: number;
  public readonly graph: CompiledGraphType;

  constructor(recursionLimit: number = DEFAULT_RECURSION_LIMIT) {
    this.recursionLimit = recursionLimit;
    this.graph = this.buildGraph().compile();
  }

  public buildGraph() {
    return new StateGraph(TravelStateAnnotation)
      .addNode('supervisor', supervisorNode)
      .addNode('execute_single_agent', executeSingleAgentNode)
      .addNode('execute_multi_agents', executeMultiAgentsNode)
      .addNode('aggregator', responseAggregatorNode)
      .addEdge(START, 'supervisor')
      .addConditionalEdges('supervisor', routeSupervisorOutput, {
        execute_single_agent: 'execute_single_agent',
        execute_multi_agents: 'execute_multi_agents',
        aggregator: 'aggregator',
      })
      .addEdge('execute_single_agent', 'aggregator')
      .addEdge('execute_multi_agents', 'aggregator')
      .addEdge('aggregator', END);
  }

  public async ainvoke(
    state: Partial<TravelState>,
    options?: { recursionLimit?: number },
  ): Promise<TravelState> {
    const config = {
      recursionLimit: options?.recursionLimit ?? this.recursionLimit,
    };
    logger.debug({ config }, 'Executing TravelOrchestratorGraph ainvoke');
    return (await this.graph.invoke(state, config)) as TravelState;
  }
}

export const orchestratorGraph = new TravelOrchestratorGraph();
export const travelGraph = orchestratorGraph.graph;
