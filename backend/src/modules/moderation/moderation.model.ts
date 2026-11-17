import { Schema, model, type Document, type Types } from 'mongoose';

export interface IReport extends Document {
  communityTripId: Types.ObjectId;
  userId: Types.ObjectId;
  reason: string;
  createdAt: Date;
}

const ReportSchema = new Schema<IReport>(
  {
    communityTripId: { type: Schema.Types.ObjectId, ref: 'CommunityTrip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'reports' },
);

ReportSchema.index({ communityTripId: 1, userId: 1 }, { unique: true });

export const Report = model<IReport>('Report', ReportSchema);
