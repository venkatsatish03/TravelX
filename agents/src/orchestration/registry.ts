/**
 * Central Agent Registry and base agent interface for JOURNEY AI Engine in TypeScript.
 */

import { z } from 'zod';
import { AgentExecutionStatus } from '../config/constants.js';
import { AgentNotFoundError } from '../core/errors.js';
import { getLogger } from '../core/logger.js';
import { AgentRegistrationInfo, AgentResponse } from './schemas.js';
import { TravelState } from './state.js';

const logger = getLogger('AgentRegistry');

export interface BaseAgent {
  readonly agentName: string;
  readonly description: string;
  readonly supportedIntents: string[];
  readonly inputSchema: z.ZodTypeAny;
  readonly outputSchema: z.ZodTypeAny;

  execute(state: TravelState): Promise<AgentResponse>;
  getRegistrationInfo(): AgentRegistrationInfo;
}

export abstract class AbstractBaseAgent implements BaseAgent {
  readonly agentName: string = '';
  readonly description: string = '';
  readonly supportedIntents: string[] = [];
  readonly inputSchema: z.ZodTypeAny = z.object({});
  readonly outputSchema: z.ZodTypeAny = z.object({});

  constructor(
    agentName?: string,
    description?: string,
    supportedIntents?: string[],
    inputSchema?: z.ZodTypeAny,
    outputSchema?: z.ZodTypeAny,
  ) {
    if (agentName) this.agentName = agentName;
    if (description) this.description = description;
    if (supportedIntents) this.supportedIntents = supportedIntents;
    if (inputSchema) this.inputSchema = inputSchema;
    if (outputSchema) this.outputSchema = outputSchema;
  }

  createSuccessResponse(result: unknown, sources: string[] = []): AgentResponse {
    return {
      agentName: this.agentName,
      status: AgentExecutionStatus.SUCCESS,
      result,
      confidence: 1.0,
      sources,
      retrievedAt: new Date().toISOString(),
      warnings: [],
      requiresUserAction: false,
      error: null,
    };
  }

  abstract execute(state: TravelState): Promise<AgentResponse>;

  getRegistrationInfo(): AgentRegistrationInfo {
    return {
      agentName: this.agentName,
      description: this.description,
      supportedIntents: this.supportedIntents,
      isAvailable: true,
      inputSchemaName: this.inputSchema.description || `${this.agentName}_input`,
      outputSchemaName: this.outputSchema.description || `${this.agentName}_output`,
    };
  }
}

export class AgentRegistry {
  private readonly agents = new Map<string, BaseAgent>();

  register(agent: BaseAgent): void {
    if (this.agents.has(agent.agentName)) {
      logger.warn(`Overwriting existing agent '${agent.agentName}' in registry.`);
    }
    this.agents.set(agent.agentName, agent);
    logger.info(`Registered agent: ${agent.agentName} (${agent.description})`);
  }

  get(agentName: string): BaseAgent {
    const agent = this.agents.get(agentName);
    if (!agent) {
      throw new AgentNotFoundError(agentName);
    }
    return agent;
  }

  getAgent(agentName: string): BaseAgent {
    return this.get(agentName);
  }

  has(agentName: string): boolean {
    return this.agents.has(agentName);
  }

  hasAgent(agentName: string): boolean {
    return this.has(agentName);
  }

  listAgents(): AgentRegistrationInfo[] {
    return Array.from(this.agents.values()).map(a => a.getRegistrationInfo());
  }

  listAgentNames(): string[] {
    return Array.from(this.agents.keys());
  }

  getByIntent(intent: string): BaseAgent[] {
    return Array.from(this.agents.values()).filter(a => a.supportedIntents.includes(intent));
  }

  async checkAgentsHealth(): Promise<Record<string, Record<string, unknown>>> {
    const statuses: Record<string, Record<string, unknown>> = {};
    for (const [name, agent] of this.agents.entries()) {
      statuses[name] = {
        agentName: name,
        status: AgentExecutionStatus.SUCCESS,
        description: agent.description,
        supportedIntents: agent.supportedIntents,
        runtime: 'production_ready',
      };
    }
    return statuses;
  }
}

export const agentRegistry = new AgentRegistry();
