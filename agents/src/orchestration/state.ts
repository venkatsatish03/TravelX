/**
 * LangGraph-compatible state definitions and safe reducers for JOURNEY AI Engine in TypeScript.
 */

import { Annotation } from '@langchain/langgraph';
import { z } from 'zod';

export function mergeAgentOutputs(
  current: Record<string, unknown> = {},
  update: Record<string, unknown> = {},
): Record<string, unknown> {
  const merged = { ...current };
  if (!update) return merged;

  for (const [key, value] of Object.entries(update)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      merged[key] &&
      typeof merged[key] === 'object' &&
      !Array.isArray(merged[key])
    ) {
      // Safe deep merge per agent output key
      merged[key] = {
        ...(merged[key] as Record<string, unknown>),
        ...(value as Record<string, unknown>),
      };
    } else {
      merged[key] = value;
    }
  }

  return merged;
}

export function appendUniqueStrings(current: string[] = [], incoming: string[] = []): string[] {
  const res = [...current];
  if (!incoming) return res;

  for (const item of incoming) {
    if (item && !res.includes(item)) {
      res.push(item);
    }
  }
  return res;
}

export function appendSources(
  current: Array<Record<string, unknown>> = [],
  incoming: Array<Record<string, unknown>> = [],
): Array<Record<string, unknown>> {
  const res = [...current];
  if (!incoming) return res;

  const existingKeys = new Set(res.map(s => `${String(s.agent || '')}:${String(s.source || '')}`));

  for (const item of incoming) {
    const key = `${String(item.agent || '')}:${String(item.source || '')}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      res.push(item);
    }
  }

  return res;
}

export const TravelStateSchema = z.object({
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  query: z.string(),
  intent: z.string().nullable().default(null),
  targetAgent: z.string().nullable().default(null),
  targetAgents: z.array(z.string()).default([]),
  executedAgents: z.array(z.string()).default([]),
  executionMode: z.enum(['single', 'multi', 'unsupported', 'ambiguous']).default('single'),
  isAmbiguous: z.boolean().default(false),
  conversationHistory: z.array(z.record(z.unknown())).default([]),
  userContext: z.record(z.unknown()).default({}),
  tripContext: z.record(z.unknown()).default({}),
  agentOutputs: z.record(z.unknown()).default({}),
  sourceMetadata: z.array(z.record(z.unknown())).default([]),
  executionStatus: z.string().default('pending'),
  errors: z.array(z.string()).default([]),
  requiresUserApproval: z.boolean().default(false),
  finalResponse: z.string().nullable().default(null),
});

export type TravelStateData = z.infer<typeof TravelStateSchema>;

/**
 * LangGraph.js Annotation Root representing the global workflow state.
 */
export const TravelStateAnnotation = Annotation.Root({
  userId: Annotation<string>(),
  sessionId: Annotation<string>(),
  query: Annotation<string>(),
  intent: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  targetAgent: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  targetAgents: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  executedAgents: Annotation<string[]>({
    reducer: appendUniqueStrings,
    default: () => [],
  }),
  executionMode: Annotation<'single' | 'multi' | 'unsupported' | 'ambiguous'>({
    reducer: (_, next) => next,
    default: () => 'single',
  }),
  isAmbiguous: Annotation<boolean>({
    reducer: (_, next) => next,
    default: () => false,
  }),
  conversationHistory: Annotation<Array<Record<string, unknown>>>({
    reducer: (curr, next) => (next ? [...curr, ...next] : curr),
    default: () => [],
  }),
  userContext: Annotation<Record<string, unknown>>({
    reducer: (curr, next) => ({ ...curr, ...next }),
    default: () => ({}),
  }),
  tripContext: Annotation<Record<string, unknown>>({
    reducer: (curr, next) => ({ ...curr, ...next }),
    default: () => ({}),
  }),
  agentOutputs: Annotation<Record<string, unknown>>({
    reducer: mergeAgentOutputs,
    default: () => ({}),
  }),
  sourceMetadata: Annotation<Array<Record<string, unknown>>>({
    reducer: appendSources,
    default: () => [],
  }),
  executionStatus: Annotation<string>({
    reducer: (_, next) => next,
    default: () => 'pending',
  }),
  errors: Annotation<string[]>({
    reducer: appendUniqueStrings,
    default: () => [],
  }),
  requiresUserApproval: Annotation<boolean>({
    reducer: (_, next) => next,
    default: () => false,
  }),
  finalResponse: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
});

export type TravelState = typeof TravelStateAnnotation.State;

export function createInitialState(
  userId: string,
  sessionId: string,
  query: string,
  userContext?: Record<string, unknown>,
  tripContext?: Record<string, unknown>,
  targetAgent?: string | null,
  targetAgents?: string[],
): TravelState {
  const initialTargetAgents = targetAgents ? [...targetAgents] : [];
  if (targetAgent && !initialTargetAgents.includes(targetAgent)) {
    initialTargetAgents.push(targetAgent);
  }

  return {
    userId,
    sessionId,
    query,
    intent: null,
    targetAgent: targetAgent ?? null,
    targetAgents: initialTargetAgents,
    executedAgents: [],
    executionMode: initialTargetAgents.length > 1 ? 'multi' : 'single',
    isAmbiguous: false,
    conversationHistory: [],
    userContext: userContext ?? {},
    tripContext: tripContext ?? {},
    agentOutputs: {},
    sourceMetadata: [],
    executionStatus: 'pending',
    errors: [],
    requiresUserApproval: false,
    finalResponse: null,
  };
}
