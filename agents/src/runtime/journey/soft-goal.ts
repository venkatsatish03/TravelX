/**
 * Soft arrival goals: the "Arrive at <place>" stage of a plain destination (no event or time). It marks when the
 * traveller arrives, not a deadline, so replans and heals may move it: an alternative may arrive any time up to
 * 20:00 that day (or up to the original arrival, if that was later), with no 30 min buffer. Trip events keep theirs.
 */
import { isSoftGoal, Stage } from '../../shared/contracts/journey.js';
import { istAt, istDateOf } from './ist-time.js';

export { isSoftGoal };

/** The arrival window a soft goal aims for (IST). */
export const SOFT_GOAL_WINDOW = { from: '09:00', to: '20:00' } as const;

type GoalLike = Pick<Stage, 'startAt'>;

/** The latest a replan or heal may arrive for a soft goal: 20:00 that day, or the original arrival if later. */
export function softGoalLatest(goal: GoalLike): string {
  const end = istAt(istDateOf(goal.startAt), SOFT_GOAL_WINDOW.to);
  return Date.parse(goal.startAt) > Date.parse(end) ? goal.startAt : end;
}

/** Whether an arrival time is inside the 09:00–20:00 window of the goal's day. */
export function inSoftWindow(goal: GoalLike, at: string): boolean {
  const day = istDateOf(goal.startAt);
  return Date.parse(at) >= Date.parse(istAt(day, SOFT_GOAL_WINDOW.from)) && Date.parse(at) <= Date.parse(istAt(day, SOFT_GOAL_WINDOW.to));
}

/** The goal moved to a new arrival time (same day, same place). */
export function moveSoftGoal<T extends Stage>(goal: T, at: string): T {
  return { ...goal, startAt: at, endAt: at, durationMin: 0, event: { ...goal.event!, at } };
}
