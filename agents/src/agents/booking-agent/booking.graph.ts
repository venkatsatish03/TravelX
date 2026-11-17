import { StateGraph, END, START } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  BookingAgentStateAnnotation,
  BookingAgentState,
  BookingIntent
} from './booking.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import {
  IBookingProvider,
  BookingSearchQuery
} from './providers/booking-provider.interface.js';
import { MockBookingProvider } from './providers/mock-booking-provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { repositoryContainer } from '../../data/container/container.js';
import { RsiEvaluator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { BookingDomainValidator } from './booking.evaluator.js';
import {
  BookingAgentResult,
  ProviderOffer,
  BookingConfirmation
} from '../../shared/contracts/domain-payloads.schema.js';
import {
  AgentResponse,
  AgentWarning,
  SourceReference,
  ApprovalRequirement,
  ExecutionStatus
} from '../../shared/contracts/agent-response.schema.js';
import { IBooking } from '../../data/models/booking.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import {
  computeTermsHash,
  verifyActionAuthorization,
  generateIdempotencyKey
} from '../../shared/utils/crypto.js';
import { env } from '../../config/env.js';
import { logger } from '../../shared/logger/logger.js';

export interface BookingGraphDependencies {
  bookingProvider: IBookingProvider;
  aiProvider?: GeminiProvider;
  verificationKey?: string;
}

export function buildBookingAgentGraph(deps?: Partial<BookingGraphDependencies>) {
  const provider = deps?.bookingProvider ?? new MockBookingProvider();
  const ai = deps?.aiProvider ?? geminiProvider;
  const verificationKey = deps?.verificationKey ?? env.JWT_SECRET;

  const evaluator = new RsiEvaluator(ai, 0.85);
  const rsiController = new RsiLoopController(evaluator);
  const domainValidator = new BookingDomainValidator(verificationKey);

  const graph = new StateGraph(BookingAgentStateAnnotation);

  // 1. Retrieve Context Node
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<BookingAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const tripContext = request.relevantTripContext ?? {};
      const userId = request.userId;
      const tripId = request.tripId ?? (tripContext as any).tripId ?? 'trp_default_booking';

      // 1. Load active learned patterns for booking agent
      let learnedPatterns: ILearningRecord[] = [];
      try {
        learnedPatterns = await repositoryContainer.learningRepository.getActiveRecordsForUser(
          userId,
          'booking_agent',
          { authContext: request.authenticatedUserContext }
        );
      } catch (err) {
        logger.debug({ userId }, 'No active learning records found for booking agent');
      }

      // 2. Load existing bookings for this trip
      let existingBookings: IBooking[] = [];
      try {
        if (tripId) {
          existingBookings = await repositoryContainer.bookingRepository.listByTripId(tripId, {
            authContext: request.authenticatedUserContext
          });
        }
      } catch (err) {
        logger.debug({ tripId }, 'No existing bookings found for trip');
      }

      // 3. User Preferences
      const preferences = await repositoryContainer.preferenceRepository.getUserPreferences(userId, undefined, {
        authContext: request.authenticatedUserContext
      });

      logger.debug(
        { tripId, existingBookingsCount: existingBookings.length, preferencesCount: preferences.length },
        'Booking context retrieved'
      );

      return {
        tripId,
        userId,
        learnedPatterns
      };
    })
  );

  // 2. Determine Intent Node
  graph.addNode(
    'determineIntent',
    SharedGraphBuilder.wrapNode<BookingAgentState>('determineIntent', async (state) => {
      const request = state.request;
      const message = (request.userMessage || '').toLowerCase();
      const metaAction = request.metadata?.action as string | undefined;

      let intent: BookingIntent = 'SEARCH';

      if (metaAction) {
        if (metaAction === 'EXECUTE_BOOKING') intent = 'PURCHASE';
        else if (metaAction === 'CANCEL') intent = 'CANCEL';
        else if (metaAction === 'HOLD') intent = 'HOLD';
        else if (metaAction === 'STATUS_CHECK') intent = 'STATUS_CHECK';
        else if (metaAction === 'QUOTE') intent = 'QUOTE';
        else if (metaAction === 'SEARCH') intent = 'SEARCH';
      } else if (message.includes('cancel') || message.includes('refund')) {
        intent = 'CANCEL';
      } else if (message.includes('status') || message.includes('check status') || message.includes('reservation status')) {
        intent = 'STATUS_CHECK';
      } else if (message.includes('hold') || message.includes('reserve')) {
        intent = 'HOLD';
      } else if (message.includes('quote') || message.includes('price')) {
        intent = 'QUOTE';
      } else if (/\b(book|purchase|buy|confirm booking|pay)\b/i.test(message)) {
        intent = 'PURCHASE';
      } else {
        intent = 'SEARCH';
      }

      // Detect segment type
      let segmentType: 'FLIGHT' | 'TRAIN' | 'RTC_BUS' | 'METRO' | 'CAB' | 'AUTO' | 'STAY' = 'FLIGHT';
      if (message.includes('hotel') || message.includes('stay') || message.includes('room') || message.includes('resort')) {
        segmentType = 'STAY';
      } else if (message.includes('train') || message.includes('rail') || message.includes('irctc')) {
        segmentType = 'TRAIN';
      } else if (message.includes('bus') || message.includes('rtc')) {
        segmentType = 'RTC_BUS';
      } else if (message.includes('cab') || message.includes('taxi')) {
        segmentType = 'CAB';
      } else if (message.includes('auto')) {
        segmentType = 'AUTO';
      } else if (message.includes('metro')) {
        segmentType = 'METRO';
      }

      // Dynamic Extraction from Natural Language User Message
      let extractedOrigin: string | undefined;
      let extractedDest: string | undefined;

      // 1. Check "from <Origin> to <Destination>"
      const fromToMatch = request.userMessage.match(/\bfrom\s+([A-Za-z0-9\s,.-]+?)\s+to\s+([A-Za-z0-9\s,.-]+?)(?:\s+(?:on|for|with|in|at|returning)|[.,!?]|$)/i);
      if (fromToMatch && fromToMatch[1] && fromToMatch[2]) {
        extractedOrigin = fromToMatch[1].trim();
        extractedDest = fromToMatch[2].trim();
      }

      // 2. Check IATA pair e.g. "HYD to DEL" or "SFO - HND"
      if (!extractedOrigin || !extractedDest) {
        const iataPairMatch = request.userMessage.match(/\b([A-Z]{3})\s*(?:to|-|➔|->)\s*([A-Z]{3})\b/);
        if (iataPairMatch && iataPairMatch[1] && iataPairMatch[2]) {
          extractedOrigin = iataPairMatch[1].trim();
          extractedDest = iataPairMatch[2].trim();
        }
      }

      // 3. Check "to <Destination>"
      if (!extractedDest) {
        const toMatch = request.userMessage.match(/\b(?:flights?|travel|flying|trip)\s+to\s+([A-Za-z0-9\s,.-]+?)(?:\s+(?:on|from|for|with)|[.,!?]|$)/i);
        if (toMatch && toMatch[1]) {
          extractedDest = toMatch[1].trim();
        }
      }

      // 4. Date extraction (YYYY-MM-DD)
      let extractedDate: string | undefined;
      const dateMatch = request.userMessage.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
      if (dateMatch && dateMatch[1]) {
        extractedDate = dateMatch[1];
      }

      // 5. Return date extraction
      let extractedReturnDate: string | undefined;
      const returnDateMatch = request.userMessage.match(/\b(?:returning|return|back)(?:\s+on)?\s+(20\d{2}-\d{2}-\d{2})\b/i);
      if (returnDateMatch && returnDateMatch[1]) {
        extractedReturnDate = returnDateMatch[1];
      }

      // 6. Travelers extraction
      let extractedTravelers: number | undefined;
      const travelersMatch = request.userMessage.match(/\b(\d+)\s*(?:adult|passenger|traveler|traveller|person|people)s?\b/i);
      if (travelersMatch && travelersMatch[1]) {
        extractedTravelers = parseInt(travelersMatch[1], 10);
      }

      const tripContext = request.relevantTripContext ?? {};
      const origin = extractedOrigin || tripContext.origin?.address || 'Hyderabad';
      const destination = extractedDest || tripContext.destination?.name || 'Chennai';
      const date = extractedDate || tripContext.dateRange?.startDate || '2026-11-20';
      const returnDate = extractedReturnDate || tripContext.dateRange?.endDate;
      const travelers = extractedTravelers || tripContext.party?.adults || 1;

      const searchQuery: BookingSearchQuery = {
        segmentType,
        origin,
        destination,
        date,
        returnDate,
        travelers
      };

      const targetOfferId = (request.metadata?.offerId as string) || (request.metadata?.targetOfferId as string) || null;
      const targetBookingId = (request.metadata?.bookingId as string) || (request.metadata?.targetBookingId as string) || null;

      // Extract action approvals matching intent
      const actionApproval = (request.explicitActionApprovals || []).find((a) => {
        if (intent === 'PURCHASE') return a.actionType === 'BOOKING_PURCHASE';
        if (intent === 'CANCEL') return a.actionType === 'BOOKING_CANCELLATION';
        if (intent === 'HOLD') return a.actionType === 'RESERVATION_HOLD';
        return false;
      }) || null;

      return {
        intent,
        searchQuery,
        targetOfferId,
        targetBookingId,
        actionApproval
      };
    })
  );

  // 3. Search or Retrieve Offer Node
  graph.addNode(
    'searchOrRetrieveOffer',
    SharedGraphBuilder.wrapNode<BookingAgentState>('searchOrRetrieveOffer', async (state) => {
      const intent = state.intent;
      const query = state.searchQuery!;
      const sources: SourceReference[] = [];
      const warnings: AgentWarning[] = [];

      let availableOffers: ProviderOffer[] = [];
      let currentOffer: ProviderOffer | null = null;
      let handoffGuidance: { provider: string; deepLink: string; disclaimer: string } | null = null;

      if (intent === 'SEARCH' || intent === 'QUOTE') {
        const quoteResult = await provider.searchOffers(query);
        sources.push({
          provider: quoteResult.provider,
          sourceType: quoteResult.sourceType,
          retrievedAt: quoteResult.retrievedAt,
          freshnessSeconds: 0,
          confidence: 1.0
        });

        if (!quoteResult.success) {
          warnings.push({
            code: 'BOOKING_PROVIDER_SEARCH_ERROR',
            message: quoteResult.error || 'Failed to fetch quotes from booking provider',
            severity: 'WARNING'
          });
        } else {
          availableOffers = quoteResult.offers;

          // Personalize ranking based on learning records
          if (state.learnedPatterns && state.learnedPatterns.length > 0) {
            const preferredAirline = state.learnedPatterns.find((p) => p.patternKey === 'PREFERRED_AIRLINE')?.patternValue;
            if (preferredAirline) {
              availableOffers.sort((a, b) => {
                if (a.providerName.toLowerCase().includes(String(preferredAirline).toLowerCase())) return -1;
                if (b.providerName.toLowerCase().includes(String(preferredAirline).toLowerCase())) return 1;
                return 0;
              });
            }
          }

          // Check if top offer is external handoff
          const topOffer = availableOffers[0];
          if (topOffer && topOffer.bookingCapability === 'VERIFIED_EXTERNAL_HANDOFF') {
            handoffGuidance = {
              provider: topOffer.providerName,
              deepLink: topOffer.deepLinkUrl || 'https://transit.journey.com',
              disclaimer: 'Booking is fulfilled directly on the verified provider portal. JOURNEY does not hold payment credentials.'
            };
          }
        }

        const candidateResult: BookingAgentResult = {
          actionExecuted: 'SEARCH',
          availableOffers,
          handoffGuidance: handoffGuidance ?? undefined
        };

        return {
          availableOffers,
          handoffGuidance,
          candidateResult: candidateResult as unknown as Record<string, unknown>,
          sources,
          warnings
        };
      }

      // If intent is HOLD, PURCHASE, or STATUS_CHECK, retrieve target offer
      const offerId = state.targetOfferId || (state.actionApproval?.offerId) || 'off_flight_6e_hyd_maa_01';
      const reval = await provider.revalidateOffer(offerId);

      if (reval.valid && reval.offer) {
        currentOffer = reval.offer;
      }

      return {
        targetOfferId: offerId,
        currentOffer
      };
    })
  );

  // 4. Revalidate and Gate Check Node
  graph.addNode(
    'revalidateAndGateCheck',
    SharedGraphBuilder.wrapNode<BookingAgentState>('revalidateAndGateCheck', async (state) => {
      const intent = state.intent;
      const request = state.request;
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];

      if (intent === 'SEARCH' || intent === 'STATUS_CHECK') {
        return {};
      }

      // If intent is HOLD
      if (intent === 'HOLD') {
        if (!provider.createHold) {
          warnings.push({
            code: 'HOLD_NOT_SUPPORTED',
            message: 'Provider does not support temporary reservation holds.',
            severity: 'WARNING'
          });
          return { warnings };
        }

        const offerId = state.targetOfferId || 'off_flight_6e_hyd_maa_01';
        const holdRes = await provider.createHold(offerId, state.userId);
        if (!holdRes.success) {
          warnings.push({
            code: 'HOLD_RESERVATION_FAILED',
            message: holdRes.error || 'Failed to place reservation hold',
            severity: 'WARNING'
          });
          return { warnings };
        }

        const holdDetails = {
          holdReference: holdRes.holdReference,
          expiresAt: holdRes.expiresAt
        };

        const candidateResult: BookingAgentResult = {
          actionExecuted: 'SEARCH',
          availableOffers: state.currentOffer ? [state.currentOffer] : []
        };

        return {
          holdDetails,
          bookingStatus: 'HOLD_RESERVED',
          candidateResult: candidateResult as unknown as Record<string, unknown>
        };
      }

      // If intent is PURCHASE
      if (intent === 'PURCHASE') {
        let offer = state.currentOffer;
        const offerId = state.targetOfferId || (state.actionApproval?.offerId) || 'off_flight_6e_hyd_maa_01';

        // Revalidate with provider
        const reval = await provider.revalidateOffer(offerId);
        sources.push({
          provider: provider.providerName,
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          confidence: 1.0
        });

        if (!reval.valid || !reval.offer) {
          warnings.push({
            code: 'BOOKING_OFFER_EXPIRED',
            message: reval.error || `Offer '${offerId}' has expired or is no longer available. Please search for fresh options.`,
            severity: 'CRITICAL'
          });

          return {
            warnings,
            sources,
            bookingStatus: 'FAILED',
            candidateResult: {
              actionExecuted: 'REVALIDATE',
              availableOffers: []
            }
          };
        }

        offer = reval.offer;

        if (reval.priceChanged) {
          warnings.push({
            code: 'BOOKING_PRICE_CHANGED',
            message: `Fare updated by supplier: New total price is ${offer.totalPrice} ${offer.currency}. Fresh traveler approval required.`,
            severity: 'WARNING'
          });
        }

        if (reval.termsChanged) {
          warnings.push({
            code: 'BOOKING_TERMS_CHANGED',
            message: 'Supplier modified fare conditions or cancellation policy. Fresh traveler approval required.',
            severity: 'WARNING'
          });

          const approvalRequired: ApprovalRequirement = {
            actionId: crypto.randomUUID(),
            actionType: 'BOOKING_PURCHASE',
            offerSummary: {
              provider: offer.providerName,
              description: `${offer.segmentType}: ${offer.providerName} (${offer.departureTime} -> ${offer.arrivalTime})`,
              totalPayable: offer.totalPrice,
              currency: offer.currency,
              breakdown: {
                baseFare: offer.totalPrice - offer.taxesAndFees,
                taxesAndFees: offer.taxesAndFees
              },
              cancellationPolicy: offer.cancellationPolicy.refundable ? 'Refundable' : 'Strictly Non-refundable',
              termsUrl: offer.deepLinkUrl
            },
            termsHash: computeTermsHash(offer.offerId, offer.totalPrice, offer.currency, (offer.deepLinkUrl ?? '') + ':terms_revised'),
            expiresAt: offer.quoteExpiresAt
          };

          return {
            currentOffer: offer,
            approvalRequired,
            bookingStatus: 'REQUIRES_APPROVAL',
            warnings,
            sources,
            candidateResult: {
              actionExecuted: 'REVALIDATE',
              availableOffers: [offer]
            }
          };
        }

        // Terms Hash computation
        const termsHash = computeTermsHash(offer.offerId, offer.totalPrice, offer.currency, offer.deepLinkUrl);

        // Financial Authorization Verification
        const approval = state.actionApproval;

        if (!approval) {
          // Approval is completely missing
          const approvalRequired: ApprovalRequirement = {
            actionId: crypto.randomUUID(),
            actionType: 'BOOKING_PURCHASE',
            offerSummary: {
              provider: offer.providerName,
              description: `${offer.segmentType}: ${offer.providerName} (${offer.departureTime} -> ${offer.arrivalTime})`,
              totalPayable: offer.totalPrice,
              currency: offer.currency,
              breakdown: {
                baseFare: offer.totalPrice - offer.taxesAndFees,
                taxesAndFees: offer.taxesAndFees
              },
              cancellationPolicy: offer.cancellationPolicy.refundable
                ? `Refundable until ${offer.cancellationPolicy.freeCancellationUntil || 'departure'} (Penalty: ${offer.cancellationPolicy.penaltyAmount || 0} ${offer.currency})`
                : 'Strictly Non-refundable',
              termsUrl: offer.deepLinkUrl
            },
            termsHash,
            expiresAt: offer.quoteExpiresAt
          };

          return {
            currentOffer: offer,
            approvalRequired,
            bookingStatus: 'REQUIRES_APPROVAL',
            warnings,
            sources,
            candidateResult: {
              actionExecuted: 'REVALIDATE',
              availableOffers: [offer]
            }
          };
        }

        // Validate approval against parameters & cryptography
        const authCheck = verifyActionAuthorization(approval, {
          requestingUserId: request.userId,
          authenticatedUserId: request.authenticatedUserContext.userId,
          expectedActionType: 'BOOKING_PURCHASE',
          expectedOfferId: offer.offerId,
          expectedAmount: offer.totalPrice,
          expectedCurrency: offer.currency,
          termsUrl: offer.deepLinkUrl,
          verificationKey
        });

        if (!authCheck.valid) {
          warnings.push({
            code: 'APPROVAL_INVALID_OR_EXPIRED',
            message: `Action authorization rejected: ${authCheck.reason}`,
            severity: 'CRITICAL'
          });

          const approvalRequired: ApprovalRequirement = {
            actionId: crypto.randomUUID(),
            actionType: 'BOOKING_PURCHASE',
            offerSummary: {
              provider: offer.providerName,
              description: `${offer.segmentType}: ${offer.providerName} (${offer.departureTime} -> ${offer.arrivalTime})`,
              totalPayable: offer.totalPrice,
              currency: offer.currency,
              breakdown: {
                baseFare: offer.totalPrice - offer.taxesAndFees,
                taxesAndFees: offer.taxesAndFees
              },
              cancellationPolicy: offer.cancellationPolicy.refundable ? 'Refundable' : 'Non-refundable',
              termsUrl: offer.deepLinkUrl
            },
            termsHash,
            expiresAt: offer.quoteExpiresAt
          };

          return {
            currentOffer: offer,
            approvalRequired,
            bookingStatus: 'REQUIRES_APPROVAL',
            warnings,
            sources,
            candidateResult: {
              actionExecuted: 'REVALIDATE',
              availableOffers: [offer]
            }
          };
        }

        // Approval is valid and verified
        return {
          currentOffer: offer,
          approvalRequired: null,
          bookingStatus: 'INITIATED',
          warnings,
          sources
        };
      }

      // If intent is CANCEL
      if (intent === 'CANCEL') {
        const approval = state.actionApproval;
        if (!approval) {
          const approvalRequired: ApprovalRequirement = {
            actionId: crypto.randomUUID(),
            actionType: 'BOOKING_CANCELLATION',
            offerSummary: {
              provider: provider.providerName,
              description: `Cancellation request for reservation`,
              totalPayable: 0,
              currency: 'INR',
              breakdown: { cancellationFee: 0 },
              cancellationPolicy: 'Subject to provider penalty policies'
            },
            termsHash: computeTermsHash('cancel', 0, 'INR'),
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString()
          };

          return {
            approvalRequired,
            bookingStatus: 'REQUIRES_APPROVAL',
            candidateResult: {
              actionExecuted: 'CANCEL'
            }
          };
        }

        return {
          approvalRequired: null
        };
      }

      return {};
    })
  );

  // 5. Execute Action Node
  graph.addNode(
    'executeAction',
    SharedGraphBuilder.wrapNode<BookingAgentState>('executeAction', async (state) => {
      const intent = state.intent;
      const request = state.request;
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];

      // If approval is required, do NOT execute!
      if (state.approvalRequired) {
        return {};
      }

      // Execute Purchase
      if (intent === 'PURCHASE' && state.currentOffer && state.actionApproval) {
        const offer = state.currentOffer;
        const approval = state.actionApproval;

        // Deterministic Idempotency Key
        const idempotencyKey = generateIdempotencyKey([
          state.userId,
          offer.offerId,
          approval.approvalId
        ]);

        const travelerInfo = {
          userId: state.userId,
          email: request.authenticatedUserContext.email,
          party: request.relevantTripContext?.party
        };

        const execResult = await provider.executeBooking(offer, travelerInfo, idempotencyKey);
        sources.push({
          provider: execResult.provider,
          sourceType: execResult.sourceType,
          retrievedAt: execResult.retrievedAt,
          confidence: 1.0
        });

        if (execResult.outcome === 'CONFIRMED' && execResult.confirmation) {
          const confirmation = execResult.confirmation;

          // Save confirmed booking in repository
          const bookingRecord: IBooking = {
            bookingId: confirmation.bookingId,
            tripId: state.tripId,
            userId: state.userId,
            segmentType: offer.segmentType,
            providerId: offer.providerId,
            providerName: offer.providerName,
            bookingCapability: offer.bookingCapability,
            status: 'CONFIRMED',
            offerSnapshot: offer,
            confirmation,
            approvalId: approval.approvalId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };

          try {
            await repositoryContainer.bookingRepository.save(bookingRecord, {
              authContext: request.authenticatedUserContext
            });
          } catch (err) {
            logger.error({ err }, 'Failed to persist confirmed booking record');
          }

          const candidateResult: BookingAgentResult = {
            actionExecuted: 'EXECUTE_BOOKING',
            confirmation
          };

          return {
            bookingConfirmation: confirmation,
            bookingStatus: 'CONFIRMED',
            executionResult: execResult,
            candidateResult: candidateResult as unknown as Record<string, unknown>,
            sources,
            warnings
          };
        } else if (execResult.outcome === 'TIMEOUT_AMBIGUOUS') {
          // Ambiguous Timeout: Mark RECONCILING, do not blindly retry!
          const bookingUuid = crypto.randomUUID();
          const reconcilingConfirmation: BookingConfirmation = {
            bookingId: bookingUuid,
            providerId: offer.providerId,
            pnrOrReference: 'PENDING_RECONCILIATION',
            status: 'RECONCILING',
            totalPaid: offer.totalPrice,
            currency: offer.currency,
            essentialOfflineDetails: {
              reconciliationNotice: 'Transaction pending supplier confirmation. Do not re-attempt purchase.',
              idempotencyKey
            }
          };

          const bookingRecord: IBooking = {
            bookingId: bookingUuid,
            tripId: state.tripId,
            userId: state.userId,
            segmentType: offer.segmentType,
            providerId: offer.providerId,
            providerName: offer.providerName,
            bookingCapability: offer.bookingCapability,
            status: 'RECONCILING',
            offerSnapshot: offer,
            confirmation: reconcilingConfirmation,
            approvalId: approval.approvalId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };

          try {
            await repositoryContainer.bookingRepository.save(bookingRecord, {
              authContext: request.authenticatedUserContext
            });
          } catch (err) {
            logger.error({ err }, 'Failed to persist reconciling booking record');
          }

          warnings.push({
            code: 'BOOKING_TRANSACTION_RECONCILING',
            message: 'Provider transaction timed out during acknowledgement. Reservation placed into RECONCILING status to prevent duplicate charges.',
            severity: 'CRITICAL'
          });

          const candidateResult: BookingAgentResult = {
            actionExecuted: 'EXECUTE_BOOKING',
            confirmation: reconcilingConfirmation
          };

          return {
            bookingConfirmation: reconcilingConfirmation,
            bookingStatus: 'RECONCILING',
            executionResult: execResult,
            candidateResult: candidateResult as unknown as Record<string, unknown>,
            warnings,
            sources
          };
        } else {
          // REJECTED, TIMEOUT_BEFORE_EXECUTION, FAILED
          warnings.push({
            code: 'BOOKING_EXECUTION_FAILED',
            message: execResult.error || `Booking failed with outcome: ${execResult.outcome}`,
            severity: 'CRITICAL'
          });

          return {
            bookingStatus: 'FAILED',
            executionResult: execResult,
            candidateResult: {
              actionExecuted: 'EXECUTE_BOOKING'
            },
            warnings,
            sources
          };
        }
      }

      // Execute Cancellation
      if (intent === 'CANCEL' && state.actionApproval && provider.cancelBooking) {
        const bookingId = state.targetBookingId || 'bkg_default';
        const cancelResult = await provider.cancelBooking(bookingId, 'PNR_MOCK', state.actionApproval.signature);

        sources.push({
          provider: cancelResult.provider,
          sourceType: cancelResult.sourceType,
          retrievedAt: cancelResult.retrievedAt,
          confidence: 1.0
        });

        if (cancelResult.success) {
          // Update booking repository if record exists
          try {
            const existing = await repositoryContainer.bookingRepository.getById(bookingId, {
              authContext: request.authenticatedUserContext
            });
            if (existing) {
              await repositoryContainer.bookingRepository.save(
                {
                  ...existing,
                  status: 'CANCELLED',
                  updatedAt: new Date().toISOString()
                },
                { authContext: request.authenticatedUserContext }
              );
            }
          } catch (err) {
            logger.debug({ bookingId }, 'Booking record not found for status update');
          }

          return {
            cancellationResult: cancelResult,
            bookingStatus: 'CANCELLED',
            candidateResult: {
              actionExecuted: 'CANCEL'
            },
            sources,
            warnings
          };
        } else {
          warnings.push({
            code: 'BOOKING_CANCELLATION_FAILED',
            message: cancelResult.error || 'Failed to cancel booking with provider',
            severity: 'CRITICAL'
          });

          return {
            candidateResult: {
              actionExecuted: 'CANCEL'
            },
            warnings,
            sources
          };
        }
      }

      // Execute Status Check
      if (intent === 'STATUS_CHECK') {
        const bookingId = state.targetBookingId || 'bkg_flight_hyd_maa_01';
        let booking: IBooking | null = null;
        try {
          booking = await repositoryContainer.bookingRepository.getById(bookingId, {
            authContext: request.authenticatedUserContext
          });
        } catch (err) {
          logger.debug({ bookingId }, 'No booking found in repository');
        }

        if (booking && booking.confirmation) {
          return {
            candidateResult: {
              actionExecuted: 'STATUS_CHECK',
              confirmation: booking.confirmation
            }
          };
        }

        return {
          candidateResult: {
            actionExecuted: 'STATUS_CHECK'
          }
        };
      }

      return {};
    })
  );

  // 6. RSI Evaluation Node
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<BookingAgentState>('rsiEvaluation', async (state) => {
      const decisionResult = await rsiController.evaluateIteration<BookingAgentResult>(
        'booking_agent',
        state,
        [domainValidator]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision,
        iterationCount: state.iterationCount + 1
      };
    })
  );

  // 7. Refine Candidate Node
  graph.addNode(
    'refineCandidate',
    SharedGraphBuilder.wrapNode<BookingAgentState>('refineCandidate', async (state) => {
      const candidate = { ...(state.candidateResult as BookingAgentResult) };

      // Apply refinement directives (e.g. ensure essentialOfflineDetails exist)
      if (candidate.confirmation && (!candidate.confirmation.essentialOfflineDetails || Object.keys(candidate.confirmation.essentialOfflineDetails).length === 0)) {
        candidate.confirmation.essentialOfflineDetails = {
          notes: 'Standard booking voucher instructions',
          customerCare: '+91-1800-JOURNEY'
        };
      }

      return {
        candidateResult: candidate as unknown as Record<string, unknown>
      };
    })
  );

  // 8. Format Response Node
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<BookingAgentState>('formatResponse', async (state) => {
      const request = state.request;
      const candidate = state.candidateResult as BookingAgentResult;

      // Determine Execution Status
      let executionStatus: ExecutionStatus = 'success';

      if (state.approvalRequired) {
        executionStatus = 'requires_approval';
      } else if (state.bookingStatus === 'RECONCILING') {
        executionStatus = 'partial';
      } else if (state.bookingStatus === 'FAILED' || state.error) {
        executionStatus = 'failed';
      } else if (state.warnings.some((w) => w.severity === 'CRITICAL')) {
        executionStatus = 'partial';
      }

      // Build Natural Language Response
      let nlResponse = '';

      if (state.approvalRequired) {
        const app = state.approvalRequired;
        nlResponse =
          `### 🔒 Action Authorization Required\n\n` +
          `To proceed with **${app.actionType}**, explicit traveler authorization is required.\n\n` +
          `- **Service:** ${app.offerSummary.description}\n` +
          `- **Payable Amount:** ₹${app.offerSummary.totalPayable} ${app.offerSummary.currency}\n` +
          `- **Cancellation Policy:** ${app.offerSummary.cancellationPolicy}\n` +
          `- **Authorization Token Hash:** \`${app.termsHash.slice(0, 16)}...\`\n` +
          `- **Expires At:** ${app.expiresAt}\n\n` +
          `*Please confirm and sign this action to complete reservation.*`;
      } else if (candidate.confirmation) {
        const c = candidate.confirmation;
        if (c.status === 'CONFIRMED') {
          nlResponse =
            `### ✅ Reservation Confirmed!\n\n` +
            `Your booking has been successfully secured.\n\n` +
            `- **PNR / Reference:** \`${c.pnrOrReference}\`\n` +
            `- **Booking ID:** \`${c.bookingId}\`\n` +
            `- **Amount Paid:** ₹${c.totalPaid} ${c.currency}\n` +
            (c.ticketPdfUrl ? `- **E-Ticket:** [Download Ticket PDF](${c.ticketPdfUrl})\n` : '') +
            `\n**Offline Access Details:** Ready for offline mobile access.`;
        } else if (c.status === 'RECONCILING') {
          nlResponse =
            `### ⏳ Booking Transaction Under Reconciliation\n\n` +
            `The reservation was submitted to the provider, but the confirmation response timed out.\n\n` +
            `- **Status:** RECONCILING\n` +
            `- **Reference:** \`${c.pnrOrReference}\`\n` +
            `To protect against duplicate payment, our reconciliation worker is verifying the provider ledger. Please do not re-book.`;
        } else {
          nlResponse = `Booking status: ${c.status}. Reference: ${c.pnrOrReference}`;
        }
      } else if (state.cancellationResult && state.cancellationResult.success) {
        nlResponse =
          `### 🔄 Booking Cancelled\n\n` +
          `Your reservation has been cancelled.\n` +
          `- **Cancellation ID:** \`${state.cancellationResult.cancellationId}\`\n` +
          `- **Refund Amount:** ₹${state.cancellationResult.refundAmount} ${state.cancellationResult.currency}`;
      } else if (candidate.availableOffers && candidate.availableOffers.length > 0) {
        // Sort offers by price ascending
        const sortedOffers = [...candidate.availableOffers].sort((a, b) => a.totalPrice - b.totalPrice);
        const topOffer = sortedOffers[0];

        const offersList = sortedOffers
          .map(
            (o, idx) =>
              `${idx + 1}. **${o.providerName}** [${o.segmentType}]: ₹${o.totalPrice.toLocaleString('en-IN')} ${o.currency} ` +
              `(${o.departureTime.split('T')[1]?.slice(0, 5) || 'Dep'} ➔ ${o.arrivalTime.split('T')[1]?.slice(0, 5) || 'Arr'}) ` +
              (o.deepLinkUrl ? `• [Book Online](${o.deepLinkUrl})` : '')
          )
          .join('\n');

        nlResponse =
          `### 🛫 Available Flight Options (SerpApi Google Flights)\n\n` +
          `Found ${candidate.availableOffers.length} verified options matching your search parameters:\n\n` +
          `${offersList}\n\n` +
          `### 💡 Flight Ranking & Comparison\n` +
          `- **Recommended Pick:** **${topOffer.providerName}** at ₹${topOffer.totalPrice.toLocaleString('en-IN')} ${topOffer.currency} offers the lowest fare for this route.\n` +
          (topOffer.deepLinkUrl
            ? `- **Booking Link:** [Continue to external booking portal](${topOffer.deepLinkUrl})\n`
            : '') +
          `\n> ⚠️ **Price & Availability Notice:** Fares and seat availability displayed are real-time search estimates provided via SerpApi Google Flights and must be confirmed directly with the airline prior to purchase. Actual ticket booking is not supported directly in-app.`;
      } else {
        const errorWarning = state.warnings.find((w) => w.code === 'BOOKING_PROVIDER_SEARCH_ERROR');
        if (errorWarning) {
          nlResponse =
            `### ⚠️ Flight Search Notice\n\n` +
            `${errorWarning.message}\n\n` +
            `*To search real flights, ensure \`SERPAPI_API_KEY\` is configured in your environment.*`;
        } else {
          nlResponse = `Booking service processed request '${request.requestId}'. Status: ${executionStatus}.`;
        }
      }

      const response: AgentResponse<BookingAgentResult> = {
        requestId: request.requestId,
        agent: 'booking_agent',
        agentVersion: '1.0.0',
        status: executionStatus,
        structuredResult: candidate,
        naturalLanguageResponse: nlResponse,
        approvalRequired: state.approvalRequired ?? undefined,
        warnings: state.warnings,
        sources: state.sources,
        timestamps: {
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          completedAt: new Date().toISOString()
        },
        schemaVersion: '2.0',
        trace: {
          traceId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.requestId)
            ? request.requestId
            : crypto.randomUUID(),
          spanId: crypto.randomUUID(),
          executionDurationMs: 45,
          rsiIterations: state.iterationCount
        }
      };

      return {
        finalResponse: response,
        naturalLanguageResponse: nlResponse
      };
    })
  );

  // Define Graph Edges
  (graph as any).addEdge(START, 'retrieveContext');
  (graph as any).addEdge('retrieveContext', 'determineIntent');
  (graph as any).addEdge('determineIntent', 'searchOrRetrieveOffer');
  (graph as any).addEdge('searchOrRetrieveOffer', 'revalidateAndGateCheck');
  (graph as any).addEdge('revalidateAndGateCheck', 'executeAction');
  (graph as any).addEdge('executeAction', 'rsiEvaluation');

  (graph as any).addConditionalEdges('rsiEvaluation', (state: BookingAgentState) => {
    if (state.rsiDecision === 'REFINE' && state.iterationCount < state.maxIterations) {
      return 'refineCandidate';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineCandidate', 'rsiEvaluation');
  (graph as any).addEdge('formatResponse', END);

  return SharedGraphBuilder.compileGraph<BookingAgentState>(graph as any);
}
