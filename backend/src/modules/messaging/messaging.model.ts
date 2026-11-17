import { Schema, model, type Document, type Types } from 'mongoose';

export type MessageVia = 'direct' | 'relay' | 'sms';

export interface IMessage extends Document {
  tripId: Types.ObjectId;
  senderId: Types.ObjectId;
  clientMessageId: string;
  body: string;
  sentAt: Date;
  receivedAt: Date;
  via: MessageVia;
  relayedBy?: Types.ObjectId | null;
  expiresAt?: Date | null;
}

const MessageSchema = new Schema<IMessage>(
  {
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    clientMessageId: { type: String, required: true },
    body: { type: String, required: true, maxlength: 2000 },
    sentAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true },
    via: { type: String, required: true, enum: ['direct', 'relay', 'sms'] satisfies MessageVia[], default: 'direct' },
    relayedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    expiresAt: { type: Date, default: null },
  },
  { collection: 'messages' },
);

MessageSchema.index({ senderId: 1, clientMessageId: 1 }, { unique: true });
MessageSchema.index({ tripId: 1, receivedAt: 1, _id: 1 });
MessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Message = model<IMessage>('Message', MessageSchema);
