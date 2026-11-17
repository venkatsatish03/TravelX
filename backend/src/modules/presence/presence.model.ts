import { Schema, model, type Document } from 'mongoose';

/** One document per user: when the app was last connected, so lastSeenAt survives an API restart. */
export interface IPresence extends Document {
  userId: string;
  lastSeenAt: Date;
  /** 'away' when the app said it went to the background, else 'offline' (or 'online' while connected). */
  state: 'online' | 'away' | 'offline';
}

const PresenceSchema = new Schema<IPresence>(
  {
    userId: { type: String, required: true, unique: true },
    lastSeenAt: { type: Date, required: true },
    state: { type: String, enum: ['online', 'away', 'offline'], default: 'offline' },
  },
  { collection: 'presence' },
);

export const Presence = model<IPresence>('Presence', PresenceSchema);
