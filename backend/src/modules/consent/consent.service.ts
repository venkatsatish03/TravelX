import { AppError } from '../../shared/contracts/errors.js';
import { Consent, type ConsentPurpose, type ConsentScope, type IConsent } from './consent.model.js';
import { CONSENT_PURPOSES, type PutConsentBody } from './consent.schemas.js';
import { now as clockNow } from '../../shared/clock.js';

export const CONSENT_POLICY_VERSION = '2026-11';

export interface ConsentView {
  purpose: ConsentPurpose;
  granted: boolean;
  scope: ConsentScope | null;
  grantedAt: string | null;
  revokedAt: string | null;
  policyVersion: string | null;
}

export interface ConsentMeta {
  ipAddress?: string;
  userAgent?: string;
}

function isGranted(consent: Pick<IConsent, 'revokedAt'> | null | undefined): boolean {
  return Boolean(consent) && !consent?.revokedAt;
}

function consentView(purpose: ConsentPurpose, consent: IConsent | null | undefined): ConsentView {
  const granted = isGranted(consent);
  return {
    purpose,
    granted,
    scope: consent ? consent.scope : null,
    grantedAt: consent?.grantedAt?.toISOString() ?? null,
    revokedAt: consent?.revokedAt?.toISOString() ?? null,
    policyVersion: consent?.policyVersion ?? null,
  };
}

export async function listConsents(userId: string): Promise<ConsentView[]> {
  const rows = await Consent.find({ userId }).exec();
  const byPurpose = new Map(rows.map((c) => [c.purpose, c]));
  return CONSENT_PURPOSES.map((purpose) => consentView(purpose, byPurpose.get(purpose)));
}

export async function setConsent(userId: string, purpose: ConsentPurpose, body: PutConsentBody, meta: ConsentMeta = {}): Promise<ConsentView> {
  if (!body.granted) {
    const revoked = await Consent.findOneAndUpdate(
      { userId, purpose, revokedAt: null },
      { $set: { revokedAt: clockNow() } },
      { returnDocument: 'after' },
    ).exec();
    return consentView(purpose, revoked ?? (await Consent.findOne({ userId, purpose }).exec()));
  }
  const existing = await Consent.findOne({ userId, purpose }).exec();
  if (existing && isGranted(existing) && existing.scope === body.scope && existing.policyVersion === CONSENT_POLICY_VERSION) {
    return consentView(purpose, existing);
  }
  const granted = await Consent.findOneAndUpdate(
    { userId, purpose },
    { $set: { scope: body.scope, grantedAt: clockNow(), revokedAt: null, policyVersion: CONSENT_POLICY_VERSION, ...meta } },
    { upsert: true, returnDocument: 'after' },
  ).exec();
  return consentView(purpose, granted);
}

export async function hasConsent(userId: string, purpose: ConsentPurpose): Promise<boolean> {
  return Boolean(await Consent.exists({ userId, purpose, revokedAt: null }).exec());
}

export async function assertConsent(userId: string, purpose: ConsentPurpose): Promise<void> {
  if (!(await hasConsent(userId, purpose))) throw new AppError('CONSENT_REQUIRED', `Consent '${purpose}' is required`, { purpose });
}
