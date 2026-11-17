import { Schema, model, type Document, type Types } from 'mongoose';
import type { BookableKind } from '../approvals/approvals.model.js';

export type BookingStatus = 'handoff' | 'confirmed' | 'failed' | 'cancelled';

export interface IBookingEvent {
  at: Date;
  status: BookingStatus;
  reference?: string;
}

export interface IBooking extends Document {
  tripId: Types.ObjectId;
  userId: Types.ObjectId;
  /** Deprecated approvals flow only. Null for a booking made on a journey stage. */
  approvalId: Types.ObjectId | null;
  /** The stage id for a stage booking (the link replans and heals use to lock the stage), or the plan leg id. */
  legId: string;
  /** Stage bookings: the journey version the stage was booked from. */
  journeyVersion: number | null;
  /** Stage bookings: the stage title when it was booked. */
  title: string | null;
  kind: BookableKind;
  provider: string;
  status: BookingStatus;
  handoffUrl: string | null;
  reference: string | null;
  amount: number;
  idempotencyKey: string;
  history: IBookingEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const BookingEventSchema = new Schema<IBookingEvent>(
  {
    at: { type: Date, required: true },
    status: { type: String, required: true },
    reference: { type: String },
  },
  { _id: false },
);

const BookingSchema = new Schema<IBooking>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvalId: { type: Schema.Types.ObjectId, ref: 'Approval', default: null },
    legId: { type: String, required: true },
    journeyVersion: { type: Number, default: null },
    title: { type: String, default: null },
    kind: { type: String, required: true, enum: ['train', 'flight', 'stay'] satisfies BookableKind[] },
    provider: { type: String, required: true },
    status: { type: String, enum: ['handoff', 'confirmed', 'failed', 'cancelled'] satisfies BookingStatus[], default: 'handoff' },
    handoffUrl: { type: String, default: null },
    reference: { type: String, default: null },
    amount: { type: Number, required: true, min: 0 },
    idempotencyKey: { type: String, required: true },
    history: { type: [BookingEventSchema], default: [] },
  },
  { timestamps: true, collection: 'bookings' },
);

BookingSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
BookingSchema.index({ approvalId: 1, legId: 1 });
BookingSchema.index({ tripId: 1, createdAt: 1 });
BookingSchema.index({ tripId: 1, legId: 1, status: 1 });

export const Booking = model<IBooking>('Booking', BookingSchema);
