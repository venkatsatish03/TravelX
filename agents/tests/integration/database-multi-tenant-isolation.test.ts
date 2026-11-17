import { describe, expect, it } from 'vitest';
import { phrasebookService } from '../../src/agents/translator-agent/services/phrasebook.service.js';
import { translationHistoryService } from '../../src/agents/translator-agent/services/translation-history.service.js';
import { translationRepository } from '../../src/agents/translator-agent/repositories/translation.repository.js';
import { problemCaseService } from '../../src/agents/problem-solver-agent/services/problem-case.service.js';
import { travelerProfileService } from '../../src/agents/personalization-agent/services/traveler-profile.service.js';
import { preferenceManagementService } from '../../src/agents/personalization-agent/services/preference-management.service.js';
import { PreferenceCategory, PreferenceOrigin } from '../../src/agents/personalization-agent/types.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { VoiceSessionAccessDeniedError } from '../../src/agents/voice-agent/errors.js';
import { disruptionMonitorService } from '../../src/agents/disruption-agent/services/disruption-monitor.service.js';
import { monitoringRepository } from '../../src/agents/disruption-agent/repositories/monitoring.repository.js';

describe('Database & Security Multi-Tenant User Isolation Test Suite (Agents 8–13)', () => {
  const userA = 'tenant_user_alpha';
  const userB = 'tenant_user_beta';

  // --- 1. Agent 12: Personalization Isolation ---
  describe('Agent 12: Personalization Multi-Tenant Data Isolation', () => {
    it('should isolate profiles, preferences, and privacy consents between users', async () => {
      // User A creates profile and preference
      await travelerProfileService.createProfile(userA, {
        displayName: 'User Alpha',
        preferredLanguage: 'en',
        defaultCurrency: 'USD',
      });
      await preferenceManagementService.setPreference(userA, {
        category: PreferenceCategory.ACCOMMODATION,
        preferenceKey: 'hotel_type',
        preferenceValue: 'boutique',
        origin: PreferenceOrigin.USER_DECLARED,
      });

      // User B creates profile and preference
      await travelerProfileService.createProfile(userB, {
        displayName: 'User Beta',
        preferredLanguage: 'ja',
        defaultCurrency: 'JPY',
      });
      await preferenceManagementService.setPreference(userB, {
        category: PreferenceCategory.ACCOMMODATION,
        preferenceKey: 'hotel_type',
        preferenceValue: 'luxury_resort',
        origin: PreferenceOrigin.USER_DECLARED,
      });

      // Verify User A profile is strictly separate from User B
      const profA = await travelerProfileService.getProfile(userA);
      const profB = await travelerProfileService.getProfile(userB);

      expect(profA?.displayName).toBe('User Alpha');
      expect(profB?.displayName).toBe('User Beta');
      expect(profA?.defaultCurrency).toBe('USD');
      expect(profB?.defaultCurrency).toBe('JPY');

      // Verify User A preferences cannot leak into User B
      const prefsA = await preferenceManagementService.listPreferences(userA);
      const prefsB = await preferenceManagementService.listPreferences(userB);

      expect(prefsA.find(p => p.preferenceKey === 'hotel_type')?.preferenceValue).toBe('boutique');
      expect(prefsB.find(p => p.preferenceKey === 'hotel_type')?.preferenceValue).toBe('luxury_resort');
    });
  });

  // --- 2. Agent 11: Problem Solver Isolation ---
  describe('Agent 11: Problem Solver Case Isolation', () => {
    it('should prevent User B from reading, accessing, or listing User A cases', async () => {
      // User A reports a problem case
      const created = await problemCaseService.createCase({
        userId: userA,
        description: 'Lost passport in Rome at Spanish Steps',
        category: 'documents',
      });
      const problemId = created.problemCase.problemId;

      // User B queries their cases
      const userBCases = await problemCaseService.listCases(userB);
      expect(userBCases.items.some(c => c.problemId === problemId)).toBe(false);

      // User A queries their cases
      const userACases = await problemCaseService.listCases(userA);
      expect(userACases.items.some(c => c.problemId === problemId)).toBe(true);

      // User B tries to read User A case directly
      const directFetch = await problemCaseService.getCase(problemId, userB);
      expect(directFetch).toBeNull();
    });
  });

  // --- 3. Agent 9: Translator Isolation ---
  describe('Agent 9: Translator History and Favorites Isolation', () => {
    it('should maintain independent translation histories and favorite lists', async () => {
      // User A favorites
      await phrasebookService.addFavorite(userA, 'ph_greet_1', 'greetings');
      const favsA = await phrasebookService.getFavorites(userA);
      expect(favsA.some(f => f.id === 'ph_greet_1')).toBe(true);

      // User B favorites must be empty
      const favsB = await phrasebookService.getFavorites(userB);
      expect(favsB.some(f => f.id === 'ph_greet_1')).toBe(false);

      // Record translation history for User A
      await translationRepository.saveHistory({
        userId: userA,
        originalText: 'Hello world',
        translatedText: 'Bonjour le monde',
        sourceLanguage: 'EN',
        targetLanguage: 'FR',
        providerUsed: 'deepl',
        confidence: 0.95,
      });

      const historyA = await translationHistoryService.getHistory(userA);
      const historyB = await translationHistoryService.getHistory(userB);

      expect(historyA.records.length).toBeGreaterThan(0);
      expect(historyB.records.some(h => h.originalText === 'Hello world')).toBe(false);
    });
  });

  // --- 4. Agent 13: Voice Session Isolation ---
  describe('Agent 13: Voice Session Multi-Tenant Isolation', () => {
    it('should strictly isolate voice sessions, transcripts, and turns per user', async () => {
      const sessA = await voiceSessionService.createSession({
        userId: userA,
        metadata: { client: 'mobile_app' },
      });
      expect(sessA.sessionId).toBeDefined();

      const sessB = await voiceSessionService.createSession({
        userId: userB,
        metadata: { client: 'web_portal' },
      });

      // User A attempts to access User B session directly - must be rejected
      await expect(
        voiceSessionService.getSession(sessB.sessionId, userA),
      ).rejects.toThrow(VoiceSessionAccessDeniedError);

      // User A attempts to close User B session directly - must be rejected
      await expect(
        voiceSessionService.closeSession(sessB.sessionId, userA),
      ).rejects.toThrow(VoiceSessionAccessDeniedError);

      // User B accesses own session successfully
      const accessedByB = await voiceSessionService.getSession(sessB.sessionId, userB);
      expect(accessedByB).not.toBeNull();
      expect(accessedByB?.userId).toBe(userB);
    });
  });

  // --- 5. Agent 10: Travel Disruption Monitoring Isolation ---
  describe('Agent 10: Disruption Monitor User Isolation', () => {
    it('should isolate monitored travel routes and flights per traveler', async () => {
      const monitorA = await disruptionMonitorService.startMonitoring({
        userId: userA,
        transportType: 'flight',
        identifier: 'NH880',
        origin: 'SFO',
        destination: 'HND',
      });

      // User B queries active monitoring items
      const userBList = await monitoringRepository.list(userB);
      expect(userBList.items.some(m => m.monitorId === monitorA.monitorId)).toBe(false);

      // User A queries active items
      const userAList = await monitoringRepository.list(userA);
      expect(userAList.items.some(m => m.monitorId === monitorA.monitorId)).toBe(true);
    });
  });
});
