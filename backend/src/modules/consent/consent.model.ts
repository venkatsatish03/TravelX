import { Schema, model, type Document, type Types } from 'mongoose';
import { now as clockNow } from '../../shared/clock.js';

export type ConsentPurpose =
  | 'ai_planning'
  | 'provider_data_sharing'
  | 'location_tracking'
  | 'marketing_comms'
  | 'analytics'
  | 'family_sharing'
  | 'sms_alerts'
  | 'publication';

export type ConsentScope =
  | 'full'
  | 'read_only'
  | 'anonymised';

export interface IConsent extends Document {
  userId:      Types.ObjectId;
  purpose:     ConsentPurpose;
  scope:       ConsentScope;
  grantedAt:   Date;
  revokedAt?:  Date;
  policyVersion: string;
  ipAddress?:  string;
  userAgent?:  string;
  createdAt:   Date;
  updatedAt:   Date;
}

const ConsentSchema = new Schema<IConsent>(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    purpose: {
      type:     String,
      required: true,
      enum:     [
        'ai_planning',
        'provider_data_sharing',
        'location_tracking',
        'marketing_comms',
        'analytics',
        'family_sharing',
        'sms_alerts',
        'publication',
      ] satisfies ConsentPurpose[],
    },
    scope: {
      type:     String,
      required: true,
      enum:     ['full', 'read_only', 'anonymised'] satisfies ConsentScope[],
      default:  'full',
    },
    grantedAt: {
      type:     Date,
      required: true,
      default:  () => clockNow(),
    },
    revokedAt: { type: Date, default: null },
    policyVersion: {
      type:     String,
      required: true,
    },
    ipAddress: { type: String },
    userAgent: { type: String },
  },
  {
    timestamps: true,
    collection: 'consents',
  },
);

ConsentSchema.index({ userId: 1, purpose: 1 }, { unique: true });

export const Consent = model<IConsent>('Consent', ConsentSchema);

