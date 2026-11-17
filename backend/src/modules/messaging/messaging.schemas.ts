import { z } from 'zod';
import { ClientId } from '../location/location.schemas.js';

export const MAX_MESSAGES_PER_BATCH = 100;
export const MAX_BODY_CHARS = 2000;

const Body = z.string().min(1).max(MAX_BODY_CHARS);
const Instant = z.iso.datetime({ offset: true });

export const MessageInput = z.object({
  clientMessageId: ClientId,
  body: Body,
  sentAt: Instant,
  expiresAt: Instant.optional(),
});
export type MessageInput = z.infer<typeof MessageInput>;

export const RelayedMessageInput = z.object({
  tripId: z.string().min(1),
  senderId: z.string().min(1),
  clientMessageId: ClientId,
  body: Body,
  sentAt: Instant,
  signature: z.string().min(1).max(256),
});
export type RelayedMessageInput = z.infer<typeof RelayedMessageInput>;

export const MessageBatchBody = z.object({ messages: z.array(z.unknown()).min(1).max(MAX_MESSAGES_PER_BATCH) });

export const MessageListQuery = z.object({
  after: z.string().max(128).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
