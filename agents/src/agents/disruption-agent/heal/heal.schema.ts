/**
 * Request shape for replan mode with action 'heal'.
 *
 * The backend sends mode 'replan', context.currentJourney and
 * context.change = { stageId, action: 'heal', signal, reason }.
 *
 * The shared ReplanChange in backend/src/shared/contracts/agent.ts only lists
 * 'alternative' | 'remove' today, so the heal shape is checked here until the
 * backend contract carries it.
 */
import { z } from 'zod';

export const HealSignalKind = z.enum(['delay', 'cancel', 'running_late', 'weather']);
export type HealSignalKind = z.infer<typeof HealSignalKind>;

export const HealSignal = z
  .object({
    kind: HealSignalKind,
    minutes: z.number().int().nonnegative().optional(),
    source: z.string().min(1).optional(),
  })
  .refine(s => (s.kind !== 'delay' && s.kind !== 'running_late') || s.minutes !== undefined, {
    path: ['minutes'],
    message: 'delay and running_late signals need minutes',
  });
export type HealSignal = z.infer<typeof HealSignal>;

export const HealChange = z.object({
  stageId: z.string().min(1),
  action: z.literal('heal'),
  signal: HealSignal,
  reason: z.string().trim().max(500).optional(),
});
export type HealChange = z.infer<typeof HealChange>;

/** Stage statuses the backend may attach to a stage. Only these two freeze a stage. */
export const FROZEN_STATUSES = ['on_board', 'done'] as const;

export function isHealChange(change: unknown): boolean {
  return (
    typeof change === 'object' &&
    change !== null &&
    (change as { action?: unknown }).action === 'heal'
  );
}
