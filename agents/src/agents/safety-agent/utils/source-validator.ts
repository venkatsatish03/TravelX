export class SourceValidator {
  private static readonly OFFICIAL_GOVERNMENT_DOMAINS = [
    'travel.state.gov',
    'mea.gov.in',
    'gov.uk',
    'smartraveller.gov.au',
    'diplomatie.gouv.fr',
    'interieur.gouv.fr',
    'police.pref.gouv.fr',
    'keisatsu.go.jp',
    'jnto.go.jp',
  ];

  static isOfficialGovernmentSource(urlOrDomain: string): boolean {
    if (!urlOrDomain) return false;
    const lower = urlOrDomain.toLowerCase();
    return this.OFFICIAL_GOVERNMENT_DOMAINS.some(domain => lower.includes(domain));
  }

  static isDataStale(isoTimestamp: string, maxAgeDays = 90): boolean {
    if (!isoTimestamp) return true;
    const time = new Date(isoTimestamp).getTime();
    if (Number.isNaN(time)) return true;
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    return Date.now() - time > maxAgeMs;
  }
}
