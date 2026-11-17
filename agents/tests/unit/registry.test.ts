import { describe, expect, it } from 'vitest';
import '../../src/agents/index.js'; // Registers all agents
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { AgentNotFoundError } from '../../src/core/errors.js';
import { agentRegistry } from '../../src/orchestration/registry.js';

describe('AgentRegistry', () => {
  it('should have all 13 specialized agents registered', () => {
    const registeredNames = agentRegistry.listAgentNames();
    expect(registeredNames).toContain(AgentName.TRIP_PLANNER);
    expect(registeredNames).toContain(AgentName.DESTINATION);
    expect(registeredNames).toContain(AgentName.BOOKING);
    expect(registeredNames).toContain(AgentName.ITINERARY);
    expect(registeredNames).toContain(AgentName.BUDGET);
    expect(registeredNames).toContain(AgentName.LOCAL_DISCOVERY);
    expect(registeredNames).toContain(AgentName.TRAVEL_COMPANION);
    expect(registeredNames).toContain(AgentName.SAFETY);
    expect(registeredNames).toContain(AgentName.TRANSLATOR);
    expect(registeredNames).toContain(AgentName.DISRUPTION);
    expect(registeredNames).toContain(AgentName.PROBLEM_SOLVER);
    expect(registeredNames).toContain(AgentName.PERSONALIZATION);
    expect(registeredNames).toContain(AgentName.VOICE);
    expect(registeredNames.length).toBe(13);
  });

  it('should return registration info for all agents', () => {
    const list = agentRegistry.listAgents();
    expect(list.length).toBe(13);
    for (const info of list) {
      expect(info.agentName).toBeDefined();
      expect(info.description).toBeDefined();
      expect(Array.isArray(info.supportedIntents)).toBe(true);
      expect(info.isAvailable).toBe(true);
    }
  });

  it('should retrieve a registered agent by name', () => {
    const agent = agentRegistry.get(AgentName.SAFETY);
    expect(agent.agentName).toBe(AgentName.SAFETY);
    expect(agent.description).toContain('safety');

    const tripPlanner = agentRegistry.get(AgentName.TRIP_PLANNER);
    expect(tripPlanner.agentName).toBe(AgentName.TRIP_PLANNER);
    expect(tripPlanner.description).toContain('proposals');
  });

  it('should throw AgentNotFoundError for unregistered agent', () => {
    expect(() => agentRegistry.get('non_existent_agent')).toThrow(AgentNotFoundError);
  });

  it('should report health for all 13 specialized agents as production_ready', async () => {
    const health = await agentRegistry.checkAgentsHealth();
    expect(Object.keys(health).length).toBe(13);
    for (const name of Object.values(AgentName)) {
      expect(health[name].status).toBe(AgentExecutionStatus.SUCCESS);
      expect(health[name].runtime).toBe('production_ready');
    }
  });
});
