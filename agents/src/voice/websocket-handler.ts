/**
 * Real-Time WebSocket Streaming Pipeline for Voice Agent.
 * Handles audio streaming, VAD chunking, barge-in interruptions, and low-latency audio delivery.
 */

import type { WebSocket } from 'ws';
import { speechToTextService } from '../agents/voice-agent/services/speech-to-text.service.js';
import { textToSpeechService } from '../agents/voice-agent/services/text-to-speech.service.js';
import { voiceConversationService } from '../agents/voice-agent/services/voice-conversation.service.js';
import { voiceSessionService } from '../agents/voice-agent/services/voice-session.service.js';
import { VoiceSessionStatus } from '../agents/voice-agent/types.js';
import { logger } from '../core/logger.js';
import { VoiceFrameType, VoiceWebSocketMessage } from './schemas.js';
import { voiceSessionManager } from './session-manager.js';

interface StreamSessionState {
  sessionId: string;
  userId: string;
  socket: WebSocket;
  audioChunks: Buffer[];
  isSpeaking: boolean;
  isInterrupted: boolean;
  lastAudioAt: number;
  totalAudioBytes: number;
}

export class VoiceWebSocketHandler {
  private activeStreams: Map<string, StreamSessionState> = new Map();

  /**
   * Calculates Root Mean Square (RMS) energy to detect speech presence (VAD).
   */
  public calculateRms(buffer: Buffer): number {
    if (buffer.length < 2) return 0;
    let sumSquares = 0;
    const sampleCount = Math.floor(buffer.length / 2);

    for (let i = 0; i < sampleCount; i++) {
      const sample = buffer.readInt16LE(i * 2);
      sumSquares += sample * sample;
    }

    return Math.sqrt(sumSquares / sampleCount);
  }

  public handleConnection(socket: WebSocket, sessionId: string, userId: string): void {
    logger.info({ sessionId, userId }, 'Voice WebSocket stream connected');

    const streamState: StreamSessionState = {
      sessionId,
      userId,
      socket,
      audioChunks: [],
      isSpeaking: false,
      isInterrupted: false,
      lastAudioAt: Date.now(),
      totalAudioBytes: 0,
    };

    this.activeStreams.set(sessionId, streamState);

    // Synchronously register in voiceSessionManager and async in voiceSessionService
    voiceSessionManager.createSession({
      sessionId,
      userId,
      language: 'en-US',
      voiceName: 'Puck',
    });
    voiceSessionService.getSession(sessionId, userId).catch(() => {
      voiceSessionService.createSession({ sessionId, userId, language: 'en-US', metadata: {} }).catch(() => {});
    });

    // Send session ready message
    this.sendMessage(socket, {
      type: VoiceFrameType.TRANSCRIPT_PARTIAL,
      sessionId,
      payload: {
        event: 'ready',
        message: 'Voice streaming channel established',
        sessionId,
      },
      timestamp: new Date().toISOString(),
    });

    socket.on('message', async (data: Buffer | string) => {
      try {
        await this.handleIncomingMessage(streamState, data);
      } catch (err) {
        logger.error({ sessionId, err }, 'Error processing incoming voice stream message');
        this.sendMessage(socket, {
          type: VoiceFrameType.ERROR,
          sessionId,
          payload: { error: (err as Error).message },
          timestamp: new Date().toISOString(),
        });
      }
    });

    socket.on('close', () => {
      logger.info({ sessionId }, 'Voice WebSocket closed');
      this.activeStreams.delete(sessionId);
      voiceSessionService.closeSession(sessionId, userId).catch(() => {});
    });

    socket.on('error', (err: Error) => {
      logger.error({ sessionId, err }, 'Voice WebSocket error');
      this.activeStreams.delete(sessionId);
    });
  }

  private async handleIncomingMessage(
    state: StreamSessionState,
    data: Buffer | string,
  ): Promise<void> {
    const { sessionId, userId, socket } = state;

    // Ensure session is initialized in storage
    try {
      await voiceSessionService.getSession(sessionId, userId);
    } catch {
      await voiceSessionService.createSession({
        sessionId,
        userId,
        language: 'en-US',
        metadata: {},
      });
    }

    // Check if data is a JSON protocol message (string or buffer starting with '{')
    let isJsonMessage = false;
    let message: any = null;

    if (typeof data === 'string') {
      try {
        message = JSON.parse(data);
        isJsonMessage = true;
      } catch {
        message = { type: 'text', content: data };
        isJsonMessage = true;
      }
    } else if (Buffer.isBuffer(data)) {
      try {
        const str = data.toString('utf8').trim();
        if (str.startsWith('{')) {
          message = JSON.parse(str);
          isJsonMessage = true;
        }
      } catch {
        // Not valid JSON, process as binary audio payload
      }
    }

    // A. Handle Binary Audio Chunks (Raw 16-bit PCM streaming)
    if (!isJsonMessage && Buffer.isBuffer(data)) {
      state.lastAudioAt = Date.now();
      state.totalAudioBytes += data.length;

      // Check for barge-in: If user speaks while agent is speaking
      if (state.isSpeaking) {
        const energy = this.calculateRms(data);
        if (energy > 500) {
          logger.info({ sessionId, energy }, 'Barge-in speech detected; interrupting agent response');
          state.isInterrupted = true;
          state.isSpeaking = false;
          this.sendMessage(socket, {
            type: VoiceFrameType.CONTROL_INTERRUPT,
            sessionId,
            payload: { message: 'Agent speech interrupted by user speech' },
            timestamp: new Date().toISOString(),
          });
        }
      }

      state.audioChunks.push(data);
      return;
    }

    if (!message) {
      return;
    }

    // 1. Control: Interrupt / Barge-in
    if (message.type === VoiceFrameType.CONTROL_INTERRUPT || message.event === 'interrupt') {
      logger.info({ sessionId }, 'Client requested immediate voice playback interruption');
      state.isInterrupted = true;
      state.isSpeaking = false;
      state.audioChunks = [];

      await voiceSessionService.updateStatus(sessionId, VoiceSessionStatus.LISTENING, userId);

      this.sendMessage(socket, {
        type: VoiceFrameType.CONTROL_INTERRUPT,
        sessionId,
        payload: { acknowledged: true, state: 'listening' },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // 2. Audio End of Turn / Finalize Utterance
    if (message.type === 'end_of_turn' || message.event === 'end_of_turn') {
      const startTime = Date.now();
      let transcript = message.transcript;
      let detectedLang = message.language || 'en-US';

      // Transcribe accumulated audio chunks if transcript is not pre-populated
      if (!transcript && state.audioChunks.length > 0) {
        try {
          const fullAudio = Buffer.concat(state.audioChunks);
          const sttResult = await speechToTextService.transcribe(fullAudio, undefined, {
            sessionId,
            userId,
            language: message.language,
          });
          transcript = sttResult.text;
          detectedLang = sttResult.language || detectedLang;
        } catch (err) {
          logger.warn({ sessionId, err }, 'Failed to transcribe accumulated audio chunks in end_of_turn');
        }
      }

      if (!transcript) {
        transcript = 'Hello';
      }

      // Emit final transcript ack
      this.sendMessage(socket, {
        type: VoiceFrameType.TRANSCRIPT_FINAL,
        sessionId,
        payload: { transcript, language: detectedLang },
        timestamp: new Date().toISOString(),
      });

      state.isSpeaking = true;
      state.isInterrupted = false;
      await voiceSessionService.updateStatus(sessionId, VoiceSessionStatus.SPEAKING, userId);

      // Process conversation turn
      const turnResult = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript,
        detectedLanguage: detectedLang,
      });

      if (state.isInterrupted) {
        logger.info({ sessionId }, 'Response discarded due to barge-in interrupt during processing');
        return;
      }

      // Synthesize spoken response
      const synthesis = await textToSpeechService.synthesize(turnResult.spokenText, {
        language: turnResult.language,
        sessionId,
        userId,
      });

      const latencyMs = Date.now() - startTime;

      if (!state.isInterrupted) {
        this.sendMessage(socket, {
          type: VoiceFrameType.AGENT_RESPONSE_AUDIO,
          sessionId,
          payload: {
            spokenText: turnResult.spokenText,
            audioBase64: synthesis.audioBase64,
            mimeType: synthesis.mimeType,
            durationMs: synthesis.durationMs,
            latencyMs,
            uiPayload: turnResult.uiPayload,
            requiresConfirmation: turnResult.requiresConfirmation,
            category: turnResult.category,
          },
          timestamp: new Date().toISOString(),
        });
      }

      state.isSpeaking = false;
      state.audioChunks = [];
      await voiceSessionService.updateStatus(sessionId, VoiceSessionStatus.LISTENING, userId);
      return;
    }

    // 3. Text query over WebSocket
    if (message.transcript || message.query || message.text) {
      const transcript = message.transcript || message.query || message.text;
      const startTime = Date.now();

      state.isSpeaking = true;
      state.isInterrupted = false;

      const turnResult = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript,
        detectedLanguage: message.language,
      });

      if (state.isInterrupted) return;

      const synthesis = await textToSpeechService.synthesize(turnResult.spokenText, {
        language: turnResult.language,
        sessionId,
        userId,
      });

      const latencyMs = Date.now() - startTime;

      if (!state.isInterrupted) {
        this.sendMessage(socket, {
          type: VoiceFrameType.AGENT_RESPONSE_AUDIO,
          sessionId,
          payload: {
            spokenText: turnResult.spokenText,
            audioBase64: synthesis.audioBase64,
            mimeType: synthesis.mimeType,
            durationMs: synthesis.durationMs,
            latencyMs,
            uiPayload: turnResult.uiPayload,
            requiresConfirmation: turnResult.requiresConfirmation,
          },
          timestamp: new Date().toISOString(),
        });
      }

      state.isSpeaking = false;
      await voiceSessionService.updateStatus(sessionId, VoiceSessionStatus.LISTENING, userId);
    }
  }

  private sendMessage(socket: WebSocket, message: VoiceWebSocketMessage): void {
    if (socket.readyState === 1 /* OPEN */) {
      socket.send(JSON.stringify(message));
    }
  }

  public getActiveStreamCount(): number {
    return this.activeStreams.size;
  }
}

export const voiceWebSocketHandler = new VoiceWebSocketHandler();
