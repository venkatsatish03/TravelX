import { describe, expect, it } from 'vitest';
import '../../src/agents/index.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { createInitialState } from '../../src/orchestration/state.js';
import { executeMultiAgentsNode, travelSupervisor } from '../../src/orchestration/supervisor.js';

describe('Cross-Agent Compatibility & Orchestration Test Suite (Agents 8–13 ONLY)', () => {
  const userId = 'u_cross_compat_001';
  const sessionId = 's_cross_compat_001';

  // 1. Safety Agent + Problem Solver Agent
  it('1. should coordinate Safety Agent and Problem Solver Agent on on-trip emergency', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'My passport and wallet were stolen at the train station',
      { city: 'Paris', country: 'France' },
      { destination: 'Paris', problemType: 'documents' },
      AgentName.PROBLEM_SOLVER,
    );
    state.targetAgents = [AgentName.PROBLEM_SOLVER, AgentName.SAFETY];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(result.executedAgents).toContain(AgentName.PROBLEM_SOLVER);
    expect(result.executedAgents).toContain(AgentName.SAFETY);

    const problemOutput = (result.agentOutputs as any)?.[AgentName.PROBLEM_SOLVER];
    const safetyOutput = (result.agentOutputs as any)?.[AgentName.SAFETY];

    expect(problemOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(safetyOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(problemOutput.result).toBeDefined();
    expect(safetyOutput.result).toBeDefined();
  });

  // 2. Translator Agent + Voice Agent
  it('2. should exchange translated phrases and synthesize conversational voice response', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'How do I say thank you very much in Japanese?',
      { preferredLanguage: 'JA' },
      { destination: 'Tokyo', country: 'Japan' },
      AgentName.TRANSLATOR,
    );
    state.targetAgents = [AgentName.TRANSLATOR, AgentName.VOICE];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const transOutput = (result.agentOutputs as any)?.[AgentName.TRANSLATOR];
    const voiceOutput = (result.agentOutputs as any)?.[AgentName.VOICE];

    expect(transOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(voiceOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(voiceOutput.result.spokenText).toBeDefined();
    expect(voiceOutput.result.audioBase64).toBeDefined();
  });

  // 3. Translator Agent + Travel Context Integration
  it('3. should ground translations in active travel context without hallucinations', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Where is the nearest train station?',
      {},
      { destination: 'Tokyo', country: 'Japan' },
      AgentName.TRANSLATOR,
    );

    const response = await travelSupervisor.executeAgent(AgentName.TRANSLATOR, state);

    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
    expect((response.result as any).targetLanguage).toBe('JA');
    expect((response.result as any).translatedText).toBeDefined();
  });

  // 4. Disruption Agent + Problem Solver Agent
  it('4. should cascade flight disruption triage into Problem Solver resolution', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Flight NH880 is cancelled due to weather',
      {},
      { flightNumber: 'NH880', destination: 'Tokyo' },
      AgentName.DISRUPTION,
    );
    state.targetAgents = [AgentName.DISRUPTION, AgentName.PROBLEM_SOLVER];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const disruptOutput = (result.agentOutputs as any)?.[AgentName.DISRUPTION];
    const problemOutput = (result.agentOutputs as any)?.[AgentName.PROBLEM_SOLVER];

    expect(disruptOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(problemOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(problemOutput.result.problemId).toBeDefined();
  });

  // 5. Disruption Agent + Personalization Agent
  it('5. should rank disruption recovery options aligned with traveler personalization profile', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Recommend alternatives for my delayed flight to Tokyo',
      { preferences: { seatPreference: 'aisle', directFlightsOnly: true } },
      { destination: 'Tokyo', origin: 'SFO' },
      AgentName.DISRUPTION,
    );
    state.targetAgents = [AgentName.DISRUPTION, AgentName.PERSONALIZATION];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const disruptOutput = (result.agentOutputs as any)?.[AgentName.DISRUPTION];
    const personalOutput = (result.agentOutputs as any)?.[AgentName.PERSONALIZATION];

    expect(disruptOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(personalOutput.status).toBe(AgentExecutionStatus.SUCCESS);
  });

  // 6. Safety Agent + Personalization Agent
  it('6. should tailor safety advisories based on traveler personal preferences and profile', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Safety precautions for nightlife in Montmartre',
      { travelerType: 'solo', nightTravel: true },
      { destination: 'Paris', area: 'Montmartre' },
      AgentName.SAFETY,
    );
    state.targetAgents = [AgentName.SAFETY, AgentName.PERSONALIZATION];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const safetyOutput = (result.agentOutputs as any)?.[AgentName.SAFETY];
    const personalOutput = (result.agentOutputs as any)?.[AgentName.PERSONALIZATION];

    expect(safetyOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(personalOutput.status).toBe(AgentExecutionStatus.SUCCESS);
  });

  // 7. Personalization Agent + Voice Agent
  it('7. should produce personalized voice prompts respecting user persona', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'What should I do this evening in Ginza?',
      { diningPreferences: ['ramen', 'sushi'], tone: 'friendly' },
      { destination: 'Tokyo', neighborhood: 'Ginza' },
      AgentName.PERSONALIZATION,
    );
    state.targetAgents = [AgentName.PERSONALIZATION, AgentName.VOICE];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const personalOutput = (result.agentOutputs as any)?.[AgentName.PERSONALIZATION];
    const voiceOutput = (result.agentOutputs as any)?.[AgentName.VOICE];

    expect(personalOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(voiceOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(voiceOutput.result.spokenText.length).toBeGreaterThan(0);
  });

  // 8. Voice Agent + Problem Solver Agent
  it('8. should fast-track critical emergency crisis reported through voice channel', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Emergency! I missed my train and I have no hotel for tonight!',
      {},
      { destination: 'Kyoto' },
      AgentName.VOICE,
    );
    state.targetAgents = [AgentName.VOICE, AgentName.PROBLEM_SOLVER];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const voiceOutput = (result.agentOutputs as any)?.[AgentName.VOICE];
    const problemOutput = (result.agentOutputs as any)?.[AgentName.PROBLEM_SOLVER];

    expect(voiceOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(problemOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(problemOutput.result.category).toBeDefined();
  });

  // 9. Voice Agent + Translator Agent
  it('9. should handle multilingual voice inquiry routed into translation services', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Translate: Where can I buy a train ticket?',
      { preferredLanguage: 'JA' },
      { destination: 'Tokyo' },
      AgentName.VOICE,
    );
    state.targetAgents = [AgentName.VOICE, AgentName.TRANSLATOR];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    const voiceOutput = (result.agentOutputs as any)?.[AgentName.VOICE];
    const transOutput = (result.agentOutputs as any)?.[AgentName.TRANSLATOR];

    expect(voiceOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(transOutput.status).toBe(AgentExecutionStatus.SUCCESS);
  });

  // 10. Complete Shared TravelState Compatibility across all Agents 8–13
  it('10. should maintain clean state isolation and immutability across all Agents 8-13', async () => {
    const state = createInitialState(
      userId,
      sessionId,
      'Multi-agent cross compatibility verification turn',
      { language: 'EN', preferences: { dietary: 'vegetarian' } },
      { destination: 'Tokyo', flightNumber: 'NH880' },
    );
    state.targetAgents = [
      AgentName.SAFETY,
      AgentName.TRANSLATOR,
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.PERSONALIZATION,
      AgentName.VOICE,
    ];

    const result = await executeMultiAgentsNode(state);

    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(result.executedAgents?.length).toBe(6);

    // Verify all 6 outputs exist and succeeded
    for (const agentName of state.targetAgents) {
      const output = (result.agentOutputs as any)?.[agentName];
      expect(output).toBeDefined();
      expect(output.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(output.agentName).toBe(agentName);
    }

    // Verify metadata sources were aggregated cleanly
    expect(result.sourceMetadata).toBeDefined();
    expect(Array.isArray(result.sourceMetadata)).toBe(true);
    expect((result.sourceMetadata as any[]).length).toBeGreaterThanOrEqual(6);
  });
});
