import { AppError } from '../shared/contracts/errors.js';
import type { ToolHandlers } from '../shared/contracts/tools.js';
import { Approval, Booking, CircleMember, TripVersion } from '../shared/models.js';
import { detailOf, findCommunityTrip, isPublic } from '../modules/community/community.service.js';
import { lastLocationsForFamily } from '../modules/location/location.service.js';
import { findTrip, travellersOf, tripDeadline, tripPoints } from '../modules/trips/trips.service.js';
import { travellerProfile } from '../modules/profile/profile.read.js';

type ReadToolName = 'get_trip' | 'get_bookings' | 'get_last_locations' | 'get_community_trip' | 'get_traveller_preferences';

export const readToolHandlers: Pick<ToolHandlers, ReadToolName> = {
  async get_trip(input) {
    const trip = await findTrip(input.tripId);
    const [latest, members] = await Promise.all([
      TripVersion.findOne({ tripId: trip._id }, { selectedPlanId: 1 }).sort({ version: -1 }).exec(),
      CircleMember.find({ tripId: trip._id, inviteStatus: 'accepted' }, { name: 1, role: 1 }).sort({ createdAt: 1 }).exec(),
    ]);
    const destination = trip.destinations[0];
    return {
      trip: {
        id: String(trip._id),
        slug: trip.slug ?? null,
        title: trip.title,
        kind: trip.kind,
        purpose: trip.purpose,
        status: trip.status,
        origin: { label: trip.origin.label, city: trip.origin.city },
        destination: destination ? { label: destination.label, city: destination.city } : null,
        ...tripPoints(trip),
        startDate: trip.startDate.toISOString(),
        endDate: trip.endDate.toISOString(),
        deadline: tripDeadline(trip),
        travellers: travellersOf(trip),
        budgetPerPerson: trip.budgetPerPerson ?? null,
        selectedPlanId: latest?.selectedPlanId ?? null,
      },
      circle: members.map((m) => ({ name: m.name, role: m.role })),
    };
  },

  async get_bookings(input) {
    const trip = await findTrip(input.tripId);
    const bookings = await Booking.find({ tripId: trip._id }).sort({ createdAt: 1 }).exec();
    const approvals = await Approval.find({ _id: { $in: bookings.flatMap((b) => (b.approvalId ? [b.approvalId] : [])) } }, { items: 1 }).exec();
    const titles = new Map(approvals.flatMap((a) => a.items.map((item) => [`${String(a._id)}:${item.legId}`, item.title] as const)));
    return {
      bookings: bookings.map((b) => ({
        id: String(b._id),
        legId: b.legId,
        kind: b.kind,
        title: b.title ?? titles.get(`${String(b.approvalId)}:${b.legId}`) ?? b.legId,
        status: b.status,
        provider: b.provider,
        amount: b.amount,
      })),
    };
  },

  async get_last_locations(input) {
    return { locations: await lastLocationsForFamily(await findTrip(input.tripId)) };
  },

  async get_community_trip(input) {
    const doc = await findCommunityTrip(input.communityTripId);
    if (!isPublic(doc)) throw new AppError('NOT_FOUND', `No community trip '${input.communityTripId}'`);
    const { isAuthor: _isAuthor, heldForReview: _held, ...view } = detailOf(doc, '');
    return { communityTrip: { ...view, isAuthor: false } };
  },

  async get_traveller_preferences(_input, ctx) {
    return travellerProfile(ctx.userId);
  },
};
