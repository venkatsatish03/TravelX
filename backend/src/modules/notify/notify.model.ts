import { Schema, model, type Document, type Types } from 'mongoose';

export type NotificationChannel = 'sms';
export type NotificationStatus = 'queued' | 'sent' | 'failed' | 'skipped';
export type NotificationTemplate = 'checkin_alert';

export interface CheckInAlertParams {
  name: string;
  kind: string;
  at: string;
  mapsLink: string | null;
}

export interface INotification extends Document {
  channel: NotificationChannel;
  to: string;
  template: NotificationTemplate;
  params: CheckInAlertParams;
  status: NotificationStatus;
  providerId?: string | null;
  error?: string | null;
  attempts: number;
  dedupeKey: string;
  tripId?: Types.ObjectId | null;
  checkInId?: Types.ObjectId | null;
  recipientUserId?: Types.ObjectId | null;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    channel: { type: String, required: true, enum: ['sms'] satisfies NotificationChannel[] },
    to: { type: String, required: true },
    template: { type: String, required: true, enum: ['checkin_alert'] satisfies NotificationTemplate[] },
    params: { type: Schema.Types.Mixed, required: true },
    status: { type: String, required: true, enum: ['queued', 'sent', 'failed', 'skipped'] satisfies NotificationStatus[], default: 'queued' },
    providerId: { type: String, default: null },
    error: { type: String, default: null },
    attempts: { type: Number, required: true, default: 0 },
    dedupeKey: { type: String, required: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null },
    checkInId: { type: Schema.Types.ObjectId, ref: 'CheckIn', default: null },
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'notifications', minimize: false },
);

NotificationSchema.index({ dedupeKey: 1 }, { unique: true });
NotificationSchema.index({ checkInId: 1 });

export const Notification = model<INotification>('Notification', NotificationSchema);
