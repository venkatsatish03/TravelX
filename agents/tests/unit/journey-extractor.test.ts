import { describe, it, expect } from 'vitest';
import { EventExtractorService } from '../../src/runtime/journey/event-extractor.service.js';

describe('Event Extractor Service (Unit Tests)', () => {
  const extractor = new EventExtractorService();

  it('extracts multi-event journey with origin, multiple destinations, and dates', async () => {
    const text = 'Plan a trip from Hyderabad to Singapore for Fintech Summit from 15th to 18th Oct, then to Kuala Lumpur for Tech In Asia on 20th Oct, and back.';
    const result = await extractor.extractEvents(text);

    expect(result.origin).toBeDefined();
    expect(result.origin.name).toBe('Hyderabad');
    expect(result.origin.code).toBe('HYD');

    expect(result.events.length).toBeGreaterThanOrEqual(2);

    const sinEvent = result.events.find((e) => e.location.name === 'Singapore');
    expect(sinEvent).toBeDefined();
    expect(sinEvent?.name).toContain('Fintech');
    expect(sinEvent?.startDate).toContain('-10-15');

    const klEvent = result.events.find((e) => e.location.name === 'Kuala Lumpur');
    expect(klEvent).toBeDefined();
    expect(klEvent?.name).toContain('Tech');
    expect(klEvent?.startDate).toContain('-10-20');

    expect(result.isReturnTrip).toBe(true);
  });

  it('handles business meetings with time windows and priority', async () => {
    const text = 'I have a client meeting in Mumbai on 25th November at 10:00 AM, and an appointment in Pune at 4:00 PM on 26th Nov.';
    const result = await extractor.extractEvents(text);

    expect(result.events.length).toBe(2);

    const mumbai = result.events.find((e) => e.location.name === 'Mumbai');
    expect(mumbai).toBeDefined();
    expect(mumbai?.eventType).toBe('BUSINESS_MEETING');
    expect(mumbai?.startTime).toContain('10:00');

    const pune = result.events.find((e) => e.location.name === 'Pune');
    expect(pune).toBeDefined();
    expect(pune?.eventType).toBe('APPOINTMENT');
    expect(pune?.startTime).toContain('4:00');
  });

  it('correctly resolves international destinations and IATA codes', async () => {
    const text = 'Trip from Delhi to Tokyo for Cherry Blossom festival on 10 April, then Kyoto on 14 April, then Bangkok on 18 April.';
    const result = await extractor.extractEvents(text);

    expect(result.origin.name).toBe('Delhi');
    expect(result.origin.code).toBe('DEL');

    expect(result.events.length).toBe(3);
    const tokyo = result.events.find((e) => e.location.name === 'Tokyo');
    expect(['TYO', 'HND', 'NRT']).toContain(tokyo?.location.code);

    const bkk = result.events.find((e) => e.location.name === 'Bangkok');
    expect(bkk?.location.code).toBe('BKK');
  });

  it('handles relative dates and weekdays', async () => {
    const text = 'Travel from Bengaluru to Chennai tomorrow for visa interview at 9 AM, then return on Friday.';
    const result = await extractor.extractEvents(text);

    expect(result.origin.name).toBe('Bengaluru');
    expect(result.events.length).toBeGreaterThanOrEqual(1);
    expect(result.events[0].location.name).toBe('Chennai');
    expect(result.events[0].startTime).toBeDefined();
    expect(result.events[0].priority).toBe('HIGH');
  });

  it('generates clarification and flags missing info when request is ambiguous', async () => {
    const text = 'I want to travel somewhere next week.';
    const result = await extractor.extractEvents(text);

    expect(result.events.length).toBe(0);
    expect(result.clarificationQuestion).toBeDefined();
    expect(result.clarificationQuestion?.length).toBeGreaterThan(10);
  });
});
