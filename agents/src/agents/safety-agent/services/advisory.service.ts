import { getLogger } from '../../../core/logger.js';
import { AustraliaSmartravellerProvider } from '../providers/australia-smartraveller.provider.js';
import {
  AdvisoryProviderRegistry,
  GovernmentAdvisoryProvider,
} from '../providers/government-advisory.provider.js';
import { IndiaMEAProvider } from '../providers/india-mea.provider.js';
import { UKFCDOProvider } from '../providers/uk-fcdo.provider.js';
import { USStateDepartmentProvider } from '../providers/us-state-department.provider.js';
import { GovernmentAdvisory } from '../types.js';

const logger = getLogger('AdvisoryService');

export class AdvisoryService {
  private registry: AdvisoryProviderRegistry;

  constructor(customRegistry?: AdvisoryProviderRegistry) {
    if (customRegistry) {
      this.registry = customRegistry;
    } else {
      this.registry = new AdvisoryProviderRegistry();
      this.registry.register(new USStateDepartmentProvider());
      this.registry.register(new IndiaMEAProvider());
      this.registry.register(new UKFCDOProvider());
      this.registry.register(new AustraliaSmartravellerProvider());
    }
  }

  registerProvider(provider: GovernmentAdvisoryProvider): void {
    this.registry.register(provider);
  }

  async getAdvisoriesForDestination(
    destinationCountry: string,
    timeoutMs = 8000,
  ): Promise<{
    advisories: GovernmentAdvisory[];
    conflicts: string[];
    staleSources: string[];
    failedProviders: string[];
  }> {
    logger.info(`Gathering government advisories for destination: ${destinationCountry}`);
    const { advisories, failedProviders } = await this.registry.fetchAllForDestination(
      destinationCountry,
      timeoutMs,
    );

    const staleSources: string[] = [];
    const conflicts: string[] = [];

    // 1. Detect Stale Advisories
    for (const advisory of advisories) {
      if (advisory.isStale) {
        staleSources.push(
          `${advisory.sourceName} (last updated ${advisory.updatedAt ? advisory.updatedAt.slice(0, 10) : 'unknown'})`,
        );
      }
    }

    // 2. Detect Cross-Government Rating Conflicts (e.g. US Level 1 vs Smartraveller High Degree of Caution)
    if (advisories.length >= 2) {
      const levels = advisories.map(a => a.advisoryLevel.toLowerCase());
      const hasHighWarning = levels.some(
        l =>
          l.includes('level 3') ||
          l.includes('level 4') ||
          l.includes('high degree') ||
          l.includes('do not travel') ||
          l.includes('reconsider'),
      );
      const hasNormalNotice = levels.some(
        l => l.includes('level 1') || l.includes('normal precaution'),
      );

      if (hasHighWarning && hasNormalNotice) {
        conflicts.push(
          'Discrepancy detected across government advisories: some official authorities advise heightened vigilance while others cite normal precautions. Adhere to the more cautious guidance.',
        );
      }
    }

    return {
      advisories,
      conflicts,
      staleSources,
      failedProviders,
    };
  }
}

export const advisoryService = new AdvisoryService();
