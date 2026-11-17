import { Collection, Document } from 'mongodb';
import { mongoManager } from '../mongodb.js';

export interface UserProfileDocument extends Document {
  _id: string;
  name?: string;
  email?: string;
  preferredLanguage?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export class UserRepository {
  private getCollection(): Collection<UserProfileDocument> {
    return mongoManager.getDatabase().collection<UserProfileDocument>('users');
  }

  async getById(userId: string): Promise<UserProfileDocument | null> {
    if (!mongoManager.isConnected()) return null;
    try {
      return await this.getCollection().findOne({ _id: userId });
    } catch {
      return null;
    }
  }

  async save(user: UserProfileDocument): Promise<void> {
    if (!mongoManager.isConnected()) return;
    await this.getCollection().updateOne({ _id: user._id }, { $set: user }, { upsert: true });
  }
}

export const userRepository = new UserRepository();
