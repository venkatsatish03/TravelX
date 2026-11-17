import { getLogger } from '../../core/logger.js';

const logger = getLogger('NotificationClient');

export interface BaseNotificationClient {
  isConfigured(): boolean;
  sendAlert(userId: string, title: string, body: string, urgency: string): Promise<boolean>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class NotificationClient implements BaseNotificationClient {
  isConfigured(): boolean {
    return true;
  }

  async sendAlert(userId: string, title: string, body: string, urgency: string): Promise<boolean> {
    logger.info(
      `Notification dispatched (scaffold) to user ${userId} [${urgency}]: ${title} - ${body}`,
    );
    return true;
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    return {
      provider: 'notifications',
      configured: true,
      status: 'ready',
    };
  }
}

export const notificationClient = new NotificationClient();
