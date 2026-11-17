import mongoose, { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { currentTime } from '../../shared/clock.js';

export const SIGNAL_KINDS = ['delay', 'cancel', 'running_late', 'weather'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const SIGNAL_SOURCES = ['checkin', 'location', 'live_status', 'simulated'] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

/**
 * What processing a signal led to. 'healing' while the heal run is going, then 'healed' or 'heal_failed'.
 * 'ignored' when the stage is gone, done or taken another way; 'expired' when it waited too long behind a busy journey.
 */
export const SIGNAL_OUTCOMES = ['minor', 'healing', 'healed', 'heal_failed', 'ignored', 'expired'] as const;
export type SignalOutcome = (typeof SIGNAL_OUTCOMES)[number];

export interface ITripSignal extends Document {
  tripId:      Types.ObjectId;
  stageId:     string;
  kind:        SignalKind;
  minutes?:    number | null;
  source:      SignalSource;
  /** The traveller whose check-in or location raised it, if any. */
  userId?:     Types.ObjectId | null;
  /** The journey version the signal was raised against. */
  version:     number;
  detectedAt:  Date;
  /** Set while one process works on it, so the watcher and an immediate run don't both handle it. */
  claimedAt?:  Date | null;
  handledAt?:  Date | null;
  outcome?:    SignalOutcome | null;
  /** The warning or heal summary shown to the traveller. */
  message?:    string | null;
  executionId?: Types.ObjectId | null;
  createdAt:   Date;
  updatedAt:   Date;
}

const TripSignalSchema = new Schema<ITripSignal>(
  {
    tripId:      { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    stageId:     { type: String, required: true },
    kind:        { type: String, enum: SIGNAL_KINDS, required: true },
    minutes:     { type: Number, min: 0, default: null },
    source:      { type: String, enum: SIGNAL_SOURCES, required: true },
    userId:      { type: Schema.Types.ObjectId, ref: 'User', default: null },
    version:     { type: Number, required: true },
    detectedAt:  { type: Date, required: true },
    claimedAt:   { type: Date, default: null },
    handledAt:   { type: Date, default: null },
    outcome:     { type: String, enum: [...SIGNAL_OUTCOMES, null], default: null },
    message:     { type: String, default: null },
    executionId: { type: Schema.Types.ObjectId, ref: 'AgentExecution', default: null },
  },
  { timestamps: { currentTime }, collection: 'tripSignals' },
);

TripSignalSchema.index({ tripId: 1, stageId: 1, kind: 1, detectedAt: -1 });
TripSignalSchema.index({ handledAt: 1, detectedAt: 1 });

// Reused if already compiled: tests that reset modules load this file again.
export const TripSignal = (mongoose.models['TripSignal'] as Model<ITripSignal> | undefined) ?? model<ITripSignal>('TripSignal', TripSignalSchema);
