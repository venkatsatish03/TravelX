/**
 * Problem Escalation Service.
 * Manages escalation of unresolved or critical travel crises to human operations desks.
 */

import { getLogger } from '../../../core/logger.js';
import { getLocalizedEmergencyGuidance } from '../../safety-agent/services/emergency-contacts.service.js';
import { InvalidStateTransitionError } from '../errors.js';
import { problemCaseRepository } from '../repositories/problem-case.repository.js';
import { problemEventRepository } from '../repositories/problem-event.repository.js';
import type { EscalationResult } from '../types.js';
import { problemNotificationService } from './problem-notification.service.js';

const logger = getLogger('ProblemEscalationService');

export type { EscalationResult };

export class ProblemEscalationService {
  public async escalateCase(params: {
    problemId: string;
    userId: string;
    reason: string;
    contactPreference?: string;
    additionalNotes?: string;
  }): Promise<EscalationResult> {
    const { problemId, userId, reason, contactPreference, additionalNotes } = params;

    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      throw new Error(`Problem case '${problemId}' not found or access denied.`);
    }

    // State transition guard: cannot escalate RESOLVED or CLOSED cases
    if (existing.status === 'RESOLVED' || existing.status === 'CLOSED') {
      throw new InvalidStateTransitionError(
        `Cannot escalate case '${problemId}' from '${existing.status}' status. The case must be reopened first.`,
      );
    }

    // Update status to ESCALATED
    existing.status = 'ESCALATED';
    existing.urgency = 'CRITICAL';
    existing.updatedAt = new Date().toISOString();
    await problemCaseRepository.save(existing);

    // Record audit event
    const eventId = `EVT-ESC-${Date.now()}`;
    await problemEventRepository.save({
      _id: eventId,
      eventId,
      problemId,
      userId,
      eventType: 'ESCALATED',
      description: `Case escalated and recorded in audit log. No real-time human operations queue connected (UNASSIGNED_EVENT_RECORDED). Reason: ${reason}`,
      agent: 'problem_solver_agent',
      metadata: {
        reason,
        contactPreference: contactPreference || 'chat',
        additionalNotes,
        escalationStatus: 'RECORDED',
        supportIntegrationStatus: 'NOT_INTEGRATED',
        assignedQueue: null,
        queueStatus: 'UNASSIGNED_EVENT_RECORDED',
      },
      timestamp: new Date().toISOString(),
    });

    // Notify user
    await problemNotificationService.notifyCaseEscalated(existing, reason);

    const escalationId = `ESC-${Date.now()}`;
    logger.info({ problemId, userId, escalationId }, 'Problem case successfully escalated');

    const guidance = getLocalizedEmergencyGuidance(existing.userLocation || existing.description);

    return {
      escalationId,
      problemId,
      status: 'ESCALATED',
      escalationStatus: 'RECORDED',
      supportIntegrationStatus: 'NOT_INTEGRATED',
      notificationStatus: 'LOGGED_INTERNALLY',
      assignedQueue: null,
      queueStatus: 'UNASSIGNED_EVENT_RECORDED',
      emergencyNotice: guidance.emergencyNotice,
      timestamp: new Date().toISOString(),
    };
  }
}

export const problemEscalationService = new ProblemEscalationService();
