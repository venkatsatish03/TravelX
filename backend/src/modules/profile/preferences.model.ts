import { Schema, model, type Document, type Types } from 'mongoose';
import { BUDGET_STYLES, DIETS, INTERESTS, PACES, STAYS, TRAIN_CLASSES, TRANSPORT_MODES, TRAVELS_WITH, type Preferences } from '../../shared/contracts/preferences.js';

export interface IUserPreferences extends Document, Preferences {
  userId: Types.ObjectId;
  source: 'user';
  createdAt: Date;
  updatedAt: Date;
}

const TransportSchema = new Schema(
  {
    preferred: { type: [String], enum: TRANSPORT_MODES, default: undefined },
    avoid: { type: [String], enum: TRANSPORT_MODES, default: undefined },
  },
  { _id: false },
);

const ResolvedFromSchema = new Schema(
  {
    input: { type: String, required: true },
    city: { type: String, required: true },
    reason: { type: String, required: true, enum: ['region_hub', 'city', 'region_town'] },
  },
  { _id: false },
);

const HomeCitySchema = new Schema(
  {
    name: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    city: { type: String },
    label: { type: String },
    resolvedFrom: { type: ResolvedFromSchema, default: undefined },
  },
  { _id: false },
);

const UserPreferencesSchema = new Schema<IUserPreferences>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    source: { type: String, required: true, enum: ['user'], default: 'user' },
    interests: { type: [String], enum: INTERESTS, default: undefined },
    transport: { type: TransportSchema, default: undefined },
    trainClass: { type: String, enum: TRAIN_CLASSES },
    budgetStyle: { type: String, enum: BUDGET_STYLES },
    pace: { type: String, enum: PACES },
    travelsWith: { type: [String], enum: TRAVELS_WITH, default: undefined },
    diet: { type: String, enum: DIETS },
    stay: { type: [String], enum: STAYS, default: undefined },
    homeCity: { type: HomeCitySchema, default: undefined },
  },
  { timestamps: true, collection: 'userPreferences' },
);

UserPreferencesSchema.index({ userId: 1 }, { unique: true });

export const UserPreferences = model<IUserPreferences>('UserPreferences', UserPreferencesSchema);
