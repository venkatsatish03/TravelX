import { Schema, model, type Document } from 'mongoose';

export interface IProviderQuota extends Document {
  provider: string;
  month: string;
  used: number;
}

const ProviderQuotaSchema = new Schema<IProviderQuota>(
  {
    provider: { type: String, required: true },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    used: { type: Number, required: true, default: 0, min: 0 },
  },
  { collection: 'providerQuota', timestamps: true },
);

ProviderQuotaSchema.index({ provider: 1, month: 1 }, { unique: true });

export const ProviderQuota = model<IProviderQuota>('ProviderQuota', ProviderQuotaSchema);
