import { Schema, model, type Document } from 'mongoose';

export interface IProviderCache extends Document {
  key: string;
  provider: string;
  value: unknown;
  createdAt: Date;
  expiresAt: Date;
}

const ProviderCacheSchema = new Schema<IProviderCache>(
  {
    key: { type: String, required: true },
    provider: { type: String, required: true },
    value: { type: Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true, default: () => new Date() },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'providerCache', minimize: false },
);

ProviderCacheSchema.index({ key: 1 }, { unique: true });
ProviderCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ProviderCache = model<IProviderCache>('ProviderCache', ProviderCacheSchema);
