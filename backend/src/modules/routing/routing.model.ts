import { Schema, model, type Document, type Types } from 'mongoose';
import { now as clockNow } from '../../shared/clock.js';

export type TransportMode =
  | 'flight'
  | 'train'
  | 'bus'
  | 'taxi'
  | 'car_rental'
  | 'ferry'
  | 'walk'
  | 'cab'
  | 'auto'
  | 'metro'
  | 'subway'
  | 'tram'
  | 'other';

export type ValueState = 'estimate' | 'quote' | 'confirmed' | 'unknown';

export interface IGeoPoint {
  type:        'Point';
  coordinates: [number, number];
}

export interface IFare {
  base:       number;
  taxes:      number;
  total:      number;
  currency:   string;
  perPerson:  boolean;
}

export interface IRouteLeg extends Document {
  tripId:      Types.ObjectId;
  planId:      string;
  mode:        TransportMode;
  provider:    string;
  originName:  string;
  destName:    string;
  depart:      Date;
  arrive:      Date;
  durationMin: number;
  geometry:    IGeoPoint;
  fare:        IFare;
  valueState:  ValueState;
  source:      string;
  externalRef?: string;
  retrievedAt: Date;
  createdAt:   Date;
  updatedAt:   Date;
}

const GeoPointSchema = new Schema<IGeoPoint>(
  {
    type:        { type: String, enum: ['Point'], required: true, default: 'Point' },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

const FareSchema = new Schema<IFare>(
  {
    base:      { type: Number, required: true, min: 0 },
    taxes:     { type: Number, required: true, min: 0 },
    total:     { type: Number, required: true, min: 0 },
    currency:  { type: String, default: 'INR', uppercase: true, maxlength: 3 },
    perPerson: { type: Boolean, default: true },
  },
  { _id: false },
);

const RouteLegSchema = new Schema<IRouteLeg>(
  {
    tripId: {
      type:     Schema.Types.ObjectId,
      ref:      'Trip',
      required: true,
    },
    planId: {
      type:     String,
      required: true,
    },
    mode: {
      type:     String,
      required: true,
      enum:     [
        'flight', 'train', 'bus', 'taxi', 'car_rental',
        'ferry', 'walk', 'subway', 'tram', 'other', 'cab', 'auto', 'metro',
      ] satisfies TransportMode[],
    },
    provider:    { type: String, required: true },
    originName:  { type: String, required: true },
    destName:    { type: String, required: true },
    depart:      { type: Date,   required: true },
    arrive:      { type: Date,   required: true },
    durationMin: { type: Number, min: 0 },
    geometry: {
      type:     GeoPointSchema,
      required: true,
    },
    fare: {
      type:     FareSchema,
      required: true,
    },
    valueState: {
      type:    String,
      enum:    ['estimate', 'quote', 'confirmed', 'unknown'] satisfies ValueState[],
      default: 'estimate',
    },
    source:      { type: String, required: true },
    externalRef: { type: String },
    retrievedAt: { type: Date, default: () => clockNow() },
  },
  {
    timestamps: true,
    collection: 'routeLegs',
  },
);

RouteLegSchema.index({ tripId: 1 });
RouteLegSchema.index({ tripId: 1, planId: 1 });

RouteLegSchema.index({ geometry: '2dsphere' });

export const RouteLeg = model<IRouteLeg>('RouteLeg', RouteLegSchema);

