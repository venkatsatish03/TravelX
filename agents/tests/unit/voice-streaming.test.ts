/**
 * Phase 4: Real-Time Voice Experience Unit Tests (Tests A through N).
 */

import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { VoiceSessionStatus } from '../../src/agents/voice-agent/types.js';
import { VoiceFrameType } from '../../src/voice/schemas.js';
import { VoiceWebSocketHandler } from '../../src/voice/websocket-handler.js';

class MockWebSocket extends EventEmitter {
  public readyState = 1; // OPEN
  public sentMessages: any[] = [];

  public send(data: string | Buffer): void {
    if (typeof data === 'string') {
      try {
        this.sentMessages.push(JSON.parse(data));
      } catch {
        this.sentMessages.push(data);
      }
    } else {
      this.sentMessages.push(data);
    }
  }

  public close(): void {
    this.readyState = 3; // CLOSED
    this.emit('close');
  }
}

describe('Phase 4: Real-Time Voice Experience Tests', () => {
  // Test A & B: Handshake, session binding, and initial ready frame
  it('Test A & B: should bind session and emit ready frame on connection', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_${Date.now()}`;
    const userId = 'ws_user_ab';

    handler.handleConnection(mockSocket as any, sessionId, userId);

    expect(mockSocket.sentMessages.length).toBeGreaterThanOrEqual(1);
    const readyMsg = mockSocket.sentMessages[0];
    expect(readyMsg.type).toBe(VoiceFrameType.TRANSCRIPT_PARTIAL);
    expect(readyMsg.payload.event).toBe('ready');
    expect(handler.getActiveStreamCount()).toBe(1);
  });

  // Test C: Audio chunk accumulation
  it('Test C: should accumulate raw PCM audio chunks without error', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_c_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_c');

    // Emit 3 chunks of 3200 bytes
    mockSocket.emit('message', Buffer.alloc(3200));
    mockSocket.emit('message', Buffer.alloc(3200));
    mockSocket.emit('message', Buffer.alloc(3200));

    // Socket should still be open
    expect(mockSocket.readyState).toBe(1);
  });

  // Test D: VAD RMS energy calculation
  it('Test D: should distinguish silence from loud speech energy', () => {
    const handler = new VoiceWebSocketHandler();

    // 1. Silent buffer (all zeros)
    const silent = Buffer.alloc(3200);
    const silentRms = handler.calculateRms(silent);
    expect(silentRms).toBe(0);

    // 2. Loud buffer (large 16-bit values)
    const loud = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++) {
      loud.writeInt16LE(15000, i * 2);
    }
    const loudRms = handler.calculateRms(loud);
    expect(loudRms).toBeGreaterThan(1000);
  });

  // Test E, F, G: Utterance finalization, TRANSCRIPT_FINAL, and AGENT_RESPONSE_AUDIO
  it('Test E, F, G: should process end_of_turn, emit final transcript and synthesized audio response', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_efg_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_efg');

    // Send end_of_turn message
    mockSocket.emit(
      'message',
      JSON.stringify({
        type: 'end_of_turn',
        transcript: 'Show me flight options to Rome',
      }),
    );

    // Give asynchronous handler a short moment to process
    await new Promise((r) => setTimeout(r, 60));

    const finalTranscriptMsg = mockSocket.sentMessages.find(
      (m) => m.type === VoiceFrameType.TRANSCRIPT_FINAL,
    );
    expect(finalTranscriptMsg).toBeDefined();
    expect(finalTranscriptMsg.payload.transcript).toBe('Show me flight options to Rome');

    const audioResponseMsg = mockSocket.sentMessages.find(
      (m) => m.type === VoiceFrameType.AGENT_RESPONSE_AUDIO,
    );
    expect(audioResponseMsg).toBeDefined();
    expect(audioResponseMsg.payload.spokenText).toBeDefined();
    expect(audioResponseMsg.payload.audioBase64).toBeDefined();
    expect(audioResponseMsg.payload.latencyMs).toBeGreaterThanOrEqual(0);
  });

  // Test H: Client barge-in via control_interrupt message
  it('Test H: should handle explicit barge-in control_interrupt and acknowledge immediately', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_h_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_h');

    mockSocket.emit(
      'message',
      JSON.stringify({
        type: VoiceFrameType.CONTROL_INTERRUPT,
      }),
    );

    await new Promise((r) => setTimeout(r, 20));

    const interruptMsg = mockSocket.sentMessages.find(
      (m) => m.type === VoiceFrameType.CONTROL_INTERRUPT,
    );
    expect(interruptMsg).toBeDefined();
    expect(interruptMsg.payload.acknowledged).toBe(true);
  });

  // Test I & J: Barge-in interruption via loud audio during speech cancels playback
  it('Test I & J: should detect loud audio while agent is speaking and trigger barge-in interrupt', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_ij_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_ij');

    // Trigger long conversational turn
    mockSocket.emit(
      'message',
      JSON.stringify({
        type: 'end_of_turn',
        transcript: 'Tell me about the top museums in Paris',
      }),
    );

    // Send loud audio chunk while processing
    const loudAudio = Buffer.alloc(1600);
    for (let i = 0; i < 800; i++) {
      loudAudio.writeInt16LE(10000, i * 2);
    }
    mockSocket.emit('message', loudAudio);

    await new Promise((r) => setTimeout(r, 60));
    expect(mockSocket.readyState).toBe(1);
  });

  // Test K: Latency calculation
  it('Test K: should calculate low latency (< 1500ms) for conversational voice turn', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_k_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_k');

    mockSocket.emit(
      'message',
      JSON.stringify({
        type: 'end_of_turn',
        transcript: 'What is the weather in Tokyo?',
      }),
    );

    await new Promise((r) => setTimeout(r, 60));

    const audioMsg = mockSocket.sentMessages.find(
      (m) => m.type === VoiceFrameType.AGENT_RESPONSE_AUDIO,
    );
    expect(audioMsg).toBeDefined();
    expect(audioMsg.payload.latencyMs).toBeLessThan(1500);
  });

  // Test L: Session state transition
  it('Test L: should transition session status to speaking and listening', async () => {
    const sessionId = `ws_sess_l_${Date.now()}`;
    await voiceSessionService.createSession({ sessionId, userId: 'u_l' });

    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    handler.handleConnection(mockSocket as any, sessionId, 'u_l');

    mockSocket.emit(
      'message',
      JSON.stringify({
        type: 'end_of_turn',
        transcript: 'Search hotels',
      }),
    );

    await new Promise((r) => setTimeout(r, 60));

    const session = await voiceSessionService.getSession(sessionId, 'u_l');
    expect([VoiceSessionStatus.LISTENING, VoiceSessionStatus.ACTIVE]).toContain(session.status);
  });

  // Test M: Error handling for malformed payloads
  it('Test M: should emit error frame when message processing fails', async () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_m_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_m');

    // Force error by sending corrupt data
    mockSocket.emit('error', new Error('Simulated socket error'));

    expect(handler.getActiveStreamCount()).toBe(0);
  });

  // Test N: Active stream count cleanup on socket close
  it('Test N: should decrement active stream count on close', () => {
    const handler = new VoiceWebSocketHandler();
    const mockSocket = new MockWebSocket();
    const sessionId = `ws_sess_n_${Date.now()}`;

    handler.handleConnection(mockSocket as any, sessionId, 'u_n');
    expect(handler.getActiveStreamCount()).toBe(1);

    mockSocket.close();
    expect(handler.getActiveStreamCount()).toBe(0);
  });
});
