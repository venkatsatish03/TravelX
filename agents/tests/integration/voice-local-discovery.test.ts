/**
 * Integration Test Suite: Voice Agent + Local Discovery Pipeline
 *
 * Verifies end-to-end execution of voice queries across country, city, and neighborhood levels,
 * translation routing, and PowerShell TTS command safety.
 */

import { describe, expect, it } from 'vitest';
import { AgentName } from '../../src/config/constants.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { NativeSpeechTtsProvider } from '../../src/agents/voice-agent/providers/native-speech-tts.provider.ts';

describe('Voice Agent & Local Discovery Integration', () => {
  // Scenario A: Country-level query "Top restaurants in Japan"
  it('Scenario A: resolves country-level query "Top restaurants in Japan" without clarification loop', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_voice_japan' });

    const turn = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_voice_japan',
      transcript: 'Top restaurants in Japan'
    });

    expect(turn.sessionId).toBe(session.sessionId);
    expect(turn.targetAgent).toBe(AgentName.LOCAL_DISCOVERY);
    expect(turn.spokenText).toBeDefined();
    expect(turn.spokenText.length).toBeGreaterThan(15);

    // Spoken text must NOT leak internal errors or ask irrelevant Indian city clarifications
    expect(turn.spokenText).not.toMatch(/Agent\s+['"].+?['"]\s+failed/i);
    expect(turn.spokenText).not.toMatch(/Hyderabad|Chennai|Goa|Jaipur|Varanasi/i);
    expect(turn.spokenText).not.toContain('clarification');

    // UI payload should contain returned places or curated recommendations
    expect(turn.uiPayload).toBeDefined();
    const payload = turn.uiPayload as any;
    const places = payload.curatedPlaces || payload.places || [];
    expect(places.length).toBeGreaterThan(0);

    // Should mention real Japanese restaurants (e.g. Sukiyabashi Jiro, Narisawa, Ichiran)
    const placeNames = places.map((p: any) => p.name).join(' ');
    expect(placeNames).toMatch(/Sukiyabashi Jiro|Narisawa|Ichiran|Shigetsu|Gonpachi/i);
  }, 20000);

  // Scenario B: City-level query "Best restaurants in Tokyo"
  it('Scenario B: resolves city-level query "Best restaurants in Tokyo" with Tokyo venues', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_voice_tokyo' });

    const turn = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_voice_tokyo',
      transcript: 'Best restaurants in Tokyo'
    });

    expect(turn.targetAgent).toBe(AgentName.LOCAL_DISCOVERY);
    expect(turn.spokenText).toBeDefined();
    expect(turn.spokenText).not.toMatch(/Agent\s+['"].+?['"]\s+failed/i);

    const payload = turn.uiPayload as any;
    const places = payload.curatedPlaces || payload.places || [];
    expect(places.length).toBeGreaterThan(0);
    const tokyoPlaces = places.filter((p: any) =>
      p.destinationId === 'dst_tokyo_jp' ||
      p.city === 'Tokyo' ||
      /Tokyo|Ginza|Minato|Shibuya/i.test(p.address || '')
    );
    expect(tokyoPlaces.length).toBeGreaterThan(0);
  }, 20000);

  // Scenario C: Neighborhood-level query "Find restaurants near Shibuya"
  it('Scenario C: resolves neighborhood-level query "Find restaurants near Shibuya"', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_voice_shibuya' });

    const turn = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_voice_shibuya',
      transcript: 'Find restaurants near Shibuya'
    });

    expect(turn.targetAgent).toBe(AgentName.LOCAL_DISCOVERY);
    expect(turn.spokenText).toBeDefined();
    const payload = turn.uiPayload as any;
    const places = payload.curatedPlaces || payload.places || [];
    expect(places.length).toBeGreaterThan(0);
    const shibuyaMatch = places.some((p: any) =>
      p.destinationId === 'dst_shibuya_jp' ||
      p.locality === 'Shibuya' ||
      /Shibuya/i.test(p.name) ||
      /Shibuya/i.test(p.address || '')
    );
    expect(shibuyaMatch).toBe(true);
  }, 20000);

  // Scenario D: Multilingual query "Translate hello into Japanese"
  it('Scenario D: routes "Translate hello into Japanese" to translator agent', async () => {
    const session = await voiceSessionService.createSession({ userId: 'u_voice_trans' });

    const turn = await voiceConversationService.processTurn({
      sessionId: session.sessionId,
      userId: 'u_voice_trans',
      transcript: 'Translate hello into Japanese'
    });

    expect(turn.targetAgent).toBe(AgentName.TRANSLATOR);
    expect(turn.spokenText).toBeDefined();
    expect(turn.spokenText.length).toBeGreaterThan(3);
    // Spoken text or translation should contain Japanese translation
    expect(turn.spokenText).toMatch(/translation|日本語|konnichiwa|こんにちは|Konnichiwa/i);
  }, 20000);

  // Scenario E: Native Speech TTS handles quotes, apostrophes & Japanese characters safely
  it('Scenario E: synthesizes audio containing single quotes, apostrophes, and Unicode characters without PowerShell crash', async () => {
    const tts = new NativeSpeechTtsProvider();

    // Text containing problematic characters from the log: single quotes, apostrophes, Japanese kanji
    const testText = "Here's the result: Agent 'local_discovery_agent' found Sukiyabashi Jiro and 東京 芝 とうふ屋うかい!";
    const result = await tts.synthesize(testText, {
      language: 'en-US'
    });

    expect(result.audioBuffer).toBeDefined();
    expect(result.audioBuffer.length).toBeGreaterThan(1000); // Valid PCM/WAV buffer
    expect(result.format).toBe('wav');

    // Verify RIFF and WAVE header magic bytes
    const riff = result.audioBuffer.subarray(0, 4).toString('ascii');
    const wave = result.audioBuffer.subarray(8, 12).toString('ascii');
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
  }, 15000);
});
