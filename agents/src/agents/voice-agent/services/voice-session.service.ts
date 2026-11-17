/**
 * Voice Session Service.
 * Manages voice session lifecycle, authorization checks, transcript retention, and health metrics.
 */

import { randomUUID } from 'node:crypto';
import { getLogger } from '../../../core/logger.js';
import {
  VoiceSessionNotFoundError,
  VoiceSessionUnauthorizedError,
} from '../errors.js';
import { deterministicTtsProvider } from '../providers/deterministic-tts.provider.js';
import { groqSttProvider } from '../providers/groq-stt.provider.js';
import { voiceSessionRepository, VoiceSessionRepository } from '../repositories/voice-session.repository.js';
import { VoiceSessionInitRequest } from '../schemas.js';
import {
  VoiceHealthStatus,
  VoicePendingAction,
  VoiceSessionRecord,
  VoiceSessionStatus,
  VoiceTranscriptItem,
} from '../types.js';

const logger = getLogger('VoiceSessionService');

export class VoiceSessionService {
  constructor(private readonly repository: VoiceSessionRepository = voiceSessionRepository) {}

  public async createSession(request: VoiceSessionInitRequest): Promise<VoiceSessionRecord> {
    const sessionId = request.sessionId || `voice_sess_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();

    const session: VoiceSessionRecord = {
      sessionId,
      userId: request.userId,
      status: VoiceSessionStatus.ACTIVE,
      createdAt: now,
      lastActiveAt: now,
      turnCount: 0,
      language: request.language || 'en-US',
      voicePreferences: {
        voiceName: request.voicePreferences?.voiceName || 'Puck',
        speed: request.voicePreferences?.speed ?? 1.0,
        pitch: request.voicePreferences?.pitch ?? 0.0,
        volume: request.voicePreferences?.volume ?? 1.0,
        sampleRate: request.voicePreferences?.sampleRate ?? 16000,
      },
      metadata: request.metadata || {},
      transcripts: [],
      pendingAction: null,
    };

    await this.repository.save(session);
    logger.info({ sessionId, userId: request.userId }, 'Voice session initialized');
    return session;
  }

  public async getSession(sessionId: string, userId?: string): Promise<VoiceSessionRecord> {
    const session = await this.repository.findById(sessionId);
    if (!session) {
      throw new VoiceSessionNotFoundError(sessionId);
    }

    if (userId && session.userId !== userId) {
      logger.warn({ sessionId, sessionUser: session.userId, requestUser: userId }, 'Unauthorized voice session access attempt');
      throw new VoiceSessionUnauthorizedError(sessionId, userId);
    }

    return session;
  }

  public async updateStatus(
    sessionId: string,
    status: VoiceSessionStatus,
    userId?: string,
  ): Promise<VoiceSessionRecord> {
    const session = await this.getSession(sessionId, userId);
    session.status = status;
    session.lastActiveAt = new Date().toISOString();
    await this.repository.save(session);
    return session;
  }

  public async updateLanguage(
    sessionId: string,
    language: string,
    userId?: string,
  ): Promise<VoiceSessionRecord> {
    const session = await this.getSession(sessionId, userId);
    session.language = language;
    session.lastActiveAt = new Date().toISOString();
    await this.repository.save(session);
    return session;
  }

  public async addTranscriptItem(
    sessionId: string,
    item: Omit<VoiceTranscriptItem, 'id' | 'timestamp'>,
    userId?: string,
  ): Promise<VoiceTranscriptItem> {
    const session = await this.getSession(sessionId, userId);
    const now = new Date().toISOString();
    const transcriptItem: VoiceTranscriptItem = {
      id: `trn_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      timestamp: now,
      ...item,
    };

    session.transcripts.push(transcriptItem);
    if (item.role === 'user') {
      session.turnCount += 1;
    }
    session.lastActiveAt = now;
    await this.repository.save(session);
    return transcriptItem;
  }

  public async setPendingAction(
    sessionId: string,
    action: VoicePendingAction | null,
    userId?: string,
  ): Promise<VoiceSessionRecord> {
    const session = await this.getSession(sessionId, userId);
    session.pendingAction = action;
    session.lastActiveAt = new Date().toISOString();
    await this.repository.save(session);
    return session;
  }

  public async closeSession(sessionId: string, userId?: string): Promise<VoiceSessionRecord> {
    const session = await this.getSession(sessionId, userId);
    session.status = VoiceSessionStatus.CLOSED;
    session.lastActiveAt = new Date().toISOString();
    await this.repository.save(session);
    logger.info({ sessionId, userId: session.userId }, 'Voice session closed');
    return session;
  }

  public async countActiveSessions(): Promise<number> {
    return this.repository.countActive();
  }

  public async getHealthStatus(): Promise<VoiceHealthStatus> {
    const sttConfigured = groqSttProvider.isConfigured();
    const ttsVoices = deterministicTtsProvider.getAvailableVoices();
    const activeSessions = await this.countActiveSessions();

    const isHealthy = sttConfigured;

    return {
      status: isHealthy ? 'healthy' : 'degraded',
      sttProvider: {
        name: groqSttProvider.name,
        available: sttConfigured,
        model: groqSttProvider.model,
      },
      ttsProvider: {
        name: deterministicTtsProvider.name,
        available: true,
        voices: ttsVoices,
      },
      activeSessions,
      timestamp: new Date().toISOString(),
    };
  }
}

export const voiceSessionService = new VoiceSessionService();

