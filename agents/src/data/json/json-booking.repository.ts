import { JsonBaseRepository } from './json-base.repository.js';
import { IBooking, BookingSchema } from '../models/booking.types.js';
import { IBookingRepository } from '../interfaces/booking-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonBookingRepository extends JsonBaseRepository<IBooking, string> implements IBookingRepository {
  constructor(fixtureFileName: string = 'bookings.json') {
    super('Booking', 'bookingId', fixtureFileName, BookingSchema);
  }

  public async getById(bookingId: string, context?: RepositoryContext): Promise<IBooking | null> {
    return this.findById(bookingId, context);
  }

  public async listByTripId(tripId: string, context?: RepositoryContext): Promise<IBooking[]> {
    return this.findMany((b) => b.tripId === tripId, context);
  }
}

export const jsonBookingRepository = new JsonBookingRepository();

