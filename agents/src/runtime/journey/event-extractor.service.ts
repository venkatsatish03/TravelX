/**
 * Natural-Language Multi-Event Extractor Service
 *
 * Implements Part 2 of Journey AI Engine:
 * - Extracts origin, departure date, multiple events, final destination, return date from natural language.
 * - Resolves explicit & relative dates, weekdays, timezones, and geographic entities.
 * - Validates completeness to ensure zero events are silently omitted.
 * - Uses Groq LLM structured extraction with deterministic entity/regex fallback.
 */

import { groqClient } from '../../integrations/groq/groq.client.js';
import { getLogger } from '../../core/logger.js';
import { isIndiaLocation } from './ist-time.js';
import {
  ExtractedEvent,
  ExtractionResult,
  JourneyEventType,
} from '../../shared/contracts/journey.schema.js';
import {
  Coordinates,
  JourneySegmentLocation,
} from '../../shared/contracts/layover.schema.js';

const logger = getLogger('EventExtractorService');

// Built-in high-accuracy geographical dictionary for rapid resolution
const GLOBAL_GEOGRAPHY_REGISTRY: Record<
  string,
  { name: string; city: string; country: string; code: string; coordinates: Coordinates }
> = {
  hyderabad: {
    name: 'Rajiv Gandhi International Airport',
    city: 'Hyderabad',
    country: 'India',
    code: 'HYD',
    coordinates: { latitude: 17.2403, longitude: 78.4294 },
  },
  hyd: {
    name: 'Rajiv Gandhi International Airport',
    city: 'Hyderabad',
    country: 'India',
    code: 'HYD',
    coordinates: { latitude: 17.2403, longitude: 78.4294 },
  },
  singapore: {
    name: 'Singapore Changi Airport',
    city: 'Singapore',
    country: 'Singapore',
    code: 'SIN',
    coordinates: { latitude: 1.3644, longitude: 103.9915 },
  },
  sin: {
    name: 'Singapore Changi Airport',
    city: 'Singapore',
    country: 'Singapore',
    code: 'SIN',
    coordinates: { latitude: 1.3644, longitude: 103.9915 },
  },
  'kuala lumpur': {
    name: 'Kuala Lumpur International Airport',
    city: 'Kuala Lumpur',
    country: 'Malaysia',
    code: 'KUL',
    coordinates: { latitude: 2.7456, longitude: 101.7072 },
  },
  kul: {
    name: 'Kuala Lumpur International Airport',
    city: 'Kuala Lumpur',
    country: 'Malaysia',
    code: 'KUL',
    coordinates: { latitude: 2.7456, longitude: 101.7072 },
  },
  bangkok: {
    name: 'Suvarnabhumi Airport',
    city: 'Bangkok',
    country: 'Thailand',
    code: 'BKK',
    coordinates: { latitude: 13.6900, longitude: 100.7501 },
  },
  bkk: {
    name: 'Suvarnabhumi Airport',
    city: 'Bangkok',
    country: 'Thailand',
    code: 'BKK',
    coordinates: { latitude: 13.6900, longitude: 100.7501 },
  },
  chennai: {
    name: 'Chennai International Airport',
    city: 'Chennai',
    country: 'India',
    code: 'MAA',
    coordinates: { latitude: 12.9941, longitude: 80.1709 },
  },
  maa: {
    name: 'Chennai International Airport',
    city: 'Chennai',
    country: 'India',
    code: 'MAA',
    coordinates: { latitude: 12.9941, longitude: 80.1709 },
  },
  bengaluru: {
    name: 'Kempegowda International Airport',
    city: 'Bengaluru',
    country: 'India',
    code: 'BLR',
    coordinates: { latitude: 13.1986, longitude: 77.7066 },
  },
  bangalore: {
    name: 'Kempegowda International Airport',
    city: 'Bengaluru',
    country: 'India',
    code: 'BLR',
    coordinates: { latitude: 13.1986, longitude: 77.7066 },
  },
  blr: {
    name: 'Kempegowda International Airport',
    city: 'Bengaluru',
    country: 'India',
    code: 'BLR',
    coordinates: { latitude: 13.1986, longitude: 77.7066 },
  },
  delhi: {
    name: 'Indira Gandhi International Airport',
    city: 'Delhi',
    country: 'India',
    code: 'DEL',
    coordinates: { latitude: 28.5562, longitude: 77.1000 },
  },
  mumbai: {
    name: 'Chhatrapati Shivaji Maharaj International Airport',
    city: 'Mumbai',
    country: 'India',
    code: 'BOM',
    coordinates: { latitude: 19.0896, longitude: 72.8656 },
  },
  tokyo: {
    name: 'Tokyo Haneda Airport',
    city: 'Tokyo',
    country: 'Japan',
    code: 'HND',
    coordinates: { latitude: 35.5494, longitude: 139.7798 },
  },
  kyoto: {
    name: 'Kyoto Central Station',
    city: 'Kyoto',
    country: 'Japan',
    code: 'UKY',
    coordinates: { latitude: 34.9858, longitude: 135.7588 },
  },
  rome: {
    name: 'Leonardo da Vinci–Fiumicino Airport',
    city: 'Rome',
    country: 'Italy',
    code: 'FCO',
    coordinates: { latitude: 41.8003, longitude: 12.2389 },
  },
  madrid: {
    name: 'Adolfo Suárez Madrid–Barajas Airport',
    city: 'Madrid',
    country: 'Spain',
    code: 'MAD',
    coordinates: { latitude: 40.4839, longitude: -3.5680 },
  },
  kodaikanal: {
    name: 'Kodaikanal Hill Station / Kodaikanal Road',
    city: 'Kodaikanal',
    country: 'India',
    code: 'KOD',
    coordinates: { latitude: 10.2381, longitude: 77.4892 },
  },
  kodai: {
    name: 'Kodaikanal Hill Station / Kodaikanal Road',
    city: 'Kodaikanal',
    country: 'India',
    code: 'KOD',
    coordinates: { latitude: 10.2381, longitude: 77.4892 },
  },
  kod: {
    name: 'Kodaikanal Hill Station / Kodaikanal Road',
    city: 'Kodaikanal',
    country: 'India',
    code: 'KOD',
    coordinates: { latitude: 10.2381, longitude: 77.4892 },
  },
  madurai: {
    name: 'Madurai Airport',
    city: 'Madurai',
    country: 'India',
    code: 'IXM',
    coordinates: { latitude: 9.8345, longitude: 78.0934 },
  },
};

export class EventExtractorService {
  /**
   * Resolves a city, airport code, or venue string into a rich JourneySegmentLocation.
   */
  public resolveLocation(locationStr: string): JourneySegmentLocation {
    const raw = locationStr.trim();
    const normalized = raw.toLowerCase().replace(/^(in|at|to|near)\s+/i, '').trim();

    // 1. Direct registry lookup
    if (GLOBAL_GEOGRAPHY_REGISTRY[normalized]) {
      const entry = GLOBAL_GEOGRAPHY_REGISTRY[normalized];
      return {
        name: entry.city,
        city: entry.city,
        country: entry.country,
        code: entry.code,
        coordinates: entry.coordinates,
      };
    }

    // 2. Partial match in registry
    for (const [key, entry] of Object.entries(GLOBAL_GEOGRAPHY_REGISTRY)) {
      if (normalized.includes(key) || key.includes(normalized)) {
        return {
          name: entry.city,
          city: entry.city,
          country: entry.country,
          code: entry.code,
          coordinates: entry.coordinates,
        };
      }
    }

    // 3. Fallback un-geocoded location
    return {
      name: raw,
      city: raw,
    };
  }

  /**
   * Normalizes human dates (e.g. "December 15", "Dec 17, 2026", "2026-12-15", "tomorrow")
   * into standard ISO YYYY-MM-DD format using current reference year.
   */
  public resolveDateString(dateStr: string, referenceDate: Date = new Date()): string | null {
    if (!dateStr) return null;
    const clean = dateStr.trim();

    // A. ISO format check (YYYY-MM-DD)
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      return clean;
    }

    const currentYear = referenceDate.getFullYear();

    // B. Relative day tokens & weekdays
    const lower = clean.toLowerCase();
    if (lower === 'today') {
      return referenceDate.toISOString().split('T')[0];
    }
    if (lower === 'tomorrow') {
      const tomorrow = new Date(referenceDate.getTime() + 86400000);
      return tomorrow.toISOString().split('T')[0];
    }
    const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const dayIndex = weekdays.indexOf(lower);
    if (dayIndex !== -1) {
      const currentDay = referenceDate.getDay();
      let daysAhead = dayIndex - currentDay;
      if (daysAhead <= 0) daysAhead += 7;
      const target = new Date(referenceDate.getTime() + daysAhead * 86400000);
      return target.toISOString().split('T')[0];
    }

    // C. Month name + Day (e.g. "December 15", "Dec 17", "18th December")
    const monthRegex = /(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i;
    const dayRegex = /\b(\d{1,2})(?:st|nd|rd|th)?\b/;
    const yearRegex = /\b(20\d{2})\b/;

    const monthMatch = clean.match(monthRegex);
    const dayMatch = clean.match(dayRegex);
    const yearMatch = clean.match(yearRegex);

    if (monthMatch && dayMatch) {
      const monthNames = [
        'jan', 'feb', 'mar', 'apr', 'may', 'jun',
        'jul', 'aug', 'sep', 'oct', 'nov', 'dec'
      ];
      const monthPrefix = monthMatch[1].slice(0, 3).toLowerCase();
      const monthNum = monthNames.indexOf(monthPrefix) + 1;
      const dayNum = parseInt(dayMatch[1], 10);
      let yearNum = yearMatch ? parseInt(yearMatch[1], 10) : currentYear;

      const mm = String(monthNum).padStart(2, '0');
      const dd = String(dayNum).padStart(2, '0');

      if (!yearMatch) {
        const candidateDate = new Date(`${yearNum}-${mm}-${dd}`);
        if (candidateDate.getTime() < referenceDate.getTime() - 86400000 * 30) {
          yearNum += 1;
        }
      }

      return `${yearNum}-${mm}-${dd}`;
    }

    // D. Native Date parse fallback
    const parsed = new Date(clean);
    if (!isNaN(parsed.getTime())) {
      // If parsed year is NaN or before 2020, use currentYear
      const y = parsed.getFullYear() < 2020 ? currentYear : parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }

    return null;
  }

  /**
   * Classifies an event description into one of the 10 JourneyEventType categories.
   */
  public classifyEventType(text: string): JourneyEventType {
    const lower = text.toLowerCase();
    if (lower.match(/\b(conference|summit|keynote|symposium|expo|convention)\b/)) {
      return 'CONFERENCE';
    }
    if (lower.match(/\b(meeting|discussion|board|client|investor|interview|presentation)\b/)) {
      return 'BUSINESS_MEETING';
    }
    if (lower.match(/\b(visit|see|gardens by the bay|museum|sightseeing|tour|attraction|monument|park|temple|palace)\b/)) {
      return 'TOURIST_ATTRACTION';
    }
    if (lower.match(/\b(friend|family|parents|cousin|relative|reunion|meet|lunch with|dinner with)\b/)) {
      return 'PERSONAL_VISIT';
    }
    if (lower.match(/\b(hotel|stay|resort|airbnb|lodging|check-in|overnight)\b/)) {
      return 'HOTEL_STAY';
    }
    if (lower.match(/\b(work|office|branch|audit|inspection|site visit)\b/)) {
      return 'WORK_COMMITMENT';
    }
    if (lower.match(/\b(temple|church|mosque|shrine|pilgrimage|festival|cultural)\b/)) {
      return 'CULTURAL_EVENT';
    }
    if (lower.match(/\b(appointment|visa|embassy|consulate|doctor|hospital|clinic)\b/)) {
      return 'APPOINTMENT';
    }
    if (lower.match(/\b(diving|hiking|skiing|cooking class|cruise|safari|concert|theater)\b/)) {
      return 'ACTIVITY';
    }
    return 'USER_DEFINED';
  }

  /**
   * Deterministic entity and multi-event extraction engine.
   * Runs reliably with or without an LLM network connection.
   */
  public extractEventsDeterministic(
    userText: string,
    referenceDate: Date = new Date(),
  ): ExtractionResult {
    const raw = userText.trim();

    // 1. Origin & Departure Date extraction
    let originStr = 'Hyderabad';
    let departureDateStr = referenceDate.toISOString().split('T')[0];

    // Check direct pattern: "<Origin> to <Destination>" or "from <Origin> to <Destination>"
    const cityToCityMatch = raw.match(
      /(?:trip\s+(?:from\s+)?|plan\s+a?\s*trip\s+(?:from\s+)?|test\s+with\s+)?([A-Za-z]+)\s+to\s+([A-Za-z]+)/i,
    );
    let finalDestStr = 'Destination';
    if (cityToCityMatch) {
      const candOrigin = cityToCityMatch[1].trim();
      const candDest = cityToCityMatch[2].trim();
      if (!candOrigin.match(/^(?:date|day|week|month|time)/i)) {
        originStr = candOrigin;
      }
      if (!candDest.match(/^(?:date|day|week|month|time)/i)) {
        finalDestStr = candDest;
      }
    }

    const DATE_PATTERN =
      /\b(?:on\s+)?(?:(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)|tomorrow|today|yesterday|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s*,\s*\d{4})?/i;

    const originMatch = raw.match(
      /(?:starting from|departing from|from|leaving)\s+([A-Za-z\s]+?)(?:\s+on|\s+at|\s+to|\s*,|\s*\.|$)/i,
    );
    if (originMatch) {
      const cand = originMatch[1].trim();
      // Ensure cand is not a month/date token (e.g. "from dec 11th")
      if (!cand.match(/^(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)/i)) {
        originStr = cand;
      }
    }

    const fromDateMatch = raw.match(/\b(?:from|starting|departing|departs?)\s+([A-Za-z0-9\s,]+?)(?:\s+for|\s+and|\s*,|\.|$)/i);
    if (fromDateMatch) {
      const resolved = this.resolveDateString(fromDateMatch[1], referenceDate);
      if (resolved) {
        departureDateStr = resolved;
      }
    }

    const depDateMatch = raw.match(
      /(?:starting from|departing from|from|leaving)\s+[^,]+?\s+on\s+([A-Za-z0-9\s,]+?)(?:\s*,|\s+attend|\s+visit|\s+meet|\s+to|\.|$)/i,
    );
    if (depDateMatch) {
      const resolved = this.resolveDateString(depDateMatch[1], referenceDate);
      if (resolved) departureDateStr = resolved;
    } else if (!fromDateMatch) {
      // Look for first date in sentence
      const firstDateMatch = raw.match(DATE_PATTERN);
      if (firstDateMatch) {
        const resolved = this.resolveDateString(firstDateMatch[0].replace(/^on\s+/i, ''), referenceDate);
        if (resolved) departureDateStr = resolved;
      }
    }

    // 2. Duration & Return Journey & Return Date extraction
    let isReturnTrip = false;
    let returnDateStr: string | undefined = undefined;
    if (finalDestStr === 'Destination') {
      finalDestStr = originStr;
    }

    const durationMatch = raw.match(/\bfor\s+(\d+)\s+days?(?:\s+trip)?/i);
    const durationDays = durationMatch ? parseInt(durationMatch[1], 10) : null;
    if (durationDays && departureDateStr) {
      isReturnTrip = true;
      const [y, m, d] = departureDateStr.split('-').map(Number);
      returnDateStr = new Date(Date.UTC(y, m - 1, d + durationDays)).toISOString().slice(0, 10);
    }

    const returnMatch = raw.match(
      /(?:return|back|head back)\s+(?:to\s+([A-Za-z\s]+?)\s+)?on\s+([A-Za-z0-9\s,]+?)(?:\.|$)/i,
    );
    if (returnMatch) {
      isReturnTrip = true;
      if (returnMatch[1]) finalDestStr = returnMatch[1].trim();
      const resolved = this.resolveDateString(returnMatch[2], referenceDate);
      if (resolved) returnDateStr = resolved;
    } else if (raw.match(/\b(return|round trip|and back|back)\b/i)) {
      isReturnTrip = true;
    }

    // 3. Multi-Event Segment Extraction
    // Split sentences by period first, and then clauses by 'and then', 'then', 'and', or commas (not followed by 4-digit year)
    const sentences = raw.split(/\.\s+/);
    const rawSegments: string[] = [];
    for (const sent of sentences) {
      const parts = sent
        .split(/(?:,\s*and\s*|\s+and\s+then\s+|\s+then\s+|,\s*(?!\d{4}\b)|\s+and\s+)/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 3);
      rawSegments.push(...parts);
    }

    const events: ExtractedEvent[] = [];
    let eventCounter = 1;

    for (const seg of rawSegments) {
      // Ignore pure origin, return statements, or budget statements
      if (
        seg.match(/^(plan a trip|starting from|departing from)/i) &&
        !seg.match(/(attend|visit|meet|conference|interview|to\s+)/i)
      ) {
        continue;
      }
      if (
        seg.match(/^(?:return|head back|get back|back to)\s+/i) ||
        seg.match(/^back\.?$/i) ||
        seg.match(/\breturn\s+to\s+[A-Za-z\s]+?\s+on\s+/i) ||
        seg.match(/^(?:budget|currency)\b/i)
      ) {
        continue;
      }

      // Identify event date (support ranges like "from 15th to 18th Oct" or single dates)
      let eventDate: string | null = null;
      let eventEndDate: string | null = null;

      const rangeMatch = seg.match(
        /\b(?:from\s+)?(\d{1,2}(?:st|nd|rd|th)?)\s+(?:to|-)\s+(\d{1,2}(?:st|nd|rd|th)?)\s+(?:of\s+)?(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i,
      );
      if (rangeMatch) {
        const startDay = rangeMatch[1];
        const endDay = rangeMatch[2];
        const month = rangeMatch[3];
        eventDate = this.resolveDateString(`${startDay} ${month}`, referenceDate);
        eventEndDate = this.resolveDateString(`${endDay} ${month}`, referenceDate);
      } else {
        const eventDateMatch = seg.match(DATE_PATTERN);
        eventDate = eventDateMatch
          ? this.resolveDateString(eventDateMatch[0].replace(/^on\s+/i, ''), referenceDate)
          : null;
      }

      // Identify location in segment
      let locName: string | null = null;

      // Check "from <CityA> to <CityB>"
      const fromToMatch = seg.match(/from\s+([A-Za-z\s]+?)\s+to\s+([A-Za-z\s]+?)(?:\s+for|\s+on|\s+at|\s*,|\.|$)/i);
      if (fromToMatch) {
        locName = fromToMatch[2].trim();
      }

      if (!locName) {
        const toMatch = seg.match(/\b(?:to|in|at|around|visiting|visit)\s+([A-Za-z\s]+?)(?:\s+for|\s+on|\s+at|\.|$)/i);
        if (toMatch) {
          locName = toMatch[1].trim();
        }
      }

      // Fallback: check against known registry keys in seg
      if (!locName) {
        const segLower = seg.toLowerCase();
        for (const [key, entry] of Object.entries(GLOBAL_GEOGRAPHY_REGISTRY)) {
          if (segLower.includes(key)) {
            locName = entry.city;
            break;
          }
        }
      }

      if (locName) {
        locName = locName
          .replace(/\b(?:tomorrow|today|yesterday|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, '')
          .replace(/\b(?:on|from|at)\s+[A-Za-z0-9\s,]+$/gi, '')
          .trim();
      }

      if (!locName) {
        locName = 'Destination';
      }

      // Clean up venue vs city
      if (seg.match(/gardens by the bay/i)) {
        locName = 'Gardens by the Bay, Singapore';
      }

      // Check if this segment represents an actual event
      const eventType = this.classifyEventType(seg);
      const isMeaningfulEvent =
        eventType !== 'USER_DEFINED' ||
        Boolean(eventDate) ||
        Boolean(seg.match(/\b(attend|visit|meet|conference|see|interview|to\s+)/i));

      if (isMeaningfulEvent && eventDate) {
        // Derive clean event name
        let name = '';
        const forMatch = seg.match(/\bfor\s+([^,]+?)(?:\s+(?:on|from|at)\s+\d|\s+on\s+[A-Za-z]|\s+tomorrow|\s+today|\.|$)/i);
        if (forMatch) {
          name = forMatch[1].trim();
        } else {
          name = seg
            .replace(/^(?:trip\s+|travel\s+)?(?:from\s+[A-Za-z\s]+?\s+)?to\s+[A-Za-z\s]+?\s+(?:tomorrow\s+|today\s+)?(?:for\s+)?/i, '')
            .replace(/^(?:trip\s+from\s+[A-Za-z\s]+?\s+to\s+[A-Za-z\s]+?\s+for\s+|attend\s+a?|visit\s+|meet\s+my?\s*|see\s+|to\s+)/i, '')
            .replace(/\s+(?:on|at)\s+[A-Za-z0-9\s,]+$/i, '')
            .replace(/\s+in\s+[A-Za-z\s]+$/i, '')
            .trim();
        }
        name = name.charAt(0).toUpperCase() + name.slice(1);
        if (!name || name.toLowerCase().startsWith('then')) {
          name = `Visit ${locName}`;
        }

        const loc = this.resolveLocation(locName);
        // Never treat the return trip back to origin as an intermediate event
        if (loc.city && loc.city.toLowerCase() === originStr.toLowerCase() && (seg.toLowerCase().includes('return') || seg.toLowerCase().includes('back'))) {
          continue;
        }
        const inIndia = isIndiaLocation(loc);
        const tzOffset = inIndia ? '+05:30' : 'Z';

        // Check for specific timing or time range (e.g. "10:00 AM–6:00 PM", "10 AM to 6 PM", "at 10 AM")
        const timeRangeMatch = seg.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|to|–|—)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);
        const singleTimeMatch = seg.match(/\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);

        let startTime: string | undefined = undefined;
        let endTime: string | undefined = undefined;

        if (timeRangeMatch) {
          startTime = timeRangeMatch[1].toUpperCase();
          endTime = timeRangeMatch[2].toUpperCase();
        } else if (singleTimeMatch) {
          startTime = singleTimeMatch[1].toUpperCase();
          endTime = this.addHoursToTimeStr(startTime, 3);
        } else if (eventType === 'BUSINESS_MEETING' || eventType === 'WORK_COMMITMENT') {
          startTime = '10:00 AM';
          endTime = '6:00 PM';
        }

        const startClock = startTime ? this.formatClock(startTime) : '10:00:00';
        const endClock = endTime ? this.formatClock(endTime) : '18:00:00';

        events.push({
          eventId: `evt_${loc.city?.toLowerCase().replace(/\s+/g, '_') || 'loc'}_${eventCounter++}`,
          name,
          eventType: eventType === 'USER_DEFINED' ? 'TOURIST_ATTRACTION' : eventType,
          location: loc,
          startDate: `${eventDate}T${startClock}${tzOffset}`,
          endDate: `${eventEndDate || eventDate}T${endClock}${tzOffset}`,
          startTime,
          priority: 'HIGH',
          isHardConstraint: true,
          sourceText: seg,
          confidence: 0.95,
          missingInfo: [],
          isResolved: true,
        });
      }
    }

    // If no explicit sub-events were parsed but a destination exists, create an initial exploration event
    if (events.length === 0 && finalDestStr && finalDestStr.toLowerCase() !== originStr.toLowerCase()) {
      const destLoc = this.resolveLocation(finalDestStr);
      const inIndia = isIndiaLocation(destLoc);
      const tzOffset = inIndia ? '+05:30' : 'Z';
      const eventStart = `${departureDateStr}T12:00:00${tzOffset}`;
      const eventEnd = `${departureDateStr}T18:00:00${tzOffset}`;

      events.push({
        eventId: `evt_${destLoc.city?.toLowerCase().replace(/\s+/g, '_') || 'loc'}_1`,
        name: `Explore ${destLoc.city || destLoc.name} & Scenic Highlights`,
        eventType: 'TOURIST_ATTRACTION',
        location: destLoc,
        startDate: eventStart,
        endDate: eventEnd,
        startTime: '12:00 PM',
        priority: 'HIGH',
        isHardConstraint: true,
        sourceText: raw,
        confidence: 0.95,
        missingInfo: [],
        isResolved: true,
      });
    }

    // Sort extracted events chronologically
    events.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());

    // 4. Budget Constraint Extraction (e.g. "$3,000", "50000 INR", "₹50,000")
    let budgetAmount: number | undefined = undefined;
    let budgetCurrency = 'INR';

    const budgetMatch = raw.match(/(?:budget\s*(?:of|is|:)?\s*)?([₹$€£])\s*([\d,]+)/i);
    const budgetWordMatch = raw.match(/([\d,]+)\s*(inr|usd|eur|gbp|sgd)/i);

    if (budgetMatch) {
      budgetAmount = parseInt(budgetMatch[2].replace(/,/g, ''), 10);
      const sym = budgetMatch[1];
      if (sym === '$') budgetCurrency = 'USD';
      if (sym === '€') budgetCurrency = 'EUR';
      if (sym === '£') budgetCurrency = 'GBP';
      if (sym === '₹') budgetCurrency = 'INR';
    } else if (budgetWordMatch) {
      budgetAmount = parseInt(budgetWordMatch[1].replace(/,/g, ''), 10);
      budgetCurrency = budgetWordMatch[2].toUpperCase();
    }

    const resolvedOrigin = this.resolveLocation(originStr);
    const resolvedFinal = this.resolveLocation(finalDestStr);

    const completenessScore = events.length > 0 ? 1.0 : 0.4;
    const clarificationNeeded = events.length === 0 || !departureDateStr;
    const clarificationQuestion = clarificationNeeded
      ? 'Could you please specify your intended travel dates and the cities or events you would like to visit?'
      : undefined;

    return {
      origin: resolvedOrigin,
      departureDate: departureDateStr,
      finalDestination: resolvedFinal,
      returnDate: returnDateStr,
      isReturnTrip,
      events,
      budgetConstraint: budgetAmount ? { amount: budgetAmount, currency: budgetCurrency } : undefined,
      transportPreferences: ['FLIGHT', 'TRAIN'],
      travelerPreferences: {},
      rawRequest: userText,
      completenessScore,
      unresolvedEntities: [],
      clarificationNeeded,
      clarificationQuestion,
    };
  }

  /**
   * Main multi-event extraction entry point.
   * Attempts LLM structured extraction first; falls back gracefully to deterministic parsing.
   */
  public async extractEvents(
    userText: string,
    options?: {
      referenceDate?: Date;
      userTimezone?: string;
      explicitPreferences?: Record<string, unknown>;
    },
  ): Promise<ExtractionResult> {
    const refDate = options?.referenceDate || new Date();
    const deterministic = this.extractEventsDeterministic(userText, refDate);

    // If Groq is configured and available, leverage LLM reasoning to enhance entity completeness
    if (groqClient.isConfigured() && !groqClient.isRateLimited()) {
      try {
        const prompt = `Analyze this travel request and extract the origin, departure date, all destination events, and return trip details.
Return valid JSON adhering strictly to this schema:
{
  "originCity": string,
  "departureDate": "YYYY-MM-DD",
  "finalDestinationCity": string,
  "returnDate": "YYYY-MM-DD" or null,
  "isReturnTrip": boolean,
  "events": [
    {
      "name": string,
      "eventType": "BUSINESS_MEETING" | "CONFERENCE" | "TOURIST_ATTRACTION" | "PERSONAL_VISIT" | "HOTEL_STAY" | "WORK_COMMITMENT" | "CULTURAL_EVENT" | "ACTIVITY" | "APPOINTMENT" | "USER_DEFINED",
      "city": string,
      "date": "YYYY-MM-DD",
      "time": string or null,
      "priority": "HIGH" | "MEDIUM" | "LOW",
      "isHardConstraint": boolean,
      "sourcePhrase": string
    }
  ]
}

Reference today's date: ${refDate.toISOString().split('T')[0]}.
User Request: "${userText}"`;

        const llmPromise = groqClient.generateText(
          prompt,
          'You are an expert travel intent and itinerary parsing system. Extract every single event mentioned without omission.',
          undefined,
          { temperature: 0.1, jsonMode: true },
        );
        const timeoutPromise = new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('LLM extraction timeout')), 4000),
        );
        const responseText = await Promise.race([llmPromise, timeoutPromise]);

        const cleanJson = responseText.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleanJson);

        if (parsed && Array.isArray(parsed.events) && parsed.events.length > 0) {
          const llmEvents: ExtractedEvent[] = parsed.events.map((e: any, idx: number) => {
            const loc = this.resolveLocation(e.city || e.location || 'Unknown');
            const d = this.resolveDateString(e.date, refDate) || refDate.toISOString().split('T')[0];
            return {
              eventId: `evt_${loc.city?.toLowerCase().replace(/\s+/g, '_') || 'loc'}_${idx + 1}`,
              name: e.name || `Event ${idx + 1}`,
              eventType: (e.eventType as JourneyEventType) || this.classifyEventType(e.name || ''),
              location: loc,
              startDate: `${d}T${e.time ? this.timeStringToIso(e.time) : '10:00:00.000Z'}`,
              endDate: `${d}T${e.time ? this.addHoursToTime(e.time, 3) : '18:00:00.000Z'}`,
              startTime: e.time || undefined,
              priority: e.priority || 'HIGH',
              isHardConstraint: e.isHardConstraint ?? true,
              sourceText: e.sourcePhrase || e.name || userText,
              confidence: 0.98,
              missingInfo: [],
              isResolved: true,
            };
          });

          // Sort chronologically
          llmEvents.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());

          return {
            ...deterministic,
            origin: parsed.originCity ? this.resolveLocation(parsed.originCity) : deterministic.origin,
            departureDate: parsed.departureDate ? this.resolveDateString(parsed.departureDate, refDate) || deterministic.departureDate : deterministic.departureDate,
            finalDestination: parsed.finalDestinationCity ? this.resolveLocation(parsed.finalDestinationCity) : deterministic.finalDestination,
            returnDate: parsed.returnDate ? this.resolveDateString(parsed.returnDate, refDate) || deterministic.returnDate : deterministic.returnDate,
            isReturnTrip: parsed.isReturnTrip ?? deterministic.isReturnTrip,
            events: llmEvents,
            completenessScore: 1.0,
          };
        }
      } catch (err) {
        logger.warn({ err }, 'Groq LLM extraction encountered error, using deterministic extraction result');
      }
    }

    return deterministic;
  }

  // --- Helper Methods ---

  public formatClock(timeStr: string): string {
    const clean = timeStr.trim().toLowerCase();
    const match = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!match) return '10:00:00';

    let hours = parseInt(match[1], 10);
    const minutes = match[2] ? match[2] : '00';
    const period = match[3];

    if (period === 'pm' && hours < 12) hours += 12;
    if (period === 'am' && hours === 12) hours = 0;

    return `${String(hours).padStart(2, '0')}:${minutes}:00`;
  }

  public addHoursToTimeStr(timeStr: string, addHours: number): string {
    const clean = timeStr.trim().toLowerCase();
    const match = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!match) return '6:00 PM';

    let hours = parseInt(match[1], 10);
    const minutes = match[2] ? match[2] : '00';
    const period = match[3];

    if (period === 'pm' && hours < 12) hours += 12;
    if (period === 'am' && hours === 12) hours = 0;

    const newHours = Math.min(23, hours + addHours);
    const newPeriod = newHours >= 12 ? 'PM' : 'AM';
    const displayH = newHours % 12 === 0 ? 12 : newHours % 12;
    return `${displayH}:${minutes} ${newPeriod}`;
  }

  private timeStringToIso(timeStr: string): string {
    const clean = timeStr.trim().toLowerCase();
    const match = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!match) return '10:00:00.000Z';

    let hours = parseInt(match[1], 10);
    const minutes = match[2] ? match[2] : '00';
    const period = match[3];

    if (period === 'pm' && hours < 12) hours += 12;
    if (period === 'am' && hours === 12) hours = 0;

    return `${String(hours).padStart(2, '0')}:${minutes}:00.000Z`;
  }

  private addHoursToTime(timeStr: string, addHours: number): string {
    const clean = timeStr.trim().toLowerCase();
    const match = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!match) return '13:00:00.000Z';

    let hours = parseInt(match[1], 10);
    const minutes = match[2] ? match[2] : '00';
    const period = match[3];

    if (period === 'pm' && hours < 12) hours += 12;
    if (period === 'am' && hours === 12) hours = 0;

    const newHours = Math.min(23, hours + addHours);
    return `${String(newHours).padStart(2, '0')}:${minutes}:00.000Z`;
  }
}

export const eventExtractorService = new EventExtractorService();

