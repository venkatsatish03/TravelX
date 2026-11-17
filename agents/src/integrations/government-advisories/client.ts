export interface BaseAdvisoryClient {
  isConfigured(): boolean;
  getAdvisory(countryCode: string): Promise<Record<string, unknown>>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class GovernmentAdvisoryClient implements BaseAdvisoryClient {
  private readonly authorities: string[];

  constructor(authoritiesOverride?: string[]) {
    this.authorities = authoritiesOverride ?? [
      'Foreign, Commonwealth & Development Office (UK)',
      'Department of Foreign Affairs and Trade (Australia)',
      'US Department of State — Bureau of Consular Affairs',
      'Ministry of External Affairs (India)',
    ];
  }

  isConfigured(): boolean {
    return true; // Each official provider manages its own authoritative source endpoints
  }

  async getAdvisory(_countryCode: string): Promise<Record<string, unknown>> {
    throw new Error('Government advisories are resolved by specialized Safety Agent providers.');
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    return {
      provider: 'government_advisories',
      authorities: this.authorities,
      configured: true,
      status: 'ready',
    };
  }
}

export const governmentAdvisoryClient = new GovernmentAdvisoryClient();
