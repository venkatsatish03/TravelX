import { getLogger } from '../../../core/logger.js';
import { GovernmentAdvisory } from '../types.js';

const logger = getLogger('GovernmentAdvisoryProvider');

export interface GovernmentAdvisoryProvider {
  readonly providerId: string;
  readonly issuingCountry: string; // e.g. "US", "IN", "UK", "AU"
  readonly officialAuthority: string; // e.g. "US Department of State"

  isAvailable(): Promise<boolean>;
  fetchAdvisory(destinationCountry: string): Promise<GovernmentAdvisory | null>;
}

export class AdvisoryProviderRegistry {
  private providers = new Map<string, GovernmentAdvisoryProvider>();

  register(provider: GovernmentAdvisoryProvider): void {
    this.providers.set(provider.providerId, provider);
    logger.info(
      `Registered advisory provider: ${provider.providerId} (${provider.officialAuthority})`,
    );
  }

  get(providerId: string): GovernmentAdvisoryProvider | undefined {
    return this.providers.get(providerId);
  }

  getAll(): GovernmentAdvisoryProvider[] {
    return Array.from(this.providers.values());
  }

  async fetchAllForDestination(
    destinationCountry: string,
    timeoutMs = 8000,
  ): Promise<{ advisories: GovernmentAdvisory[]; failedProviders: string[] }> {
    const results: GovernmentAdvisory[] = [];
    const failedProviders: string[] = [];

    const fetchPromises = this.getAll().map(async provider => {
      try {
        const timeoutPromise = new Promise<null>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs),
        );

        const advisory = await Promise.race([
          provider.fetchAdvisory(destinationCountry),
          timeoutPromise,
        ]);

        if (advisory) {
          results.push(advisory);
        }
      } catch (err) {
        logger.warn(
          `Advisory provider '${provider.providerId}' failed for destination '${destinationCountry}': ${(err as Error).message}`,
        );
        failedProviders.push(provider.providerId);
      }
    });

    await Promise.allSettled(fetchPromises);
    return { advisories: results, failedProviders };
  }
}
