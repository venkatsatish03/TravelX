/**
 * Problem Notification Service.
 * Reuses the existing JOURNEY notification client to dispatch critical alerts and reminders.
 */

import { getLogger } from '../../../core/logger.js';
import { notificationClient } from '../../../integrations/notifications/client.js';
import { ProblemCaseRecord, ProblemUrgency } from '../types.js';

const logger = getLogger('ProblemNotificationService');

export class ProblemNotificationService {
  async notifyCaseCreated(problemCase: ProblemCaseRecord): Promise<boolean> {
    const title = `Travel Problem Reported [${problemCase.urgency}]: ${problemCase.title}`;
    const body = `Case ${problemCase.problemId} is now ${problemCase.status}. ${problemCase.description.slice(0, 100)}`;
    return this.send(problemCase.userId, title, body, problemCase.urgency);
  }

  async notifyActionRequired(
    problemCase: ProblemCaseRecord,
    actionDescription: string,
  ): Promise<boolean> {
    const title = `Action Required for Case ${problemCase.problemId}`;
    const body = `Confirmation needed: ${actionDescription}`;
    return this.send(problemCase.userId, title, body, problemCase.urgency);
  }

  async notifyCaseEscalated(problemCase: ProblemCaseRecord, reason: string): Promise<boolean> {
    const title = `Case ${problemCase.problemId} Escalated to Crisis Desk`;
    const body = `Escalation reason: ${reason}. A support specialist will review your file shortly.`;
    return this.send(problemCase.userId, title, body, 'HIGH');
  }

  async notifyCaseResolved(problemCase: ProblemCaseRecord): Promise<boolean> {
    const title = `Case ${problemCase.problemId} Resolved`;
    const body = `Your travel problem has been marked as resolved. Have a safe journey!`;
    return this.send(problemCase.userId, title, body, 'LOW');
  }

  private async send(
    userId: string,
    title: string,
    body: string,
    urgency: ProblemUrgency,
  ): Promise<boolean> {
    try {
      return await notificationClient.sendAlert(userId, title, body, urgency.toLowerCase());
    } catch (err) {
      logger.warn(`Failed to dispatch notification to ${userId}: ${(err as Error).message}`);
      return false;
    }
  }
}

export const problemNotificationService = new ProblemNotificationService();
