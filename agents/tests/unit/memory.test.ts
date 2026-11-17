import { describe, it, expect, beforeEach } from 'vitest';
import { memoryService } from '../../src/runtime/memory/memory.service.js';
import { repositoryContainer } from '../../src/data/container/container.js';

describe('Shared Memory Service & 5-Tier Memory Classification', () => {
  beforeEach(async () => {
    repositoryContainer.resetAll();
  });

  it('records and retrieves working memory with user isolation', async () => {
    await memoryService.saveWorkingMemory('usr_test_nizampet_01', 'step_context', 'Step 1 complete', 60);

    const memories = await memoryService.retrieveMemories({
      userId: 'usr_test_nizampet_01',
      category: 'WORKING'
    });

    expect(memories.length).toBeGreaterThan(0);
    const found = memories.find((m) => m.key === 'work_step_context');
    expect(found).toBeDefined();
    expect(found?.content).toBe('Step 1 complete');
    expect(found?.userId).toBe('usr_test_nizampet_01');

    // Multi-user isolation: Another user cannot see this memory
    const otherUserMemories = await memoryService.retrieveMemories({
      userId: 'usr_test_family_02',
      category: 'WORKING'
    });
    expect(otherUserMemories.some((m) => m.key === 'work_step_context')).toBe(false);
  });

  it('records episodic and semantic memories', async () => {
    await memoryService.recordEpisodicMemory(
      'usr_test_nizampet_01',
      'trp_nizampet_chennai_visa_01',
      'security_checkpoint',
      'Arrived 120 mins early as advised, smooth security clearance'
    );

    const episodic = await memoryService.retrieveMemories({
      userId: 'usr_test_nizampet_01',
      category: 'EPISODIC'
    });

    expect(episodic.length).toBeGreaterThan(0);
    expect(episodic[0]?.tripId).toBe('trp_nizampet_chennai_visa_01');
    expect(episodic[0]?.content).toContain('Arrived 120 mins early');

    // Semantic memory
    await memoryService.saveSemanticMemory(
      'usr_test_nizampet_01',
      'metro_transit_speed',
      'Chennai Metro Blue line takes 35 mins from Airport to Anna Salai'
    );

    const semantic = await memoryService.retrieveMemories({
      userId: 'usr_test_nizampet_01',
      category: 'SEMANTIC'
    });

    expect(semantic.length).toBeGreaterThan(0);
    expect(semantic[0]?.content).toContain('Chennai Metro Blue line');
  });

  it('records user preferences and learning audit entries', async () => {
    await memoryService.saveUserPreference('usr_test_nizampet_01', 'dietary_strictness', 'JAIN_NO_ROOT_VEG');
    await memoryService.recordLearningAudit(
      'usr_test_nizampet_01',
      'PREFERENCE_UPDATE',
      'User updated preference to Jain dietary requirements'
    );

    const prefs = await memoryService.retrieveMemories({
      userId: 'usr_test_nizampet_01',
      category: 'USER_PREFERENCE'
    });
    expect(prefs.length).toBeGreaterThan(0);

    const audits = await memoryService.retrieveMemories({
      userId: 'usr_test_nizampet_01',
      category: 'LEARNING_HISTORY'
    });
    expect(audits.length).toBeGreaterThan(0);
  });
});

