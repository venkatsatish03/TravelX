/**
 * Smart Notification Service for Travel Disruptions.
 * Formats 5-point actionable disruption advisories and prevents duplicate alerts.
 */

import { getLogger } from '../../../core/logger.js';
import {
  notificationClient,
  NotificationClient,
} from '../../../integrations/notifications/client.js';
import { DisruptionNotification } from '../types.js';

const logger = getLogger('DisruptionNotificationService');

export class DisruptionNotificationService {
  private readonly sentAlertSignatures = new Set<string>();

  constructor(private readonly client: NotificationClient = notificationClient) {}

  async dispatchDisruptionAlert(notification: DisruptionNotification): Promise<boolean> {
    const signature = `${notification.userId}:${notification.affectedPart}:${notification.whatChanged}:${notification.urgency}`;

    // Prevent duplicate spam alerts
    if (this.sentAlertSignatures.has(signature)) {
      logger.debug(`Suppressing duplicate disruption alert for ${signature}`);
      return false;
    }

    this.sentAlertSignatures.add(signature);

    const title = `Travel Alert [${notification.urgency.toUpperCase()}]: ${notification.affectedPart}`;
    const body =
      `Change: ${notification.whatChanged}\n` +
      `Action: ${notification.whatShouldTravelerDo}\n` +
      `Alternatives: ${notification.availableAlternativesSummary}`;

    await this.client.sendAlert(notification.userId, title, body, notification.urgency);

    logger.info(
      { userId: notification.userId, urgency: notification.urgency },
      'Disruption alert successfully dispatched',
    );
    return true;
  }
}

export const disruptionNotificationService = new DisruptionNotificationService();
