import { Schema, model, type Document, type Types } from 'mongoose';
import { now as clockNow } from '../../shared/clock.js';

export type TripStatus =
  | 'draft'
  | 'planning'
  | 'confirmed'
  | 'active'
  | 'completed'
  | 'cancelled'
  | 'archived';

export type TripPurpose =
  | 'leisure'
  | 'business'
  | 'family'
  | 'honeymoon'
  | 'adventure'
  | 'medical'
  | 'other';

export type TripKind = 'time_critical' | 'leisure';

export interface ITripPlace {
  label:    string;
  name:     string;
  formatted: string;
  lat:      number;
  lng:      number;
  city:     string;
  district?: string;
  state:    string;
  placeId:  string;
}

export interface IParticipant {
  userId:    Types.ObjectId;
  role:      'owner' | 'co-planner' | 'traveler' | 'viewer';
  needs:     string[];
  joinedAt:  Date;
  inviteStatus: 'pending' | 'accepted' | 'declined';
}

export interface ITripEvent {
  id:        string;
  label:     string;
  at:        Date;
  place:     { name: string; lat: number; lng: number };
  placeText: string;
}

/** @deprecated Use ITripEvent; kept in step with events for older readers. */
export interface ICriticalEvent {
  label:    string;
  date:     Date;
  location?: string;
  mustArriveBefore?: Date;
}

export interface ICompletedDestination {
  name: string;
  lat:  number;
  lng:  number;
}

export interface IClonedFrom {
  communityTripId: Types.ObjectId;
  version:         number;
  authorId:        Types.ObjectId;
}

export interface ITrip extends Document {
  slug?:          string;
  ownerId:        Types.ObjectId;
  participants:   IParticipant[];
  travellers:     number;
  purpose:        TripPurpose;
  kind:           TripKind;
  title:          string;
  origin:         ITripPlace;
  destinations:   ITripPlace[];
  startDate:      Date;
  endDate:        Date;
  events:         ITripEvent[];
  criticalEvents: ICriticalEvent[];
  minBufferMin:   number;
  status:         TripStatus;
  currentVersion: number;
  currentJourneyVersion: number;
  tags:           string[];
  currency:       string;
  budgetPerPerson?: number;
  clonedFrom?:    IClonedFrom | null;
  sourceItinerary?: unknown;
  cloneKey?:      string | null;
  /** Set when a traveller marks the trip finished; undone within 24 h. */
  completedAt?:   Date | null;
  completedBy?:   Types.ObjectId | null;
  /** The status before completion, restored by undo. */
  statusBeforeComplete?: TripStatus | null;
  /** Main destination cities of a finished trip, for the travel map. */
  completedDestinations: ICompletedDestination[];
  /** Soft delete: hidden from every query, purged after 30 days. */
  deletedAt?:     Date | null;
  createdAt:      Date;
  updatedAt:      Date;
}

const TripPlaceSchema = new Schema<ITripPlace>(
  {
    label:     { type: String, required: true, trim: true },
    name:      { type: String, required: true },
    formatted: { type: String, required: true },
    lat:       { type: Number, required: true, min: -90, max: 90 },
    lng:       { type: Number, required: true, min: -180, max: 180 },
    city:      { type: String, required: true },
    district:  { type: String },
    state:     { type: String, default: '' },
    placeId:   { type: String, required: true },
  },
  { _id: false },
);

const ParticipantSchema = new Schema<IParticipant>(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    role: {
      type:    String,
      enum:    ['owner', 'co-planner', 'traveler', 'viewer'],
      default: 'traveler',
    },
    needs:  { type: [String], default: [] },
    joinedAt: { type: Date, default: () => clockNow() },
    inviteStatus: {
      type:    String,
      enum:    ['pending', 'accepted', 'declined'],
      default: 'accepted',
    },
  },
  { _id: false },
);

const CriticalEventSchema = new Schema<ICriticalEvent>(
  {
    label:            { type: String, required: true },
    date:             { type: Date, required: true },
    location:         { type: String },
    mustArriveBefore: { type: Date },
  },
  { _id: false },
);

const TripEventSchema = new Schema<ITripEvent>(
  {
    id:    { type: String, required: true },
    label: { type: String, required: true, trim: true },
    at:    { type: Date, required: true },
    place: {
      type: new Schema(
        {
          name: { type: String, required: true },
          lat:  { type: Number, required: true, min: -90, max: 90 },
          lng:  { type: Number, required: true, min: -180, max: 180 },
        },
        { _id: false },
      ),
      required: true,
    },
    placeText: { type: String, required: true },
  },
  { _id: false },
);

const TripSchema = new Schema<ITrip>(
  {
    slug: { type: String, lowercase: true, trim: true },
    ownerId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    participants: {
      type:    [ParticipantSchema],
      default: [],
    },
    travellers: { type: Number, required: true, min: 1, max: 12, default: 1 },
    purpose: {
      type:    String,
      enum:    ['leisure', 'business', 'family', 'honeymoon', 'adventure', 'medical', 'other'],
      default: 'leisure',
    },
    kind: { type: String, enum: ['time_critical', 'leisure'], default: 'leisure' },
    title: {
      type:     String,
      required: true,
      trim:     true,
      maxlength: 200,
    },
    origin:       { type: TripPlaceSchema, required: true },
    destinations: { type: [TripPlaceSchema], default: [] },
    startDate:    { type: Date, required: true },
    endDate:      { type: Date, required: true },
    events:         { type: [TripEventSchema], default: [] },
    criticalEvents: { type: [CriticalEventSchema], default: [] },
    minBufferMin: { type: Number, default: 90, min: 0 },
    status: {
      type:    String,
      enum:    ['draft', 'planning', 'confirmed', 'active', 'completed', 'cancelled', 'archived'],
      default: 'draft',
    },
    currentVersion: { type: Number, default: 0 },
    currentJourneyVersion: { type: Number, default: 0, min: 0 },
    tags:           { type: [String], default: [] },
    currency:       { type: String, default: 'INR', uppercase: true, maxlength: 3 },
    budgetPerPerson: { type: Number, min: 0 },
    clonedFrom: {
      type: new Schema<IClonedFrom>(
        {
          communityTripId: { type: Schema.Types.ObjectId, ref: 'CommunityTrip', required: true },
          version:         { type: Number, required: true },
          authorId:        { type: Schema.Types.ObjectId, ref: 'User', required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    sourceItinerary: { type: Schema.Types.Mixed, default: null },
    cloneKey:        { type: String, default: null },
    completedAt:     { type: Date, default: null },
    completedBy:     { type: Schema.Types.ObjectId, ref: 'User', default: null },
    statusBeforeComplete: { type: String, default: null },
    completedDestinations: {
      type: [new Schema<ICompletedDestination>({ name: { type: String, required: true }, lat: { type: Number, required: true }, lng: { type: Number, required: true } }, { _id: false })],
      default: [],
    },
    deletedAt:       { type: Date, default: null },
  },
  {
    timestamps: true,
    collection: 'trips',
  },
);

/**
 * A deleted trip is hidden from every query unless the query sets `{ withDeleted: true }` (restore, purge)
 * or filters on `deletedAt` itself.
 */
const HIDE_DELETED = ['find', 'findOne', 'findOneAndUpdate', 'countDocuments', 'updateOne', 'updateMany', 'distinct'] as const;
for (const op of HIDE_DELETED) {
  TripSchema.pre(op as 'find', function () {
    if (this.getOptions().withDeleted) return;
    if (this.getFilter().deletedAt !== undefined) return;
    this.where({ deletedAt: null });
  });
}

TripSchema.index({ slug: 1 }, { unique: true, partialFilterExpression: { slug: { $type: 'string' } } });
TripSchema.index({ ownerId: 1 });
TripSchema.index({ deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: 'date' } } });
TripSchema.index({ 'participants.userId': 1 });
TripSchema.index({ status: 1, startDate: 1 });
TripSchema.index({ ownerId: 1, cloneKey: 1 }, { unique: true, partialFilterExpression: { cloneKey: { $type: 'string' } } });

export const Trip = model<ITrip>('Trip', TripSchema);
