/**
 * Phase 5: Voice-Controlled Travel Actions Unit Tests (Tests A through P).
 */

import { describe, expect, it } from 'vitest';
import { AgentName } from '../../src/config/constants.js';
import {
  TravelAgentTargets,
  voiceActionClassifierService,
} from '../../src/agents/voice-agent/services/voice-action-classifier.service.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';

describe('Phase 5: Voice-Controlled Travel Actions Tests', () => {
  // Test A: Classify SEARCH action
  it('Test A: should classify flight/hotel search queries as SEARCH', () => {
    const res = voiceActionClassifierService.classifyAction('Find me hotels near Tokyo Station');
    expect(res.category).toBe('SEARCH');
    expect(res.targetAgent).toBe(TravelAgentTargets.BOOKING);
    expect(res.requiresConfirmation).toBe(false);
  });

  // Test B: Classify CREATE action
  it('Test B: should classify itinerary creation requests as CREATE', () => {
    const res = voiceActionClassifierService.classifyAction('Create a 4-day travel plan for Kyoto');
    expect(res.category).toBe('CREATE');
    expect(res.targetAgent).toBe(TravelAgentTargets.ITINERARY);
    expect(res.requiresConfirmation).toBe(false);
  });

  // Test C: Classify UPDATE action
  it('Test C: should classify schedule modifications as UPDATE', () => {
    const res = voiceActionClassifierService.classifyAction('Change my travel dates to next Monday');
    expect(res.category).toBe('UPDATE');
    expect(res.targetAgent).toBe(TravelAgentTargets.ITINERARY);
    expect(res.requiresConfirmation).toBe(false);
  });

  // Test D: Classify INFORMATIONAL action
  it('Test D: should classify general inquiries as INFORMATIONAL', () => {
    const res = voiceActionClassifierService.classifyAction('What are the baggage rules?');
    expect(res.category).toBe('INFORMATIONAL');
    expect(res.requiresConfirmation).toBe(false);
  });

  // Test E: Classify CLARIFICATION_REQUIRED action
  it('Test E: should classify ambiguous fragments as CLARIFICATION_REQUIRED', () => {
    const res = voiceActionClassifierService.classifyAction('um');
    expect(res.category).toBe('CLARIFICATION_REQUIRED');
    expect(res.targetAgent).toBe(AgentName.VOICE);
    expect(res.requiresConfirmation).toBe(false);
  });

  // Test F: Classify EMERGENCY action
  it('Test F: should classify medical/SOS/emergency requests as EMERGENCY', () => {
    const res = voiceActionClassifierService.classifyAction('Help me, I lost my passport and I am stranded at night');
    expect(res.category).toBe('EMERGENCY');
    expect(res.targetAgent).toBe(AgentName.SAFETY);
  });

  // Test G: Emergency action does NOT require confirmation
  it('Test G: should bypass verbal confirmation for EMERGENCY actions for immediate safety dispatch', () => {
    const res = voiceActionClassifierService.classifyAction('Emergency medical assistance needed immediately');
    expect(res.requiresConfirmation).toBe(false);
    expect(res.isConsequential).toBe(true);
  });

  // Test H: Emergency turn response routes to Safety with crisis contacts
  it('Test H: should return immediate crisis desk contacts and reassurance on emergency', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_emerg' });
    const turnResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_emerg',
      transcript: 'SOS! I need an emergency hospital right now',
    });

    expect(turnResult.category).toBe('EMERGENCY');
    expect(turnResult.targetAgent).toBe(AgentName.SAFETY);
    expect(turnResult.uiPayload.alertLevel).toBe('CRITICAL');
    expect(Array.isArray(turnResult.uiPayload.emergencyContacts)).toBe(true);
    expect(turnResult.spokenText.toLowerCase()).toContain('emergency');
  });

  // Test I: Classify BOOK action as consequential requiring verbal confirmation
  it('Test I: should classify booking requests as BOOK requiring confirmation', () => {
    const res = voiceActionClassifierService.classifyAction('Book this flight now');
    expect(res.category).toBe('BOOK');
    expect(res.requiresConfirmation).toBe(true);
    expect(res.confirmationPrompt).toBeDefined();
  });

  // Test J: Classify CANCEL action as consequential requiring verbal confirmation
  it('Test J: should classify cancellation requests as CANCEL requiring confirmation', () => {
    const res = voiceActionClassifierService.classifyAction('Cancel my hotel reservation');
    expect(res.category).toBe('CANCEL');
    expect(res.requiresConfirmation).toBe(true);
    expect(res.confirmationPrompt).toBeDefined();
  });

  // Test K: Classify DELETE action as consequential requiring verbal confirmation
  it('Test K: should classify item removal as DELETE requiring confirmation', () => {
    const res = voiceActionClassifierService.classifyAction('Delete day 2 from itinerary');
    expect(res.category).toBe('DELETE');
    expect(res.requiresConfirmation).toBe(true);
  });

  // Test L: Pending action sets state and issues verbal confirmation prompt
  it('Test L: should store pending action in session when consequential action is requested', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_act_l' });
    const turnResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_l',
      transcript: 'Book this flight now',
    });

    expect(turnResult.requiresConfirmation).toBe(true);
    expect(turnResult.pendingAction).toBeDefined();
    expect(turnResult.pendingAction?.actionType).toBe('BOOK');

    const updated = await voiceSessionService.getSession(session.sessionId, 'u_act_l');
    expect(updated.pendingAction).not.toBeNull();
  });

  // Test M: Verbal confirmation ("yes", "confirm", "proceed") executes pending action
  it('Test M: should execute pending action when user replies "yes, please proceed"', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_act_m' });

    // 1. Initial turn creates pending action
    await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_m',
      transcript: 'Book this flight now',
    });

    // 2. User confirms
    const confirmResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_m',
      transcript: 'Yes, please proceed',
    });

    expect(confirmResult.actionConfirmed).toBe(true);
    expect(confirmResult.spokenText.toLowerCase()).toContain('confirmed');
    expect(confirmResult.uiPayload.status).toBe('COMPLETED');

    const updated = await voiceSessionService.getSession(session.sessionId, 'u_act_m');
    expect(updated.pendingAction).toBeNull();
  });

  // Test N: Verbal rejection ("no", "cancel", "never mind") cancels pending action
  it('Test N: should abort pending action when user replies "No, cancel that"', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_act_n' });

    // 1. Initial turn creates pending action
    await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_n',
      transcript: 'Cancel my hotel reservation',
    });

    // 2. User rejects
    const rejectResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_n',
      transcript: 'No, never mind',
    });

    expect(rejectResult.actionRejected).toBe(true);
    expect(rejectResult.spokenText.toLowerCase()).toContain('canceled');

    const updated = await voiceSessionService.getSession(session.sessionId, 'u_act_n');
    expect(updated.pendingAction).toBeNull();
  });

  // Test O: Multilingual verbal confirmation
  it('Test O: should recognize multilingual verbal affirmations', () => {
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('yes').isConfirmation).toBe(true);
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('sí').isConfirmation).toBe(true);
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('oui').isConfirmation).toBe(true);
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('हाँ').isConfirmation).toBe(true);
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('no').isRejection).toBe(true);
    expect(voiceActionClassifierService.analyzeVerbalConfirmation('non').isRejection).toBe(true);
  });

  // Test P: Non-committal utterance while action is pending prompts confirmation again
  it('Test P: should re-prompt user when utterance is neither confirmation nor rejection while action is pending', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_act_p' });

    await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_p',
      transcript: 'Book this flight now',
    });

    const reprompt = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_act_p',
      transcript: 'What was the price again?',
    });

    expect(reprompt.requiresConfirmation).toBe(true);
    expect(reprompt.intent).toBe('confirmation_required');
  });
});

