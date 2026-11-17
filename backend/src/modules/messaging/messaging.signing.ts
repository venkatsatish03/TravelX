import { stableStringify } from '../../shared/stable-json.js';
import type { RelayedMessageInput } from './messaging.schemas.js';

export function relaySigningPayload(m: Pick<RelayedMessageInput, 'tripId' | 'senderId' | 'clientMessageId' | 'body' | 'sentAt'>): Buffer {
  return Buffer.from(stableStringify({ body: m.body, clientMessageId: m.clientMessageId, senderId: m.senderId, sentAt: m.sentAt, tripId: m.tripId }), 'utf8');
}
