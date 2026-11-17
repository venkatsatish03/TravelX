/**
 * Phase 3: Multilingual Voice Intelligence Unit Tests (Tests A through L).
 */

import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_VOICE_LANGUAGES,
  voiceMultilingualService,
} from '../../src/agents/voice-agent/services/voice-multilingual.service.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';

describe('Phase 3: Multilingual Voice Intelligence Tests', () => {
  // Test A: Detect Hindi from Devanagari script
  it('Test A: should detect Hindi from Devanagari script', () => {
    const res = voiceMultilingualService.detectLanguage('नमस्ते, मुझे होटल चाहिए');
    expect(res.languageCode).toBe('hi-IN');
    expect(res.source).toBe('script_analysis');
  });

  // Test B: Detect Telugu from Telugu script
  it('Test B: should detect Telugu from Telugu script', () => {
    const res = voiceMultilingualService.detectLanguage('నమస్కారం, నాకు హోటల్ కావాలి');
    expect(res.languageCode).toBe('te-IN');
    expect(res.source).toBe('script_analysis');
  });

  // Test C: Detect Tamil from Tamil script
  it('Test C: should detect Tamil from Tamil script', () => {
    const res = voiceMultilingualService.detectLanguage('வணக்கம், எனக்கு ஒரு ஹோட்டல் வேண்டும்');
    expect(res.languageCode).toBe('ta-IN');
    expect(res.source).toBe('script_analysis');
  });

  // Test D: Detect Japanese from Japanese script
  it('Test D: should detect Japanese from Kanji and Kana script', () => {
    const res = voiceMultilingualService.detectLanguage('こんにちは、新宿近くのホテルを教えてください');
    expect(res.languageCode).toBe('ja-JP');
    expect(res.source).toBe('script_analysis');
  });

  // Test E: Detect Spanish from keywords
  it('Test E: should detect Spanish from keywords and vocabulary', () => {
    const res = voiceMultilingualService.detectLanguage('Hola, por favor necesito un hotel');
    expect(res.languageCode).toBe('es-ES');
    expect(res.source).toBe('keyword_match');
  });

  // Test F: Detect French from keywords
  it('Test F: should detect French from keywords and vocabulary', () => {
    const res = voiceMultilingualService.detectLanguage('Bonjour, où est la gare s\'il vous plaît?');
    expect(res.languageCode).toBe('fr-FR');
    expect(res.source).toBe('keyword_match');
  });

  // Test G: Explicit dynamic language switch command in English
  it('Test G: should detect explicit switch command "Switch to Spanish"', () => {
    const res = voiceMultilingualService.detectLanguage('Please switch to Spanish now');
    expect(res.isSwitchRequested).toBe(true);
    expect(res.requestedLanguage).toBe('es-ES');
  });

  // Test H: Native dynamic language switch command in French
  it('Test H: should detect native switch command "Parle en français"', () => {
    const res = voiceMultilingualService.detectLanguage('Parle en français');
    expect(res.isSwitchRequested).toBe(true);
    expect(res.requestedLanguage).toBe('fr-FR');
  });

  // Test I: Native dynamic language switch in Hindi
  it('Test I: should detect native switch command "हिंदी में बोलो"', () => {
    const res = voiceMultilingualService.detectLanguage('हिंदी में बोलो');
    expect(res.isSwitchRequested).toBe(true);
    expect(res.requestedLanguage).toBe('hi-IN');
  });

  // Test J: Dynamic language switch updates session language and issues localized confirmation
  it('Test J: should execute dynamic language switch in session turn and emit localized greeting', async () => {
    const session = await voiceSessionService.createSession({
      userId: 'u_multi_j',
      language: 'en-US',
    });

    const turnResult = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_multi_j',
      transcript: 'Switch to Spanish',
    });

    expect(turnResult.language).toBe('es-ES');
    expect(turnResult.uiPayload.action).toBe('LANGUAGE_SWITCHED');
    expect(turnResult.spokenText.toLowerCase()).toContain('español');

    const updatedSession = await voiceSessionService.getSession(session.sessionId, 'u_multi_j');
    expect(updatedSession.language).toBe('es-ES');
  });

  // Test K: Voice preference default voice changes per language
  it('Test K: should assign appropriate default voice per language locale', () => {
    expect(voiceMultilingualService.getDefaultVoiceForLanguage('ja-JP')).toBe('Aoede');
    expect(voiceMultilingualService.getDefaultVoiceForLanguage('hi-IN')).toBe('Zephyr');
    expect(voiceMultilingualService.getDefaultVoiceForLanguage('de-DE')).toBe('Fenrir');
    expect(voiceMultilingualService.getDefaultVoiceForLanguage('en-US')).toBe('Puck');
  });

  // Test L: Normalize language code across regional variants
  it('Test L: should normalize short or regional codes to full BCP-47 locales', () => {
    expect(voiceMultilingualService.normalizeLanguageCode('es')).toBe('es-ES');
    expect(voiceMultilingualService.normalizeLanguageCode('fr')).toBe('fr-FR');
    expect(voiceMultilingualService.normalizeLanguageCode('hi')).toBe('hi-IN');
    expect(voiceMultilingualService.normalizeLanguageCode('te')).toBe('te-IN');
    expect(voiceMultilingualService.normalizeLanguageCode('ta')).toBe('ta-IN');
    expect(voiceMultilingualService.normalizeLanguageCode('ja')).toBe('ja-JP');
    expect(voiceMultilingualService.normalizeLanguageCode('unknown')).toBe('en-US');
    expect(Object.keys(SUPPORTED_VOICE_LANGUAGES).length).toBeGreaterThanOrEqual(8);
  });
});

