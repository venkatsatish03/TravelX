import {
  ProviderOffer,
  BookingConfirmation
} from '../../../shared/contracts/domain-payloads.schema.js';

export interface BookingSearchQuery {
  segmentType: 'FLIGHT' | 'TRAIN' | 'RTC_BUS' | 'METRO' | 'CAB' | 'AUTO' | 'STAY';
  origin: string;
  destination: string;
  date: string;
  returnDate?: string;
  travelers: number;
  cabinClassOrRoomType?: string;
}

export interface ProviderQuoteResult {
  success: boolean;
  offers: ProviderOffer[];
  error?: string;
  provider: string;
  sourceType: 'LIVE_API' | 'DATABASE_CACHE' | 'HISTORICAL_ESTIMATE' | 'SIMULATED_MOCK';
  retrievedAt: string;
}

export type BookingExecutionOutcome =
  | 'CONFIRMED'
  | 'REJECTED'
  | 'TIMEOUT_BEFORE_EXECUTION'
  | 'TIMEOUT_AMBIGUOUS'
  | 'FAILED';

export interface BookingExecutionResult {
  outcome: BookingExecutionOutcome;
  confirmation?: BookingConfirmation;
  error?: string;
  idempotencyKeyUsed?: string;
  provider: string;
  sourceType: 'LIVE_API' | 'DATABASE_CACHE' | 'HISTORICAL_ESTIMATE' | 'SIMULATED_MOCK';
  retrievedAt: string;
}

export interface CancellationResult {
  success: boolean;
  cancellationId?: string;
  refundAmount?: number;
  currency?: string;
  error?: string;
  provider: string;
  sourceType: 'LIVE_API' | 'DATABASE_CACHE' | 'HISTORICAL_ESTIMATE' | 'SIMULATED_MOCK';
  retrievedAt: string;
}

export interface IBookingProvider {
  readonly providerId: string;
  readonly providerName: string;

  searchOffers(query: BookingSearchQuery): Promise<ProviderQuoteResult>;

  revalidateOffer(offerId: string): Promise<{
    valid: boolean;
    offer?: ProviderOffer;
    priceChanged?: boolean;
    termsChanged?: boolean;
    error?: string;
  }>;

  createHold?(
    offerId: string,
    travelerId: string
  ): Promise<{
    success: boolean;
    holdReference?: string;
    expiresAt?: string;
    error?: string;
  }>;

  executeBooking(
    offer: ProviderOffer,
    travelerInfo: Record<string, unknown>,
    idempotencyKey: string
  ): Promise<BookingExecutionResult>;

  cancelBooking?(
    bookingId: string,
    pnr: string,
    approvalToken: string
  ): Promise<CancellationResult>;

  checkStatus?(
    bookingId: string,
    pnr: string
  ): Promise<{
    status: 'CONFIRMED' | 'RECONCILING' | 'CANCELLED' | 'FAILED';
    pnr: string;
  }>;
}

