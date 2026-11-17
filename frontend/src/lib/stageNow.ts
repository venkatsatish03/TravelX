import type { Journey, JourneyStage } from '../api/types';
import { sortStages } from './journeyStages';
import { dayOf, timeOf } from './journeyText';

export interface TripNow {
  stage: JourneyStage | null;
  label: string;
}

export function tripNow(journey: Journey, now = Date.now()): TripNow {
  const stages = sortStages(journey.stages);
  const onBoard = stages.find((s) => s.status === 'on_board');
  if (onBoard) return { stage: onBoard, label: `On board · arrives ${timeOf(onBoard.endAt)}` };
  const current = stages.find((s) => Date.parse(s.startAt) <= now && now < Date.parse(s.endAt) && s.status !== 'done');
  if (current) return { stage: current, label: `Now · until ${timeOf(current.endAt)}` };
  const next = stages.find((s) => Date.parse(s.startAt) > now && s.status !== 'done' && s.status !== 'took_other');
  if (next) return { stage: next, label: `Next · ${dayOf(next.startAt)} ${timeOf(next.startAt)}` };
  return { stage: null, label: 'Trip finished' };
}
