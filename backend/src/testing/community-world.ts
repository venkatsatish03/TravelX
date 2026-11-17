import { Types } from 'mongoose';
import type { Leg, TripPlans } from '../shared/contracts/plan.js';
import { Booking, Trip } from '../shared/models.js';
import { savePlanVersion, selectPlan } from '../modules/trips/trips.service.js';
import { STAY_OPTIONS } from './booking-world.js';
import { circleWorld, type CircleWorld } from './circle-world.js';
import { samplePlans } from './plans.js';

export const BOOKING_REF = 'PNRX4521';
export const PLANNED_PER_PERSON = 1675 + STAY_OPTIONS[1]!.amount;

export interface CommunityWorld extends CircleWorld {
  home: { lat: number; lng: number; label: string };
}

function sharedPlans(tripId: string, home: { lat: number; lng: number; label: string }): TripPlans {
  const legs: Leg[] = [
    {
      id: 'first-mile',
      kind: 'road',
      title: 'To Hyderabad Deccan',
      subtitle: `From ${home.label} · Ravi drives, call +91 98765 43210`,
      state: 'Not booked',
      amount: null,
      from: { name: home.label, lat: home.lat, lng: home.lng },
      to: { name: 'Hyderabad Deccan', lat: 17.3924, lng: 78.4674 },
    },
    {
      id: 'main',
      kind: 'train',
      title: '12760 Charminar Exp',
      subtitle: `18:10 → 07:00 · 2A · PNR 4521983761 · ref ${BOOKING_REF} · Mum meets us`,
      state: 'Estimate',
      amount: 1675,
      from: { name: 'Hyderabad Deccan', lat: 17.3924, lng: 78.4674 },
      to: { name: 'Chennai Egmore', lat: 13.0777, lng: 80.2613 },
    },
    { id: 'stay', kind: 'stay', title: 'Sample Hotel', subtitle: '1 night', state: 'Quote', amount: 3000, options: STAY_OPTIONS, to: { name: 'Sample Hotel', lat: 13.06, lng: 80.25 } },
  ];
  const base = samplePlans(tripId);
  return { ...base, travellers: 2, plans: base.plans.map((plan) => ({ ...plan, total: 1675 + 3000, costs: [{ label: 'Train', amount: 1675 }, { label: 'Hotel', amount: 3000 }], legs })) };
}

export async function communityWorld(slug = 'family-trip'): Promise<CommunityWorld> {
  const w = await circleWorld(slug);
  const trip = await Trip.findById(w.tripObjectId).orFail().exec();
  const home = { lat: trip.origin.lat, lng: trip.origin.lng, label: trip.origin.label };
  const plans = sharedPlans(w.tripId, home);
  await savePlanVersion(w.tripId, plans, w.owner);
  await selectPlan(w.tripId, plans.plans[0]!.id, { stay: 1 });
  await Booking.create({
    tripId: trip._id,
    userId: w.owner,
    approvalId: new Types.ObjectId(),
    legId: 'main',
    kind: 'train',
    provider: 'irctc',
    status: 'confirmed',
    reference: BOOKING_REF,
    amount: 3350,
    idempotencyKey: 'community-world-booking',
  });
  return { ...w, home };
}
