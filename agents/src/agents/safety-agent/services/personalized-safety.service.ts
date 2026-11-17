import { getLogger } from '../../../core/logger.js';
import { TravelerProfileContext } from '../types.js';

const logger = getLogger('PersonalizedSafetyService');

export class PersonalizedSafetyService {
  generatePrecautions(
    country: string,
    profile?: TravelerProfileContext,
    timeOfDay: 'day' | 'night' | 'any' = 'any',
  ): string[] {
    logger.debug(
      `Generating tailored safety precautions for ${country} (Profile: ${profile?.travelerType ?? 'standard'})`,
    );
    const precautions: string[] = [];

    // If no profile specified, return standard universal precautions
    if (!profile) {
      precautions.push(
        'Universal Precaution: Keep digital copies of passport, visa, and travel insurance accessible offline.',
      );
      precautions.push(
        'Universal Precaution: Avoid leaving mobile devices or personal items unattended on tables or counters in public venues.',
      );
      return precautions;
    }

    // 1. Family with Children Profile
    if (profile.travelerType === 'family' || profile.hasChildren) {
      precautions.push(
        'Family Safety Precaution: Keep an emergency contact card with hotel address and primary phone numbers in each child’s pocket or backpack.',
      );
      precautions.push(
        'Child Transit Caution: Establish a designated visual meeting spot (e.g. customer service kiosk or station entrance) immediately upon entering crowded transport hubs or theme parks.',
      );
      precautions.push(
        'Pediatric Health: Confirm the location and contact number for pediatric emergency care and after-hours pediatrician services near your accommodation.',
      );
      precautions.push(
        'Family Logistics: Allow extra transit buffer time when traveling with small children to avoid separation in high-traffic boarding gates and station platforms.',
      );
    }

    // 2. Solo Traveler Profile
    if (profile.travelerType === 'solo') {
      precautions.push(
        'Solo Traveler Precaution: Share a daily live itinerary and hotel location check-in with a designated emergency contact.',
      );
      precautions.push(
        'Digital Discretion: Delay posting live location updates or venue check-ins to public social media accounts until after departing.',
      );
    }

    // 3. Solo Traveler Walking
    if (profile.travelerType === 'solo' && profile.travelMode === 'walking') {
      precautions.push(
        'Solo Walking Precaution: When navigating on foot, stay on well-lit primary pedestrian routes and avoid wearing noise-canceling headphones to preserve situational awareness.',
      );
      precautions.push(
        'Nighttime Walking Caution: If returning late on foot, avoid unlit side alleys or following unsolicited street promoters; consider verified transport alternatives.',
      );
    } else if (profile.travelMode === 'walking') {
      precautions.push(
        'Pedestrian Precaution: Stay mindful of local traffic directions and cross only at marked pedestrian crossings, especially in unfamiliar left-hand or right-hand traffic jurisdictions.',
      );
    }

    // 4. Public Transit Traveler Profile
    if (profile.travelMode === 'public_transit') {
      precautions.push(
        'Public Transit Precaution: Keep backpacks and bags zipped and held in front of you during crowded train boarding and transit platform movement.',
      );
      precautions.push(
        'Platform Safety: Stand behind tactile platform safety lines and remain vigilant around turnstiles and ticket barriers where distraction theft can occur.',
      );
      precautions.push(
        'Transit Scheduling: Confirm the last scheduled train and bus departures for your route to avoid being stranded late at night.',
      );
    }

    // 5. Senior Traveler Profile
    if (profile.travelerType === 'senior') {
      precautions.push(
        'Senior Traveler: Keep essential prescription medications and medical summaries in your carry-on bag, along with their generic international drug names.',
      );
      precautions.push(
        'Transit Accessibility: Check in advance for stations with elevator and escalator access, as older subway systems often require climbing stairs.',
      );
    }

    // 6. Accessibility Needs
    if (profile.accessibilityNeeds && profile.accessibilityNeeds.length > 0) {
      precautions.push(
        `Accessibility Consideration: Verify step-free access and barrier-free facilities for: ${profile.accessibilityNeeds.join(', ')}.`,
      );
    }

    // 7. Night Travel Precautions
    if (timeOfDay === 'night' || profile.plannedNightTravel) {
      precautions.push(
        'Night Travel Precaution: Limit street cash withdrawals and prioritize ATMs located inside secure banking vestibules during daytime operating hours.',
      );
      precautions.push(
        'Nightlife Vigilance: Never accept open drinks from strangers and verify beverage prices before ordering in nightlife entertainment districts.',
      );
    }

    // 8. Vehicle Rental
    if (profile.travelMode === 'rental_car') {
      precautions.push(
        'Vehicle Security: Never leave bags, electronics, or travel documents visible inside an unattended parked vehicle.',
      );
    }

    // Fallback baseline if no specific profile conditions added
    if (precautions.length === 0) {
      precautions.push(
        'Universal Precaution: Keep digital copies of passport, visa, and travel insurance accessible offline.',
      );
      precautions.push(
        'Universal Precaution: Maintain routine personal vigilance in crowded urban areas.',
      );
    }

    return precautions;
  }
}

export const personalizedSafetyService = new PersonalizedSafetyService();
