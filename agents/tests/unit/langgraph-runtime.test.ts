import { describe, it, expect } from 'vitest';
import { StateGraph, START, END, Annotation } from '@langchain/langgraph';
import { SharedGraphBuilder, devMemorySaver } from '../../src/runtime/langgraph/graph-builder.js';
import { BaseAgentStateAnnotation } from '../../src/runtime/langgraph/state.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';

describe('LangGraph Shared Runtime & MemorySaver Checkpointing', () => {
  const mockRequest: AgentRequest = {
    requestId: '44444444-4444-4444-8444-444444444444',
    userId: 'usr_test_nizampet_01',
    agent: 'itinerary_agent',
    userMessage: 'Test graph execution',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'test@example.com',
      role: 'TRAVELER',
      consentedScopes: [],
      timezone: 'UTC',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      party: { adults: 1, children: 0, elderly: 0 },
      constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] }
    },
    explicitActionApprovals: [],
    metadata: {}
  };

  it('compiles and executes a multi-node StateGraph with checkpointing', async () => {
    const CustomAnnotation = Annotation.Root({
      ...BaseAgentStateAnnotation.spec,
      stepLog: Annotation<string[]>({
        reducer: (prev, next) => [...prev, ...next],
        default: () => []
      })
    });
    type CustomState = typeof CustomAnnotation.State;

    const builder = new StateGraph(CustomAnnotation)
      .addNode(
        'step_one',
        SharedGraphBuilder.wrapNode<CustomState>('step_one', async () => {
          return { stepLog: ['step_1_done'] };
        })
      )
      .addNode(
        'step_two',
        SharedGraphBuilder.wrapNode<CustomState>('step_two', async () => {
          return { stepLog: ['step_2_done'] };
        })
      )
      .addEdge(START, 'step_one')
      .addEdge('step_one', 'step_two')
      .addEdge('step_two', END);

    const app = builder.compile({
      checkpointer: devMemorySaver
    });

    const threadId = 'test_thread_checkpoint_01';
    const result = await app.invoke(
      {
        request: mockRequest,
        threadId,
        iterationCount: 0,
        maxIterations: 3,
        qualityScore: 1.0,
        warnings: [],
        sources: []
      },
      {
        configurable: { thread_id: threadId }
      }
    );

    expect(result.stepLog).toEqual(['step_1_done', 'step_2_done']);

    // Checkpoint verification: State is preserved under threadId in devMemorySaver
    const stateTuple = await devMemorySaver.getTuple({
      configurable: { thread_id: threadId }
    });
    expect(stateTuple).not.toBeNull();
    expect(stateTuple?.checkpoint).toBeDefined();
  });

  it('captures unhandled node errors gracefully inside state.error rather than crashing', async () => {
    const ErrorAnnotation = Annotation.Root({
      ...BaseAgentStateAnnotation.spec
    });

    const builder = new StateGraph(ErrorAnnotation)
      .addNode(
        'faulty_node',
        SharedGraphBuilder.wrapNode('faulty_node', async () => {
          throw new Error('Simulated upstream provider outage');
        })
      )
      .addEdge(START, 'faulty_node')
      .addEdge('faulty_node', END);

    const app = builder.compile({ checkpointer: devMemorySaver });
    const threadId = 'test_thread_error_01';

    const result = await app.invoke(
      {
        request: mockRequest,
        threadId,
        iterationCount: 0,
        maxIterations: 3,
        qualityScore: 0,
        warnings: [],
        sources: []
      },
      {
        configurable: { thread_id: threadId }
      }
    );

    expect(result.error).not.toBeNull();
    expect(result.error?.code).toBe('INTERNAL_EXECUTION_ERROR');
    expect(result.error?.message).toContain('Simulated upstream provider outage');
  });
});
