import { describe, it, expect, beforeEach } from 'vitest';
import { rslService } from '../../src/runtime/rsl/rsl-service.js';
import { repositoryContainer } from '../../src/data/container/container.js';

describe('Shared Recursive Self Learning (RSL) Framework', () => {
  beforeEach(async () => {
    repositoryContainer.resetAll();
  });

  it('records explicit user instructions and marks them active with versioning', async () => {
    // 1. Ingest initial preference
    const recordV1 = await rslService.ingestFeedback({
      userId: 'usr_test_nizampet_01',
      agent: 'itinerary_agent',
      rating: 5,
      feedbackText: 'I always require a 120-minute buffer for visa interviews',
      category: 'PREFERENCE_CORRECTION',
      explicitPreferenceUpdate: {
        key: 'TEST_VISA_BUFFER_MINS',
        value: 120
      }
    });

    expect(recordV1).not.toBeNull();
    expect(recordV1?.version).toBe(1);
    expect(recordV1?.status).toBe('ACTIVE');

    // 2. Ingest updated preference (e.g. increase to 150 mins)
    const recordV2 = await rslService.ingestFeedback({
      userId: 'usr_test_nizampet_01',
      agent: 'itinerary_agent',
      rating: 5,
      feedbackText: 'Increase my consulate buffer to 150 minutes',
      category: 'PREFERENCE_CORRECTION',
      explicitPreferenceUpdate: {
        key: 'TEST_VISA_BUFFER_MINS',
        value: 150
      }
    });

    expect(recordV2?.version).toBe(2);
    expect(recordV2?.status).toBe('ACTIVE');

    // 3. Verify that querying returns the latest active version
    const activeRules = await repositoryContainer.learningRepository.getActiveRecordsForUser(
      'usr_test_nizampet_01',
      'itinerary_agent'
    );
    const consulateRule = activeRules.find((r) => r.patternKey === 'TEST_VISA_BUFFER_MINS');
    expect(consulateRule?.version).toBe(2);
    expect((consulateRule?.patternValue as Record<string, unknown>).value).toBe(150);
  });

  it('stages collective patterns and requires evaluation before activation', async () => {
    const record = await rslService.ingestFeedback({
      userId: 'usr_test_nizampet_01',
      agent: 'itinerary_agent',
      rating: 5,
      feedbackText: 'Security check at Anna Salai was 75 minutes',
      category: 'VERIFIED_OUTCOME',
      verifiedOutcome: {
        location: 'Anna Salai US Consulate',
        avgWaitMinutes: 75
      }
    });

    expect(record).not.toBeNull();
    expect(record?.scope).toBe('COLLECTIVE_ANONYMIZED');
    expect(record?.status).toBe('STAGED'); // Cannot be active without evaluation

    const rollbackMgr = rslService.rollback;

    // Fail evaluation
    await rollbackMgr.evaluateAndActivate(record!.recordId, false, 0.45, 'system_evaluator');
    let fetched = await repositoryContainer.learningRepository.getById(record!.recordId);
    expect(fetched?.status).toBe('REJECTED');

    // Re-stage and pass evaluation
    const staged2 = await rslService.ingestFeedback({
      userId: 'usr_test_nizampet_01',
      agent: 'itinerary_agent',
      rating: 5,
      feedbackText: 'Security check at Anna Salai was 75 minutes',
      category: 'VERIFIED_OUTCOME',
      verifiedOutcome: {
        location: 'Anna Salai US Consulate',
        avgWaitMinutes: 75
      }
    });

    await rollbackMgr.evaluateAndActivate(staged2!.recordId, true, 0.94, 'system_evaluator');
    fetched = await repositoryContainer.learningRepository.getById(staged2!.recordId);
    expect(fetched?.status).toBe('ACTIVE');

    // Test rollback
    await rollbackMgr.rollback(staged2!.recordId, 'admin_user', 'Detected regression in wait time model');
    fetched = await repositoryContainer.learningRepository.getById(staged2!.recordId);
    expect(fetched?.status).toBe('ROLLED_BACK');
  });
});
