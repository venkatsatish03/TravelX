import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { SafetyOutput } from '../schemas.js';

const logger = getLogger('SafetyRepository');

export interface SafetyAssessmentRecord extends Document {
  _id?: string;
  userId?: string;
  destination: {
    country: string | null;
    city: string | null;
    area: string | null;
  };
  overallRisk: {
    level: string;
    explanation: string;
    confidence: string;
  };
  assessedAt: Date;
  status: string;
  sourcesCount: number;
  recommendationsCount: number;
  providerStatus: Record<string, string>;
  rawAssessment?: Partial<SafetyOutput>;
}

export class SafetyRepository {
  private getCollection(): Collection<SafetyAssessmentRecord> | null {
    if (!mongoManager.isConnected()) {
      return null;
    }
    return mongoManager.getDatabase().collection<SafetyAssessmentRecord>('safety_assessments');
  }

  async saveAssessment(assessment: SafetyOutput, userId?: string): Promise<string | null> {
    const col = this.getCollection();
    if (!col) {
      logger.debug('MongoDB offline; skipping safety assessment persistence');
      return null;
    }

    try {
      const record: SafetyAssessmentRecord = {
        userId: userId || 'anonymous',
        destination: assessment.destination,
        overallRisk: assessment.overallRisk,
        assessedAt: new Date(assessment.lastCheckedAt),
        status: assessment.status,
        sourcesCount: assessment.sources.length,
        recommendationsCount: assessment.recommendations.length,
        providerStatus: {
          advisories: assessment.governmentAdvisories.length > 0 ? 'available' : 'none_found',
          emergencyContacts: assessment.emergencyContacts.length > 0 ? 'available' : 'none_found',
          scams: assessment.localScams.length > 0 ? 'available' : 'none_found',
        },
        rawAssessment: {
          overallRisk: assessment.overallRisk,
          riskFactors: assessment.riskFactors,
          limitations: assessment.limitations,
        },
      };

      const result = await col.insertOne(record);
      logger.debug(`Safety assessment persisted with ID: ${result.insertedId.toString()}`);
      return result.insertedId.toString();
    } catch (err) {
      logger.warn(`Failed to persist safety assessment: ${(err as Error).message}`);
      return null;
    }
  }

  async getLatestAssessment(
    country: string,
    city?: string,
  ): Promise<SafetyAssessmentRecord | null> {
    const col = this.getCollection();
    if (!col) return null;

    try {
      const filter: Record<string, unknown> = {
        'destination.country': new RegExp(`^${country}$`, 'i'),
      };
      if (city) {
        filter['destination.city'] = new RegExp(`^${city}$`, 'i');
      }

      return await col.findOne(filter, { sort: { assessedAt: -1 } });
    } catch (err) {
      logger.warn(`Failed to fetch latest safety assessment: ${(err as Error).message}`);
      return null;
    }
  }
}

export const safetyRepository = new SafetyRepository();
