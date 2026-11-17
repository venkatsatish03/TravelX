import crypto from 'crypto';
import {
  ProviderOffer,
  BookingConfirmation
} from '../../../shared/contracts/domain-payloads.schema.js';
import {
  IBookingProvider,
  BookingSearchQuery,
  ProviderQuoteResult,
  BookingExecutionResult,
  CancellationResult
} from './booking-provider.interface.js';

export interface MockBookingProviderConfig {
  shouldFailSearch?: boolean;
  simulateNoAvailability?: boolean;
  simulateOfferExpired?: boolean;
  simulatePriceChanged?: boolean;
  simulateTermsChanged?: boolean;
  simulateProviderRejection?: boolean;
  simulateTimeoutBeforeExecution?: boolean;
  simulateTimeoutAmbiguous?: boolean;
}

export class MockBookingProvider implements IBookingProvider {
  public readonly providerId = 'prv_mock_travel_gds';
  public readonly providerName = 'Mock Global Travel GDS';

  private config: MockBookingProviderConfig;
  private idempotencyStore = new Map<string, BookingExecutionResult>();
  private activeHolds = new Map<string, { holdReference: string; expiresAt: string; offer: ProviderOffer }>();
  private activeBookings = new Map<string, BookingConfirmation>();

  constructor(config: MockBookingProviderConfig = {}) {
    this.config = { ...config };
  }

  public updateConfig(config: Partial<MockBookingProviderConfig>): void {
    this.config = { ...this.config, ...config };
  }

  public reset(): void {
    this.config = {};
    this.idempotencyStore.clear();
    this.activeHolds.clear();
    this.activeBookings.clear();
  }

  public async searchOffers(query: BookingSearchQuery): Promise<ProviderQuoteResult> {
    const now = new Date().toISOString();

    if (this.config.shouldFailSearch) {
      return {
        success: false,
        offers: [],
        error: 'Downstream booking provider API connection refused',
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
    }

    if (this.config.simulateNoAvailability) {
      return {
        success: true,
        offers: [],
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
    }

    const offers: ProviderOffer[] = [];
    const departureDate = query.date || '2026-11-20';

    if (query.segmentType === 'FLIGHT') {
      offers.push(
        {
          offerId: 'off_flight_6e_hyd_maa_01',
          segmentType: 'FLIGHT',
          providerId: 'prv_indigo',
          providerName: 'IndiGo Airlines',
          bookingCapability: 'DIRECT_API_BOOKING',
          departureTime: `${departureDate}T14:30:00Z`,
          arrivalTime: `${departureDate}T15:45:00Z`,
          totalPrice: 3200,
          currency: 'INR',
          taxesAndFees: 450,
          fareClass: 'SAVER',
          baggageAllowance: '15kg check-in, 7kg cabin',
          cancellationPolicy: {
            refundable: true,
            freeCancellationUntil: `${departureDate}T02:30:00Z`,
            penaltyAmount: 500
          },
          isLiveQuote: false,
          quoteExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString()
        },
        {
          offerId: 'off_flight_ai_hyd_maa_02',
          segmentType: 'FLIGHT',
          providerId: 'prv_airindia',
          providerName: 'Air India',
          bookingCapability: 'DIRECT_API_BOOKING',
          departureTime: `${departureDate}T17:15:00Z`,
          arrivalTime: `${departureDate}T18:40:00Z`,
          totalPrice: 4150,
          currency: 'INR',
          taxesAndFees: 620,
          fareClass: 'FLEXI',
          baggageAllowance: '25kg check-in, 7kg cabin',
          cancellationPolicy: {
            refundable: true,
            freeCancellationUntil: `${departureDate}T05:15:00Z`,
            penaltyAmount: 250
          },
          isLiveQuote: false,
          quoteExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString()
        }
      );
    } else if (query.segmentType === 'STAY') {
      offers.push(
        {
          offerId: 'off_stay_radisson_maa_01',
          segmentType: 'STAY',
          providerId: 'prv_radisson',
          providerName: 'Radisson Blu Hotel Chennai City Centre',
          bookingCapability: 'DIRECT_API_BOOKING',
          departureTime: `${departureDate}T14:00:00Z`, // Check-in
          arrivalTime: `${query.returnDate || departureDate}T11:00:00Z`, // Check-out
          totalPrice: 8500,
          currency: 'INR',
          taxesAndFees: 1530,
          fareClass: 'DELUXE_ROOM',
          baggageAllowance: 'Luggage storage included',
          cancellationPolicy: {
            refundable: true,
            freeCancellationUntil: `${departureDate}T00:00:00Z`,
            penaltyAmount: 0
          },
          isLiveQuote: false,
          quoteExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString()
        },
        {
          offerId: 'off_stay_novotel_maa_02',
          segmentType: 'STAY',
          providerId: 'prv_novotel',
          providerName: 'Novotel Chennai Chamiers Road',
          bookingCapability: 'DIRECT_API_BOOKING',
          departureTime: `${departureDate}T14:00:00Z`,
          arrivalTime: `${query.returnDate || departureDate}T11:00:00Z`,
          totalPrice: 6800,
          currency: 'INR',
          taxesAndFees: 1224,
          fareClass: 'SUPERIOR_KING',
          baggageAllowance: 'Luggage storage included',
          cancellationPolicy: {
            refundable: true,
            freeCancellationUntil: `${departureDate}T00:00:00Z`,
            penaltyAmount: 1000
          },
          isLiveQuote: false,
          quoteExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString()
        }
      );
    } else if (query.segmentType === 'TRAIN') {
      offers.push({
        offerId: 'off_train_vande_bharat_01',
        segmentType: 'TRAIN',
        providerId: 'prv_irctc',
        providerName: 'IRCTC Vande Bharat Express (20608)',
        bookingCapability: 'VERIFIED_EXTERNAL_HANDOFF',
        deepLinkUrl: 'https://www.irctc.co.in/nget/booking?train=20608',
        departureTime: `${departureDate}T06:00:00Z`,
        arrivalTime: `${departureDate}T14:30:00Z`,
        totalPrice: 1650,
        currency: 'INR',
        taxesAndFees: 95,
        fareClass: 'CC',
        cancellationPolicy: {
          refundable: true,
          freeCancellationUntil: `${departureDate}T02:00:00Z`,
          penaltyAmount: 120
        },
        isLiveQuote: false,
        quoteExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
      });
    } else {
      // RTC_BUS, METRO, CAB, AUTO
      offers.push({
        offerId: `off_${query.segmentType.toLowerCase()}_general_01`,
        segmentType: query.segmentType,
        providerId: `prv_${query.segmentType.toLowerCase()}`,
        providerName: `Standard ${query.segmentType} Service`,
        bookingCapability: 'VERIFIED_EXTERNAL_HANDOFF',
        deepLinkUrl: 'https://transit.journey.com/booking',
        departureTime: `${departureDate}T08:00:00Z`,
        arrivalTime: `${departureDate}T09:00:00Z`,
        totalPrice: 450,
        currency: 'INR',
        taxesAndFees: 25,
        cancellationPolicy: {
          refundable: false
        },
        isLiveQuote: false,
        quoteExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString()
      });
    }

    return {
      success: true,
      offers,
      provider: this.providerId,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: now
    };
  }

  public async revalidateOffer(offerId: string): Promise<{
    valid: boolean;
    offer?: ProviderOffer;
    priceChanged?: boolean;
    termsChanged?: boolean;
    error?: string;
  }> {
    if (this.config.simulateOfferExpired) {
      return {
        valid: false,
        error: `Offer '${offerId}' has expired and is no longer available`
      };
    }

    // Default template based on offerId
    const baseOffer: ProviderOffer = {
      offerId,
      segmentType: offerId.includes('stay') ? 'STAY' : offerId.includes('train') ? 'TRAIN' : 'FLIGHT',
      providerId: offerId.includes('stay') ? 'prv_radisson' : 'prv_indigo',
      providerName: offerId.includes('stay') ? 'Radisson Blu Hotel Chennai' : 'IndiGo Airlines',
      bookingCapability: 'DIRECT_API_BOOKING',
      departureTime: '2026-11-20T14:30:00Z',
      arrivalTime: '2026-11-20T15:45:00Z',
      totalPrice: 3200,
      currency: 'INR',
      taxesAndFees: 450,
      fareClass: 'SAVER',
      baggageAllowance: '15kg check-in, 7kg cabin',
      cancellationPolicy: {
        refundable: true,
        freeCancellationUntil: '2026-11-18T14:30:00Z',
        penaltyAmount: 500
      },
      isLiveQuote: false,
      quoteExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString()
    };

    if (this.config.simulatePriceChanged) {
      return {
        valid: true,
        priceChanged: true,
        offer: {
          ...baseOffer,
          totalPrice: baseOffer.totalPrice + 400 // Price surged
        }
      };
    }

    if (this.config.simulateTermsChanged) {
      return {
        valid: true,
        termsChanged: true,
        offer: {
          ...baseOffer,
          cancellationPolicy: {
            refundable: false,
            penaltyAmount: baseOffer.totalPrice // Now non-refundable
          }
        }
      };
    }

    return {
      valid: true,
      offer: baseOffer
    };
  }

  public async createHold(
    offerId: string,
    _travelerId: string
  ): Promise<{
    success: boolean;
    holdReference?: string;
    expiresAt?: string;
    error?: string;
  }> {
    if (this.config.simulateProviderRejection) {
      return {
        success: false,
        error: 'Seat/Room inventory exhausted by provider during hold request'
      };
    }

    const reval = await this.revalidateOffer(offerId);
    if (!reval.valid || !reval.offer) {
      return {
        success: false,
        error: reval.error || 'Offer invalid'
      };
    }

    const holdRef = `HLD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    this.activeHolds.set(holdRef, {
      holdReference: holdRef,
      expiresAt,
      offer: reval.offer
    });

    return {
      success: true,
      holdReference: holdRef,
      expiresAt
    };
  }

  public async executeBooking(
    offer: ProviderOffer,
    _travelerInfo: Record<string, unknown>,
    idempotencyKey: string
  ): Promise<BookingExecutionResult> {
    const now = new Date().toISOString();

    // 1. Idempotency Check
    if (this.idempotencyStore.has(idempotencyKey)) {
      const existing = this.idempotencyStore.get(idempotencyKey)!;
      return {
        ...existing,
        retrievedAt: now
      };
    }

    // 2. Pre-execution timeout simulation
    if (this.config.simulateTimeoutBeforeExecution) {
      const result: BookingExecutionResult = {
        outcome: 'TIMEOUT_BEFORE_EXECUTION',
        error: 'Connection timeout before transmitting order to payment processor',
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
      this.idempotencyStore.set(idempotencyKey, result);
      return result;
    }

    // 3. Provider rejection
    if (this.config.simulateProviderRejection) {
      const result: BookingExecutionResult = {
        outcome: 'REJECTED',
        error: 'Provider rejected booking: inventory sold out or payment transaction declined',
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
      this.idempotencyStore.set(idempotencyKey, result);
      return result;
    }

    // 4. Ambiguous timeout simulation (network dropped after order placed)
    if (this.config.simulateTimeoutAmbiguous) {
      const result: BookingExecutionResult = {
        outcome: 'TIMEOUT_AMBIGUOUS',
        error: 'Downstream supplier acknowledgement timeout; status undetermined',
        idempotencyKeyUsed: idempotencyKey,
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
      this.idempotencyStore.set(idempotencyKey, result);
      return result;
    }

    // 5. Successful Execution
    const bookingUuid = crypto.randomUUID();
    const pnr = `PNR_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const confirmation: BookingConfirmation = {
      bookingId: bookingUuid,
      providerId: offer.providerId,
      pnrOrReference: pnr,
      status: 'CONFIRMED',
      totalPaid: offer.totalPrice,
      currency: offer.currency,
      ticketPdfUrl: `https://tickets.journey.com/${pnr}.pdf`,
      qrCodeData: `JOURNEY:${bookingUuid}:${pnr}`,
      essentialOfflineDetails: {
        flightOrHotelName: offer.providerName,
        departureTime: offer.departureTime,
        arrivalTime: offer.arrivalTime,
        fareClass: offer.fareClass ?? 'STANDARD',
        baggageAllowance: offer.baggageAllowance ?? 'Standard allowance'
      }
    };

    this.activeBookings.set(bookingUuid, confirmation);

    const result: BookingExecutionResult = {
      outcome: 'CONFIRMED',
      confirmation,
      idempotencyKeyUsed: idempotencyKey,
      provider: this.providerId,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: now
    };

    this.idempotencyStore.set(idempotencyKey, result);
    return result;
  }

  public async cancelBooking(
    bookingId: string,
    pnr: string,
    _approvalToken: string
  ): Promise<CancellationResult> {
    const now = new Date().toISOString();

    const existing = this.activeBookings.get(bookingId);
    if (!existing && !pnr) {
      return {
        success: false,
        error: `Booking '${bookingId}' not found`,
        provider: this.providerId,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now
      };
    }

    if (existing) {
      this.activeBookings.set(bookingId, {
        ...existing,
        status: 'FAILED' // or canceled
      });
    }

    return {
      success: true,
      cancellationId: `CAN_${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      refundAmount: existing ? existing.totalPaid * 0.8 : 2500, // standard 80% refund mock
      currency: existing ? existing.currency : 'INR',
      provider: this.providerId,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: now
    };
  }

  public async checkStatus(
    bookingId: string,
    pnr: string
  ): Promise<{
    status: 'CONFIRMED' | 'RECONCILING' | 'CANCELLED' | 'FAILED';
    pnr: string;
  }> {
    const existing = this.activeBookings.get(bookingId);
    if (existing) {
      return {
        status: existing.status === 'CONFIRMED' ? 'CONFIRMED' : 'RECONCILING',
        pnr: existing.pnrOrReference
      };
    }
    return {
      status: 'CONFIRMED',
      pnr: pnr || 'PNR_MOCK_CHECK'
    };
  }
}
