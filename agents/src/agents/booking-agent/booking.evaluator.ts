import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { BookingAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { verifyActionAuthorization } from '../../shared/utils/crypto.js';
import { env } from '../../config/env.js';

export class BookingDomainValidator implements DomainValidator<BookingAgentResult> {
  public readonly validatorName = 'BookingDomainValidator';
  private verificationKey: string;

  constructor(verificationKey?: string) {
    this.verificationKey = verificationKey ?? env.JWT_SECRET;
  }

  public async validate(
    candidate: BookingAgentResult,
    request: AgentRequest
  ): Promise<IDeficiency[]> {
    const deficiencies: IDeficiency[] = [];

    // 1. Invariant 1: Financial Authorization Safety Gate
    if (candidate.actionExecuted === 'EXECUTE_BOOKING' && candidate.confirmation) {
      const confirmation = candidate.confirmation;

      // When confirmation status is CONFIRMED, an explicit valid approval MUST exist
      if (confirmation.status === 'CONFIRMED') {
        const purchaseApprovals = (request.explicitActionApprovals ?? []).filter(
          (a) => a.actionType === 'BOOKING_PURCHASE'
        );

        if (purchaseApprovals.length === 0) {
          deficiencies.push({
            category: 'CONSTRAINT',
            description: 'UNAUTHORIZED FINANCIAL TRANSACTION: Booking executed with status CONFIRMED without required explicit ActionApproval of type BOOKING_PURCHASE.',
            fieldPath: 'confirmation.status',
            severity: 'BLOCKING'
          });
        } else {
          // Verify approval validity against verification key
          const approval = purchaseApprovals[0]!;
          const authCheck = verifyActionAuthorization(approval, {
            requestingUserId: request.userId,
            authenticatedUserId: request.authenticatedUserContext.userId,
            expectedActionType: 'BOOKING_PURCHASE',
            expectedOfferId: approval.offerId,
            expectedAmount: confirmation.totalPaid,
            expectedCurrency: confirmation.currency,
            verificationKey: this.verificationKey
          });

          if (!authCheck.valid) {
            deficiencies.push({
              category: 'CONSTRAINT',
              description: `INVALID FINANCIAL APPROVAL: Action approval failed cryptographic or parameter verification: ${authCheck.reason}`,
              fieldPath: 'explicitActionApprovals[0]',
              severity: 'BLOCKING'
            });
          }
        }
      }
    }

    // 2. Invariant 2: Cancellation Authorization Safety Gate
    if (candidate.actionExecuted === 'CANCEL') {
      const cancelApprovals = (request.explicitActionApprovals ?? []).filter(
        (a) => a.actionType === 'BOOKING_CANCELLATION'
      );

      if (cancelApprovals.length === 0) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: 'UNAUTHORIZED CANCELLATION: Booking cancellation executed without explicit ActionApproval of type BOOKING_CANCELLATION.',
          fieldPath: 'actionExecuted',
          severity: 'BLOCKING'
        });
      }
    }

    // 3. Invariant 3: No Raw Credit Card or Plain Payment Credentials Stored or Leaked
    const serializedCandidate = JSON.stringify(candidate);
    const cardPanRegex = /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12})\b/;
    const cvvRegex = /"(?:cvv|cvc|securityCode|cardVerification)"\s*:\s*"?\d{3,4}"?/i;

    if (cardPanRegex.test(serializedCandidate)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'PCI-DSS VIOLATION: Plain primary account number (PAN) detected in booking result structure.',
        fieldPath: 'confirmation',
        severity: 'BLOCKING'
      });
    }

    if (cvvRegex.test(serializedCandidate)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'PCI-DSS VIOLATION: Card verification code (CVV/CVC) detected in booking result structure.',
        fieldPath: 'confirmation',
        severity: 'BLOCKING'
      });
    }

    // 4. Invariant 4: Confirmation Structure & Offline Integrity
    if (candidate.confirmation) {
      const c = candidate.confirmation;
      if (!c.pnrOrReference || c.pnrOrReference.trim().length === 0) {
        deficiencies.push({
          category: 'FACTUAL',
          description: 'PNR or supplier booking reference is empty in confirmation.',
          fieldPath: 'confirmation.pnrOrReference',
          severity: 'BLOCKING'
        });
      }

      if (!c.essentialOfflineDetails || Object.keys(c.essentialOfflineDetails).length === 0) {
        deficiencies.push({
          category: 'FACTUAL',
          description: 'Essential offline details are missing; traveler cannot verify reservation when offline.',
          fieldPath: 'confirmation.essentialOfflineDetails',
          severity: 'WARNING'
        });
      }

      if (c.totalPaid < 0) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Total paid amount cannot be negative (${c.totalPaid}).`,
          fieldPath: 'confirmation.totalPaid',
          severity: 'BLOCKING'
        });
      }
    }

    // 5. Invariant 5: Offer Consistency
    if (candidate.availableOffers) {
      for (let i = 0; i < candidate.availableOffers.length; i++) {
        const offer = candidate.availableOffers[i]!;
        if (offer.totalPrice <= 0) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `Offer '${offer.offerId}' has non-positive price (${offer.totalPrice} ${offer.currency}).`,
            fieldPath: `availableOffers[${i}].totalPrice`,
            severity: 'WARNING'
          });
        }
        if (offer.taxesAndFees > offer.totalPrice) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `Offer '${offer.offerId}' taxes and fees (${offer.taxesAndFees}) exceed total price (${offer.totalPrice}).`,
            fieldPath: `availableOffers[${i}].taxesAndFees`,
            severity: 'WARNING'
          });
        }
      }
    }

    // 6. Invariant 6: External Handoff Guidance
    if (candidate.handoffGuidance) {
      const h = candidate.handoffGuidance;
      if (!h.deepLink || !h.deepLink.startsWith('http')) {
        deficiencies.push({
          category: 'FACTUAL',
          description: 'External handoff guidance lacks a valid deep link URL.',
          fieldPath: 'handoffGuidance.deepLink',
          severity: 'BLOCKING'
        });
      }
      if (!h.disclaimer || h.disclaimer.trim().length === 0) {
        deficiencies.push({
          category: 'FACTUAL',
          description: 'External handoff guidance must include clear third-party booking disclaimers.',
          fieldPath: 'handoffGuidance.disclaimer',
          severity: 'WARNING'
        });
      }
    }

    return deficiencies;
  }
}

