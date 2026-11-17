/**
 * Phase 6: Personalization, Security, and Production Hardening Unit Tests.
 */

import { describe, expect, it } from 'vitest';
import { preferenceRepository } from '../../src/agents/personalization-agent/repositories/preference.repository.js';
import { travelerProfileRepository } from '../../src/agents/personalization-agent/repositories/traveler-profile.repository.js';
import { PreferenceCategory, PreferenceOrigin } from '../../src/agents/personalization-agent/types.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';

describe('Phase 6: Personalization, Security, and Production Hardening Tests', () => {
  // Test A: PII masking for credit card numbers in voice transcripts
  it('Test A: should mask 16-digit credit card numbers in transcripts', () => {
    const raw = 'Please charge my Visa 4532 1122 3344 5566 for the ticket';
    const masked = voiceConversationService.maskPii(raw);
    expect(masked).not.toContain('4532');
    expect(masked).not.toContain('5566');
    expect(masked).toContain('[CARD_MASKED]');
  });

  // Test B: PII masking for national IDs / SSNs
  it('Test B: should mask national identification numbers in transcripts', () => {
    const raw = 'My identification number is 123-45-6789 for the booking';
    const masked = voiceConversationService.maskPii(raw);
    expect(masked).not.toContain('123-45-6789');
    expect(masked).toContain('[ID_MASKED]');
  });

  // Test C: Raw audio is not persisted into session records
  it('Test C: should verify raw audio buffers are discarded and only transcripts persisted', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_priv_c' });

    await voiceSessionService.addTranscriptItem(session.sessionId, {
      role: 'user',
      content: 'Book a room near the river',
      audioFormat: 'wav',
      durationMs: 1400,
    }, 'u_priv_c');

    const fetched = await voiceSessionService.getSession(session.sessionId, 'u_priv_c');
    const item = fetched.transcripts[0];

    expect(item.content).toBe('Book a room near the river');
    expect((item as any).audioBuffer).toBeUndefined();
    expect((item as any).rawBytes).toBeUndefined();
  });

  // Test D: Agent 12 Personalization Context integration (Traveler DNA and preferences)
  it('Test D: should weave Agent 12 dietary constraints and pace into spoken recommendations', async () => {
    const userId = `u_pers_p6_${Date.now()}`;

    // Seed traveler profile and preference in Agent 12 repositories
    await travelerProfileRepository.save({
      userId,
      personalizationEnabled: true,
      dataRetentionDays: 90,
      optedOutSignals: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: `pref_pace_${Date.now()}`,
      userId,
      category: PreferenceCategory.TRIP_PACE,
      preferenceKey: 'trip_pace',
      preferenceValue: 'relaxed',
      confidenceScore: 0.95,
      origin: PreferenceOrigin.USER_DECLARED,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: `pref_diet_${Date.now()}`,
      userId,
      category: PreferenceCategory.DIETARY_ACCESSIBILITY,
      preferenceKey: 'dietary_restrictions',
      preferenceValue: ['vegan'],
      confidenceScore: 0.99,
      origin: PreferenceOrigin.USER_DECLARED,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    const session = await voiceSessionService.createSession({ userId });
    const turnResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId,
      transcript: 'Find me direct flights to Tokyo',
    });

    expect(turnResult.spokenText.toLowerCase()).toContain('relaxed');
    expect(turnResult.spokenText.toLowerCase()).toContain('vegan');
    expect(turnResult.uiPayload.filtersApplied).toBeDefined();
    expect((turnResult.uiPayload.filtersApplied as any).pace).toBe('relaxed');
    expect((turnResult.uiPayload.filtersApplied as any).dietaryRestrictions).toContain('vegan');
  });

  // Test E: Unauthenticated session access isolation
  it('Test E: should strictly isolate sessions between different travelers', async () => {
    const sessionA = await voiceSessionService.createSession({ userId: 'traveler_alice' });
    const sessionB = await voiceSessionService.createSession({ userId: 'traveler_bob' });

    // Alice cannot read Bob's session
    await expect(voiceSessionService.getSession(sessionB.sessionId, 'traveler_alice')).rejects.toThrow();
    // Bob cannot read Alice's session
    await expect(voiceSessionService.getSession(sessionA.sessionId, 'traveler_bob')).rejects.toThrow();
  });

  // Test F: Stale session cleanup
  it('Test F: should mark sessions inactive after expiration threshold', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_stale' });
    // Manually backdate lastActiveAt by 2 hours
    const staleTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    session.lastActiveAt = staleTime;
    await voiceSessionService['repository'].save(session);

    // Cleanup sessions idle > 1 hour (3600000ms)
    const cleaned = await voiceSessionService['repository'].cleanupInactive(3600000);
    expect(cleaned).toBeGreaterThanOrEqual(1);

    const fetched = await voiceSessionService.getSession(session.sessionId, 'u_stale');
    expect(fetched.status).toBe('closed');
  });
});
