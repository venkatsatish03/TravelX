import { Collection, Document } from 'mongodb';
import { mongoManager } from '../mongodb.js';

export interface UserPreferencesDocument extends Document {
  _id: string; // userId
  dietaryRestrictions: string[];
  budgetLevel?: 'budget' | 'moderate' | 'luxury';
  travelPace?: 'relaxed' | 'moderate' | 'fast';
  interests?: string[];
  updatedAt?: Date;
}

export class PreferenceRepository {
  private getCollection(): Collection<UserPreferencesDocument> {
    return mongoManager.getDatabase().collection<UserPreferencesDocument>('preferences');
  }

  async getByUserId(userId: string): Promise<UserPreferencesDocument | null> {
    if (!mongoManager.isConnected()) return null;
    try {
      return await this.getCollection().findOne({ _id: userId });
    } catch {
      return null;
    }
  }

  async save(prefs: UserPreferencesDocument): Promise<void> {
    if (!mongoManager.isConnected()) return;
    await this.getCollection().updateOne({ _id: prefs._id }, { $set: prefs }, { upsert: true });
  }
}

export const preferenceRepository = new PreferenceRepository();
