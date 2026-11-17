/**
 * Support Message Drafting Service.
 * Pre-drafts professional communications for airlines, hotels, embassies, and police.
 * Uses Groq when available, with clean deterministic template fallbacks.
 */

import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/index.js';
import { ProblemCategory, SupportDraftMessage } from '../types.js';

const logger = getLogger('SupportMessageService');

export class SupportMessageService {
  public async draftMessage(params: {
    category: ProblemCategory;
    recipientType: SupportDraftMessage['recipientType'];
    passengerName: string;
    bookingReference?: string;
    flightNumber?: string;
    hotelName?: string;
    details: string;
    locale?: string;
    useAi?: boolean;
  }): Promise<SupportDraftMessage> {
    const {
      category: _category,
      recipientType,
      passengerName,
      bookingReference = '[BOOKING_REF]',
      flightNumber = '[FLIGHT_NO]',
      hotelName = '[HOTEL_NAME]',
      details,
      useAi = false,
    } = params;

    // Attempt Groq AI generation only when requested and AI inference is healthy
    const aiClient =
      groqClient.isConfigured() && !groqClient.isRateLimited()
        ? groqClient
        : null;

    if (useAi && aiClient) {
      try {
        const prompt = `Draft a concise, professional customer support communication:
Recipient Type: ${recipientType}
Traveler Name: ${passengerName}
Reference: ${bookingReference}
Key Details: ${details}
Output JSON format: { "subject": string, "body": string, "channel": "email" | "chat" | "in_person_script", "suggestedAttachments": string[] }`;

        const raw = await aiClient.generateText(
          prompt,
          'You are an expert travel customer relations specialist.',
        );
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as SupportDraftMessage;
          if (parsed.subject && parsed.body) {
            return {
              recipientType,
              subject: parsed.subject,
              body: parsed.body,
              channel: parsed.channel || 'email',
              suggestedAttachments: parsed.suggestedAttachments || [
                'Booking Confirmation',
                'Government ID',
              ],
            };
          }
        }
      } catch (err) {
        logger.debug(`AI support draft failed: ${(err as Error).message}`);
      }
    }

    // Deterministic fallback templates
    if (recipientType === 'airline') {
      return {
        recipientType: 'airline',
        subject: `URGENT: Disruption Assistance Request - Flight ${flightNumber} - Ref ${bookingReference} (${passengerName})`,
        body:
          `Dear Customer Relations,\n\n` +
          `I am writing regarding flight ${flightNumber} under booking reference ${bookingReference} for passenger ${passengerName}.\n\n` +
          `Due to an unexpected disruption: "${details}", I request immediate assistance with complimentary rebooking on the earliest viable connection or processing statutory delay compensation under applicable passenger rights regulations.\n\n` +
          `Please advise available rebooking options or ticket adjustment immediately.\n\n` +
          `Sincerely,\n${passengerName}`,
        channel: 'email',
        suggestedAttachments: [
          'E-ticket receipt',
          'Boarding pass stub',
          'Delay/Cancellation notice',
        ],
      };
    }

    if (recipientType === 'hotel') {
      return {
        recipientType: 'hotel',
        subject: `URGENT: Reservation Verification & Check-in Dispute - Ref ${bookingReference} - ${passengerName}`,
        body:
          `Dear Front Desk / Management at ${hotelName},\n\n` +
          `I am writing regarding my confirmed reservation under reference ${bookingReference} for guest ${passengerName}.\n\n` +
          `Details of the issue: ${details}.\n\n` +
          `Please confirm room availability or provide alternative accommodations at a sister property as per standard hospitality guarantees.\n\n` +
          `Thank you,\n${passengerName}`,
        channel: 'email',
        suggestedAttachments: ['Hotel booking confirmation voucher', 'Payment receipt'],
      };
    }

    if (recipientType === 'police') {
      return {
        recipientType: 'police',
        subject: `Formal Loss / Theft Report - ${passengerName}`,
        body:
          `STATEMENT OF LOSS / THEFT:\n` +
          `Name: ${passengerName}\n` +
          `Date and Incident Details: ${details}\n` +
          `Items Affected: Travel documents / personal luggage\n` +
          `I respectfully request an official stamped police incident report certificate for insurance and consular replacement procedures.`,
        channel: 'in_person_script',
        suggestedAttachments: [
          'Copy of lost document if available',
          'Itemized list of missing items',
        ],
      };
    }

    return {
      recipientType: 'general_support',
      subject: `Support Inquiry regarding Travel Service - Ref ${bookingReference}`,
      body:
        `Hello,\n\n` +
        `I am requesting support regarding my booking ${bookingReference} for traveler ${passengerName}.\n` +
        `Summary of issue: ${details}\n\n` +
        `Please contact me with proposed resolution steps.\n\n` +
        `Regards,\n${passengerName}`,
      channel: 'email',
      suggestedAttachments: ['Service confirmation voucher'],
    };
  }
}

export const supportMessageService = new SupportMessageService();
