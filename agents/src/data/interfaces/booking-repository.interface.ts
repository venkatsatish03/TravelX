import { IBooking } from '../models/booking.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IBookingRepository {
  getById(bookingId: string, context?: RepositoryContext): Promise<IBooking | null>;
  listByTripId(tripId: string, context?: RepositoryContext): Promise<IBooking[]>;
  save(booking: IBooking, context?: RepositoryContext): Promise<IBooking>;
}

