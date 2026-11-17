import { Schema, model, type Document, type Types } from 'mongoose';
import { currentTime } from '../../shared/clock.js';
import { StageStatus } from '../../shared/contracts/journey.js';

export const JOURNEY_REASONS = ['plan', 'alternative', 'remove', 'undo', 'auto_heal'] as const;
export type JourneyReason = (typeof JOURNEY_REASONS)[number];

export const STAGE_STATUSES = StageStatus.options;
export type { StageStatus };
/** Statuses a traveller can set. 'planned' is the default and can't be set back. */
export const SETTABLE_STAGE_STATUSES = ['on_board', 'done', 'took_other'] as const;
export type SettableStageStatus = (typeof SETTABLE_STAGE_STATUSES)[number];
/** Replans must bring these stages back unchanged, as they do events. */
export const HELD_STATUSES: readonly StageStatus[] = ['on_board', 'done'];

export interface IStageStatus {
  stageId:   string;
  status:    SettableStageStatus;
  updatedAt: Date;
  updatedBy: Types.ObjectId;
}

export interface IStageStatusChange extends IStageStatus {
  version: number;
}

export interface IJourneyVersion extends Document {
  tripId:              Types.ObjectId;
  version:             number;
  journey:             Record<string, unknown>;
  createdBy:           Types.ObjectId;
  reason:              JourneyReason;
  changedFromStageId?: string | null;
  /** For reason 'undo': the version whose content this one restored, so the next undo steps back from there. */
  restoredFrom?:       number | null;
  /** For reason 'auto_heal': one line for the traveller on what changed and why. */
  healSummary?:        string | null;
  /** Live status per stage on this version. Carried to the next version for stages that keep their id. */
  stageStatus:         IStageStatus[];
  statusHistory:       IStageStatusChange[];
  createdAt:           Date;
}

const StageStatusSchema = new Schema<IStageStatus>(
  {
    stageId:   { type: String, required: true },
    status:    { type: String, enum: SETTABLE_STAGE_STATUSES, required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { _id: false },
);

const StageStatusChangeSchema = new Schema<IStageStatusChange>(
  {
    stageId:   { type: String, required: true },
    status:    { type: String, enum: SETTABLE_STAGE_STATUSES, required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version:   { type: Number, required: true },
  },
  { _id: false },
);

const JourneyVersionSchema = new Schema<IJourneyVersion>(
  {
    tripId:             { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    version:            { type: Number, required: true, min: 1 },
    journey:            { type: Schema.Types.Mixed, required: true },
    createdBy:          { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason:             { type: String, enum: JOURNEY_REASONS, required: true },
    changedFromStageId: { type: String, default: null },
    restoredFrom:       { type: Number, default: null },
    healSummary:        { type: String, default: null },
    stageStatus:        { type: [StageStatusSchema], default: [] },
    statusHistory:      { type: [StageStatusChangeSchema], default: [] },
  },
  {
    timestamps: { createdAt: true, updatedAt: false, currentTime },
    collection: 'journeyVersions',
    minimize:   false,
  },
);

JourneyVersionSchema.index({ tripId: 1, version: 1 }, { unique: true });

export const JourneyVersion = model<IJourneyVersion>('JourneyVersion', JourneyVersionSchema);
