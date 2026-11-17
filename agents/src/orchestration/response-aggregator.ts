/**
 * Response aggregator combining outputs, warnings, and sources across single and multi-agent runs in TypeScript.
 */

import { AgentExecutionStatus, ExecutionMode } from '../config/constants.js';
import { logger } from '../core/logger.js';
import { AgentResponse } from './schemas.js';
import { TravelState } from './state.js';

export class ResponseAggregator {
  public async aggregate(state: TravelState): Promise<Partial<TravelState>> {
    const agentOutputs = (state.agentOutputs as Record<string, AgentResponse>) || {};
    const executionMode = state.executionMode || ExecutionMode.SINGLE;
    const errors = state.errors || [];
    const targetAgent = state.targetAgent;

    logger.debug(
      {
        sessionId: state.sessionId,
        executionMode,
        executedAgents: state.executedAgents,
      },
      'Aggregating response',
    );

    // 1. Handle Unsupported Queries (Never routed to random agents)
    if (executionMode === ExecutionMode.UNSUPPORTED) {
      return {
        finalResponse:
          'We could not identify a supported travel intent for your request. ' +
          'JOURNEY currently supports: safety inquiries, translations, travel disruptions, ' +
          'crisis problem solving, personalized recommendations, and voice interaction.',
        executionStatus: 'unsupported',
      };
    }

    // 2. Handle Ambiguous Queries
    if (executionMode === ExecutionMode.AMBIGUOUS) {
      return {
        finalResponse:
          'Your request is too ambiguous or brief. Please provide additional details ' +
          'regarding your travel destination, dates, or specific issue.',
        executionStatus: 'ambiguous',
      };
    }

    // 3. Handle Failures & Errors
    if (errors.length > 0 && Object.keys(agentOutputs).length === 0) {
      return {
        finalResponse: `Workflow failed: ${errors.join('; ')}`,
        executionStatus: 'failed',
      };
    }

    // 4. Multi-Agent Coordinated Output Aggregation
    if (executionMode === ExecutionMode.MULTI && Object.keys(agentOutputs).length > 0) {
      const allScaffolds = Object.values(agentOutputs).every(
        out => out.status === AgentExecutionStatus.NOT_IMPLEMENTED,
      );

      if (allScaffolds) {
        const agentsStr = Object.keys(agentOutputs).join(', ');
        return {
          finalResponse:
            `Coordinated multi-agent workflow dispatched to: [${agentsStr}]. ` +
            'Phase 1 foundation is active (specialized agent business logic executes in Phase 2).',
          executionStatus: AgentExecutionStatus.NOT_IMPLEMENTED,
        };
      }

      const sections: string[] = [];
      for (const [name, out] of Object.entries(agentOutputs)) {
        const res =
          out.result !== null && out.result !== undefined
            ? typeof out.result === 'object'
              ? JSON.stringify(out.result)
              : String(out.result)
            : out.status;
        const formattedName = name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        sections.push(`[${formattedName}]: ${res}`);
      }

      const finalStatus =
        errors.length > 0 ? 'completed_with_errors' : AgentExecutionStatus.SUCCESS;

      return {
        finalResponse: sections.join('\n\n'),
        executionStatus: finalStatus,
      };
    }

    // 5. Single-Agent Output Aggregation
    if (targetAgent && agentOutputs[targetAgent]) {
      const output = agentOutputs[targetAgent];
      const status = output.status || 'unknown';

      let finalText: string;
      if (status === AgentExecutionStatus.NOT_IMPLEMENTED) {
        finalText =
          `Agent '${targetAgent}' received the query. ` +
          'Phase 1 foundation is active (agent business logic will execute in Phase 2).';
      } else if (status === AgentExecutionStatus.FAILURE) {
        const errMsg = output.error || 'Unknown agent execution failure';
        finalText = `Agent '${targetAgent}' failed: ${errMsg}`;
      } else {
        finalText =
          output.result !== null && output.result !== undefined
            ? typeof output.result === 'object'
              ? JSON.stringify(output.result)
              : String(output.result)
            : 'Operation completed successfully.';
      }

      return {
        finalResponse: finalText,
        executionStatus: errors.length > 0 ? 'completed_with_errors' : status,
      };
    }

    // 6. Fallback if no output was generated
    return {
      finalResponse: 'No agent output was generated for this request.',
      executionStatus: errors.length > 0 ? 'failed' : 'completed',
    };
  }
}

export const responseAggregator = new ResponseAggregator();

export async function responseAggregatorNode(state: TravelState): Promise<Partial<TravelState>> {
  return responseAggregator.aggregate(state);
}
