/**
 * Voice session state manager maintaining active WebSockets and state in TypeScript.
 * Synchronous compatibility wrapper around unified voice session storage.
 */

import { randomUUID } from 'node:crypto';
import { voiceSessionRepository } from '../agents/voice-agent/repositories/voice-session.repository.js';
import { VoiceSessionRecord } from '../agents/voice-agent/types.js';
import { SessionError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { VoiceSessionCreate, VoiceSessionState, VoiceSessionStatus } from './schemas.js';

export class VoiceSessionManager {
  private sessions: Map<string, VoiceSessionState> = new Map();

  public createSession(request: VoiceSessionCreate): VoiceSessionState {
    const sessionId =
      request.sessionId || `voice_sess_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();

    const state: VoiceSessionState = {
      sessionId,
      userId: request.userId,
      status: VoiceSessionStatus.ACTIVE,
      createdAt: now,
      lastActiveAt: now,
      turnCount: 0,
      language: request.language || 'en-US',
      metadata: { voiceName: request.voiceName || 'Puck' },
    };

    this.sessions.set(sessionId, state);

    // Sync to repository asynchronously
    const record: VoiceSessionRecord = {
      sessionId,
      userId: request.userId,
      status: VoiceSessionStatus.ACTIVE,
      createdAt: now,
      lastActiveAt: now,
      turnCount: 0,
      language: request.language || 'en-US',
      voicePreferences: {
        voiceName: request.voiceName || 'Puck',
      },
      metadata: (request as any).metadata || {},
      transcripts: [],
      pendingAction: null,
    };
    voiceSessionRepository.save(record).catch(() => {});

    logger.info({ sessionId, userId: request.userId }, 'Created voice session');
    return state;
  }

  public getSession(sessionId: string): VoiceSessionState {
    const session = this.sessions.get(sessionId);
    if (!session || session.status === VoiceSessionStatus.CLOSED) {
      throw new SessionError(sessionId, 'Active voice session not found');
    }
    return session;
  }

  public closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.status = VoiceSessionStatus.CLOSED;
      this.sessions.delete(sessionId);
      voiceSessionRepository.findById(sessionId).then((rec) => {
        if (rec) {
          rec.status = 'closed';
          voiceSessionRepository.save(rec).catch(() => {});
        }
      }).catch(() => {});
      logger.info({ sessionId }, 'Closed voice session');
    }
  }

  public countActiveSessions(): number {
    return this.sessions.size;
  }
}

export const voiceSessionManager = new VoiceSessionManager();
