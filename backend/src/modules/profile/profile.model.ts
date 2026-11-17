import { Schema, model, type Document, type Types } from 'mongoose';

export type PreferenceKind = 'explicit' | 'inferred' | 'temporary';

export type PreferenceSource =
  | 'user_input'
  | 'ai_inference'
  | 'booking_history'
  | 'third_party_import'
  | 'default';

export interface IPreference extends Document {
  userId:    Types.ObjectId;
  key:       string;
  value:     unknown;
  kind:      PreferenceKind;
  source:    PreferenceSource;
  expiresAt?: Date;
  confidence?: number;
  createdAt: Date;
  updatedAt: Date;
}

const PreferenceSchema = new Schema<IPreference>(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    key: {
      type:     String,
      required: true,
      trim:     true,
      maxlength: 128,
    },
    value: {
      type:     Schema.Types.Mixed,
      required: true,
    },
    kind: {
      type:     String,
      required: true,
      enum:     ['explicit', 'inferred', 'temporary'] satisfies PreferenceKind[],
    },
    source: {
      type:     String,
      required: true,
      enum:     [
        'user_input',
        'ai_inference',
        'booking_history',
        'third_party_import',
        'default',
      ] satisfies PreferenceSource[],
    },
    expiresAt:  { type: Date, default: null },
    confidence: { type: Number, min: 0, max: 1 },
  },
  {
    timestamps: true,
    collection: 'preferences',
  },
);

PreferenceSchema.index({ userId: 1 });

PreferenceSchema.index({ userId: 1, key: 1 }, { unique: true });

PreferenceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, sparse: true });

export const Preference = model<IPreference>('Preference', PreferenceSchema);

