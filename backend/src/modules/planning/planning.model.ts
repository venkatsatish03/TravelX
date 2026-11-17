import { Schema, model, type Document, type Types } from 'mongoose';
import { now as clockNow } from '../../shared/clock.js';

export interface IItinerarySnapshot {
  days:  Array<{
    date:       Date;
    activities: string[];
  }>;
  notes: string;
  snapshotAt: Date;
}

/** @deprecated JourneyVersion replaces TripVersion. */
export interface ITripVersion extends Document {
  tripId:          Types.ObjectId;
  version:         number;
  tripPlans:       Record<string, unknown>;
  selectedPlanId:  string | null;
  selections:      Map<string, number>;
  warnings:        string[];
  itinerary?:      IItinerarySnapshot;
  changeLog?:      string;
  createdBy:       Types.ObjectId;
  createdAt:       Date;
  updatedAt:       Date;
}

const DaySchema = new Schema(
  {
    date:       { type: Date,     required: true },
    activities: { type: [String], default: [] },
  },
  { _id: false },
);

const ItinerarySnapshotSchema = new Schema<IItinerarySnapshot>(
  {
    days:       { type: [DaySchema], default: [] },
    notes:      { type: String, default: '' },
    snapshotAt: { type: Date,   default: () => clockNow() },
  },
  { _id: false },
);

const TripVersionSchema = new Schema<ITripVersion>(
  {
    tripId: {
      type:     Schema.Types.ObjectId,
      ref:      'Trip',
      required: true,
    },
    version: {
      type:     Number,
      required: true,
      min:      1,
    },
    tripPlans:      { type: Schema.Types.Mixed, required: true },
    selectedPlanId: { type: String, default: null },
    selections:     { type: Map, of: Number, default: {} },
    warnings:       { type: [String], default: [] },
    itinerary:      { type: ItinerarySnapshotSchema },
    changeLog:      { type: String },
    createdBy: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'tripVersions',
    minimize:   false,
  },
);

TripVersionSchema.index({ tripId: 1, version: 1 }, { unique: true });

/** @deprecated JourneyVersion replaces TripVersion. */
export const TripVersion = model<ITripVersion>('TripVersion', TripVersionSchema);
