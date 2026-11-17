import { Collection, Document } from 'mongodb';
import { mongoManager } from '../mongodb.js';

export interface TripDocument extends Document {
  _id: string;
  userId: string;
  destination: string;
  status: 'planning' | 'active' | 'completed' | 'cancelled';
  startDate?: string;
  endDate?: string;
  itinerary?: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}

export class TripRepository {
  private getCollection(): Collection<TripDocument> {
    return mongoManager.getDatabase().collection<TripDocument>('trips');
  }

  async getById(tripId: string): Promise<TripDocument | null> {
    if (!mongoManager.isConnected()) return null;
    try {
      return await this.getCollection().findOne({ _id: tripId });
    } catch {
      return null;
    }
  }

  async getActiveUserTrip(userId: string): Promise<TripDocument | null> {
    if (!mongoManager.isConnected()) return null;
    try {
      return await this.getCollection().findOne({ userId, status: 'active' });
    } catch {
      return null;
    }
  }

  async save(trip: TripDocument): Promise<void> {
    if (!mongoManager.isConnected()) return;
    await this.getCollection().updateOne({ _id: trip._id }, { $set: trip }, { upsert: true });
  }
}

export const tripRepository = new TripRepository();
