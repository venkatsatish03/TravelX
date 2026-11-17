export interface BaseTransportClient {
  isConfigured(): boolean;
  getFlightStatus(flightNumber: string, date: string): Promise<Record<string, unknown>>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class TransportClient implements BaseTransportClient {
  isConfigured(): boolean {
    return false;
  }

  async getFlightStatus(_flightNumber: string, _date: string): Promise<Record<string, unknown>> {
    throw new Error('Live flight tracking will be implemented in subsequent phases.');
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    return {
      provider: 'transport',
      configured: false,
      status: 'unconfigured (Phase 3)',
    };
  }
}

export const transportClient = new TransportClient();
