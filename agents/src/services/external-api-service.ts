import { geminiClient } from '../integrations/gemini/client.js';
import { groqClient } from '../integrations/groq/index.js';
import { governmentAdvisoryClient } from '../integrations/government-advisories/client.js';
import { mapsClient } from '../integrations/maps/client.js';
import { notificationClient } from '../integrations/notifications/client.js';
import { translationClient } from '../integrations/translation/client.js';
import { transportClient } from '../integrations/transport/client.js';
import { weatherClient } from '../integrations/weather/client.js';

export class ExternalAPIService {
  readonly groq = groqClient;
  readonly gemini = geminiClient;
  readonly maps = mapsClient;
  readonly weather = weatherClient;
  readonly advisories = governmentAdvisoryClient;
  readonly transport = transportClient;
  readonly translation = translationClient;
  readonly notifications = notificationClient;

  async checkAllProvidersHealth(): Promise<Record<string, Record<string, unknown>>> {
    return {
      groq: (await this.groq.healthCheck()) as unknown as Record<string, unknown>,
      gemini: await this.gemini.healthCheck(),
      maps: await this.maps.healthCheck(),
      weather: await this.weather.healthCheck(),
      government_advisories: await this.advisories.healthCheck(),
      transport: await this.transport.healthCheck(),
      translation: await this.translation.healthCheck(),
      notifications: await this.notifications.healthCheck(),
    };
  }
}

export const externalAPIService = new ExternalAPIService();
