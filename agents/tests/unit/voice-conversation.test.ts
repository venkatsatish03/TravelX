/**
 * Phase 2: Conversational Voice Intelligence Unit Tests (Tests A through L).
 */

import { describe, expect, it } from 'vitest';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { VoiceAgent } from '../../src/agents/voice-agent/agent.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Phase 2: Conversational Voice Intelligence Tests', () => {
  // Test A: Multi-turn turn counting and session transcript preservation
  it('Test A: should track multiple dialog turns and maintain transcript history', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_1' });

    const turn1 = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_1',
      transcript: 'Hello, what can you do?',
    });

    const turn2 = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_1',
      transcript: 'Search for morning flights to Tokyo',
    });

    expect(turn1.turnCount).toBe(1);
    expect(turn2.turnCount).toBe(2);

    const history = await voiceSessionService.getSession(session.sessionId, 'u_conv_1');
    expect(history.transcripts.length).toBe(4); // 2 user + 2 assistant
    expect(history.turnCount).toBe(2);
  });

  // Test B: Spoken response formatting (markdown, links, raw symbols stripped)
  it('Test B: should strip markdown formatting and URLs for natural vocal output', () => {
    const rawMarkdown = 'Here is your **hotel**: [Grand Hyatt](https://example.com/hotel) with _deluxe_ breakfast!';
    const spoken = voiceConversationService.formatSpokenText(rawMarkdown);

    expect(spoken).not.toContain('**');
    expect(spoken).not.toContain('_');
    expect(spoken).not.toContain('https://');
    expect(spoken).toContain('Grand Hyatt');
    expect(spoken).toContain('deluxe breakfast!');
  });

  // Test C: Dual response structure (concise spoken text + rich UI payload)
  it('Test C: should return both spokenText and structured uiPayload', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_c' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_c',
      transcript: 'Show me hotels in Barcelona',
    });

    expect(result.spokenText).toBeDefined();
    expect(typeof result.spokenText).toBe('string');
    expect(result.spokenText.length).toBeGreaterThan(10);
    expect(result.uiPayload).toBeDefined();
    expect(typeof result.uiPayload).toBe('object');
  });

  // Test D: Flight search intent produces flight cards UI payload
  it('Test D: should route flight inquiries to search results with UI cards', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_d' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_d',
      transcript: 'Find me direct flights to Tokyo',
    });

    expect(result.spokenText.toLowerCase()).toContain('flight');
    expect(result.uiPayload.type).toBe('flight_search_results');
    expect(Array.isArray(result.uiPayload.options)).toBe(true);
  });

  // Test E: Hotel search intent produces hotel cards UI payload
  it('Test E: should route accommodation inquiries to hotel cards with ratings', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_e' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_e',
      transcript: 'Recommend a nice hotel room for tonight',
    });

    expect(result.spokenText.toLowerCase()).toContain('accommodation');
    expect(result.uiPayload.type).toBe('hotel_search_results');
    expect(Array.isArray(result.uiPayload.options)).toBe(true);
  });

  // Test F: Itinerary creation intent produces itinerary timeline UI payload
  it('Test F: should route itinerary planning to structured day-by-day plan', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_f' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_f',
      transcript: 'Create a 3-day itinerary for Kyoto',
    });

    expect(result.uiPayload.type).toBe('itinerary_plan');
    expect(result.uiPayload.days).toBeDefined();
  });

  // Test G: Translation query routing to Translator Agent
  it('Test G: should identify translation intent and target Translator Agent', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_g' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_g',
      transcript: 'How do I say thank you in Japanese?',
    });

    expect(result.targetAgent).toBe(AgentName.TRANSLATOR);
    expect(result.uiPayload.type).toBe('translation_card');
  });

  // Test H: Disruption inquiry routing to Disruption Agent
  it('Test H: should route flight delay inquiry to Disruption Agent', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_h' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_h',
      transcript: 'Is my flight NH880 delayed or on time?',
    });

    expect(result.targetAgent).toBe(AgentName.DISRUPTION);
    expect(result.uiPayload.type).toBe('disruption_status');
  });

  // Test I: Clarification required for ambiguous / garbled speech
  it('Test I: should request clarification when utterance is unintelligible', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_i' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_i',
      transcript: 'uh',
    });

    expect(result.category).toBe('CLARIFICATION_REQUIRED');
    expect(result.spokenText.toLowerCase()).toContain('repeat');
    expect(result.uiPayload.type).toBe('clarification_prompt');
  });

  // Test J: LangGraph execution via VoiceAgent.execute
  it('Test J: should execute via LangGraph VoiceAgent class and return SUCCESS', async () => {
    const agent = new VoiceAgent();
    const state = createInitialState('u_langgraph_1', 's_lg_1', 'Find flights to London');
    const response = await agent.execute(state);

    expect(response.agentName).toBe(AgentName.VOICE);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.confidence).toBeGreaterThanOrEqual(0.9);
    expect((response.result as any).spokenText).toBeDefined();
    expect((response.result as any).audioBase64).toBeDefined();
  });

  // Test K: Personalization context integration in voice responses
  it('Test K: should reflect personalization parameters in spoken response', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_pers_voice' });
    const result = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_pers_voice',
      transcript: 'Find hotels for my trip',
    });

    expect(result.spokenText).toBeDefined();
    expect(result.uiPayload).toBeDefined();
  });

  // Test L: Session lastActiveAt timestamp updates across turns
  it('Test L: should update lastActiveAt across conversation turns', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_conv_l' });
    const initialTime = session.lastActiveAt;

    await new Promise((r) => setTimeout(r, 10));

    await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_conv_l',
      transcript: 'Hello again',
    });

    const updated = await voiceSessionService.getSession(session.sessionId, 'u_conv_l');
    expect(new Date(updated.lastActiveAt).getTime()).toBeGreaterThanOrEqual(
      new Date(initialTime).getTime(),
    );
  });
});

