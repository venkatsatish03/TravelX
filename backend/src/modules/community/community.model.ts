import { Schema, model, type Document, type Types } from 'mongoose';
import type { CommunityGroup, Experience, ItineraryLeg, Season } from '../../shared/contracts/community.js';

export type CommunityStatus = 'draft' | 'published' | 'unlisted' | 'removed';

export interface ICommunityTrip extends Document {
  sourceTripId: Types.ObjectId;
  authorId: Types.ObjectId;
  version: number;
  status: CommunityStatus;
  heldForReview: boolean;
  title: string;
  origin: string;
  destination: string;
  durationDays: number;
  season: Season;
  travelStyle: string[];
  group: CommunityGroup;
  transportModes: string[];
  interests: string[];
  accessibility?: string | null;
  itinerary: ItineraryLeg[];
  costs: { planned: number; actual?: number | null };
  tips: string[];
  publishedAt?: Date | null;
  experience?: Experience | null;
  showAuthorName: boolean;
  authorDisplay?: string | null;
  followers: number;
  clones: number;
  createdAt: Date;
  updatedAt: Date;
}

const PointSchema = new Schema({ name: { type: String, required: true }, lat: { type: Number, required: true }, lng: { type: Number, required: true } }, { _id: false });

const ItineraryLegSchema = new Schema(
  {
    kind: { type: String, required: true, enum: ['road', 'train', 'flight', 'stay'] },
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    amount: { type: Number, default: null },
    from: { type: PointSchema, default: undefined },
    to: { type: PointSchema, default: undefined },
  },
  { _id: false },
);

const CommunityTripSchema = new Schema<ICommunityTrip>(
  {
    sourceTripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, required: true, default: 1 },
    status: { type: String, required: true, enum: ['draft', 'published', 'unlisted', 'removed'] satisfies CommunityStatus[], default: 'draft' },
    heldForReview: { type: Boolean, default: false },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    origin: { type: String, required: true },
    destination: { type: String, required: true },
    durationDays: { type: Number, required: true, min: 1 },
    season: { type: String, required: true, enum: ['winter', 'summer', 'monsoon', 'post_monsoon'] },
    travelStyle: { type: [String], default: [] },
    group: { type: String, required: true, enum: ['solo', 'pair', 'family', 'group'] },
    transportModes: { type: [String], default: [] },
    interests: { type: [String], default: [] },
    accessibility: { type: String, default: null },
    itinerary: { type: [ItineraryLegSchema], default: [] },
    costs: { planned: { type: Number, required: true, min: 0 }, actual: { type: Number, default: null } },
    tips: { type: [String], default: [] },
    publishedAt: { type: Date, default: null },
    experience: { type: String, enum: ['travelled', 'planned'], default: null },
    showAuthorName: { type: Boolean, default: true },
    authorDisplay: { type: String, default: null },
    followers: { type: Number, default: 0, min: 0 },
    clones: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, collection: 'communityTrips' },
);

CommunityTripSchema.index({ sourceTripId: 1 }, { unique: true });
CommunityTripSchema.index({ title: 'text', destination: 'text', tips: 'text' }, { weights: { title: 3, destination: 3, tips: 1 }, name: 'community_text' });
CommunityTripSchema.index({ status: 1, destination: 1, durationDays: 1, 'costs.planned': 1, season: 1, group: 1, publishedAt: -1 });
CommunityTripSchema.index({ status: 1, publishedAt: -1, followers: -1 });
CommunityTripSchema.index({ status: 1, experience: 1, publishedAt: -1 });

export const CommunityTrip = model<ICommunityTrip>('CommunityTrip', CommunityTripSchema);

export interface IFollow extends Document {
  userId: Types.ObjectId;
  communityTripId: Types.ObjectId;
  createdAt: Date;
}

const FollowSchema = new Schema<IFollow>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    communityTripId: { type: Schema.Types.ObjectId, ref: 'CommunityTrip', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'follows' },
);

FollowSchema.index({ userId: 1, communityTripId: 1 }, { unique: true });
FollowSchema.index({ userId: 1, createdAt: -1 });

export const Follow = model<IFollow>('Follow', FollowSchema);
