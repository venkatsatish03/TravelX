import crypto from 'crypto';
import { ActionApproval } from '../contracts/agent-request.schema.js';

export function sha256(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateIdempotencyKey(parts: string[]): string {
  return sha256(parts.join(':'));
}

export function computeTermsHash(offerId: string, totalPrice: number, currency: string, termsUrl?: string): string {
  return sha256(`${offerId}|${totalPrice.toFixed(2)}|${currency}|${termsUrl ?? ''}`);
}

/**
 * Creates an HMAC-SHA256 signature binding the termsHash, offerId, amount, and expiry.
 */
export function createApprovalSignature(
  approval: Omit<ActionApproval, 'signature' | 'approvalId' | 'approvedAt'>,
  signingKey: string
): string {
  const payload = `${approval.actionType}|${approval.offerId}|${approval.amount.toFixed(2)}|${approval.currency}|${approval.termsHash}|${approval.expiresAt}`;
  return crypto.createHmac('sha256', signingKey).update(payload).digest('hex');
}

/**
 * Verifies that the ActionApproval signature matches the payload and has not expired.
 */
export function verifyApprovalSignature(
  approval: ActionApproval,
  verificationKey: string
): { valid: boolean; reason?: string } {
  // 1. Expiration check
  const now = new Date();
  const expiresAt = new Date(approval.expiresAt);
  if (now > expiresAt) {
    return { valid: false, reason: `Approval expired at ${approval.expiresAt}` };
  }

  // 2. Cryptographic signature check
  const expectedSignature = createApprovalSignature(approval, verificationKey);
  const signatureBuffer = Buffer.from(approval.signature, 'hex');
  const expectedBuffer = Buffer.from(expectedSignature, 'hex');

  if (signatureBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
    return { valid: false, reason: 'Cryptographic signature mismatch: terms or approval parameters were altered' };
  }

  return { valid: true };
}

export interface ActionAuthorizationContext {
  requestingUserId: string;
  authenticatedUserId: string;
  expectedActionType: string;
  expectedOfferId: string;
  expectedAmount: number;
  expectedCurrency: string;
  termsUrl?: string;
  verificationKey: string;
}

/**
 * End-to-end action authorization verification ensuring caller congruence,
 * offer parameters fidelity, terms integrity, and cryptographic HMAC validity.
 */
export function verifyActionAuthorization(
  approval: ActionApproval,
  context: ActionAuthorizationContext
): { valid: boolean; reason?: string } {
  // 1. Authenticated caller matches requesting user
  if (context.requestingUserId !== context.authenticatedUserId) {
    return {
      valid: false,
      reason: `User mismatch: authenticated user '${context.authenticatedUserId}' does not match requesting user '${context.requestingUserId}'`
    };
  }

  // 2. Action type matches
  if (approval.actionType !== context.expectedActionType) {
    return {
      valid: false,
      reason: `Action type mismatch: approved '${approval.actionType}' but execution requires '${context.expectedActionType}'`
    };
  }

  // 3. Offer ID matches
  if (approval.offerId !== context.expectedOfferId) {
    return {
      valid: false,
      reason: `Offer ID mismatch: approved '${approval.offerId}' but target offer is '${context.expectedOfferId}'`
    };
  }

  // 4. Amount matches (within rounding precision)
  if (Math.abs(approval.amount - context.expectedAmount) > 0.001) {
    return {
      valid: false,
      reason: `Amount mismatch: approved ${approval.amount} but target price is ${context.expectedAmount}`
    };
  }

  // 5. Currency matches
  if (approval.currency.toUpperCase() !== context.expectedCurrency.toUpperCase()) {
    return {
      valid: false,
      reason: `Currency mismatch: approved '${approval.currency}' but target currency is '${context.expectedCurrency}'`
    };
  }

  // 6. Verify terms hash if termsUrl is provided
  if (context.termsUrl !== undefined) {
    const computedHash = computeTermsHash(
      context.expectedOfferId,
      context.expectedAmount,
      context.expectedCurrency,
      context.termsUrl
    );
    if (computedHash !== approval.termsHash) {
      return {
        valid: false,
        reason: 'Terms hash mismatch: terms and conditions have changed since approval was granted'
      };
    }
  }

  // 7. Verify cryptographic signature & expiration
  return verifyApprovalSignature(approval, context.verificationKey);
}

