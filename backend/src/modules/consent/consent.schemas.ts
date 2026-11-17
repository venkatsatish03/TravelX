import { z } from 'zod';

export const CONSENT_PURPOSES = [
  'ai_planning',
  'provider_data_sharing',
  'location_tracking',
  'marketing_comms',
  'analytics',
  'family_sharing',
  'sms_alerts',
  'publication',
] as const;

export const CONSENT_SCOPES = ['full', 'read_only', 'anonymised'] as const;

export const ConsentPurposeSchema = z.enum(CONSENT_PURPOSES);

export const ConsentParams = z.object({ purpose: ConsentPurposeSchema });

export const PutConsentBody = z.object({
  granted: z.boolean(),
  scope: z.enum(CONSENT_SCOPES).default('full'),
});
export type PutConsentBody = z.infer<typeof PutConsentBody>;
