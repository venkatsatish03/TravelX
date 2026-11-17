import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import type { Leg } from '../../shared/contracts/plan.js';
import { emitToTrip } from '../../shared/sockets.js';
import { capabilityFor, webUrl } from '../../providers/registry.js';
import { assertTraveller, findTrip, getLatestPlans, travellersOf, tripKey } from '../trips/trips.service.js';
import { Approval, type BookableKind, type IApproval, type IApprovalItem } from './approvals.model.js';
import type { CreateApprovalBody } from './approvals.schemas.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';

export const APPROVAL_TTL_MS = 15 * 60 * 1000;
const BOOKABLE: ReadonlySet<string> = new Set<BookableKind>(['train', 'flight', 'stay']);

export interface ApprovalView {
  id: string;
  tripId: string;
  planId: string;
  version: number;
  items: IApprovalItem[];
  total: number;
  status: IApproval['status'];
  expiresAt: string;
  confirmedAt: string | null;
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

export function approvalView(approval: IApproval, tripId: string): ApprovalView {
  return {
    id: String(approval._id),
    tripId,
    planId: approval.planId,
    version: approval.version,
    items: approval.items.map(({ legId, kind, title, amount, provider }) => ({ legId, kind, title, amount, provider })),
    total: approval.total,
    status: approval.status,
    expiresAt: approval.expiresAt.toISOString(),
    confirmedAt: approval.confirmedAt?.toISOString() ?? null,
  };
}

function perPersonAmount(leg: Leg, selected: number | undefined): number | null {
  if (leg.options?.length) return leg.options[selected ?? 0]?.amount ?? null;
  return leg.amount ?? null;
}

function itemsFor(legs: Leg[], legIds: string[] | undefined, selections: Record<string, number>, travellers: number): IApprovalItem[] {
  const chosen = legIds ? legIds.map((id) => legs.find((l) => l.id === id) ?? id) : legs.filter((l) => BOOKABLE.has(l.kind));
  const problems: string[] = [];
  const items: IApprovalItem[] = [];
  for (const leg of chosen) {
    if (typeof leg === 'string') {
      problems.push(`No leg '${leg}' in this plan`);
      continue;
    }
    const amount = perPersonAmount(leg, selections[leg.id]);
    if (!BOOKABLE.has(leg.kind) || amount === null) {
      problems.push(`Leg '${leg.id}' is not bookable`);
      continue;
    }
    const kind = leg.kind as BookableKind;
    const handoffUrl = kind === 'stay' ? webUrl(leg.handoffUrl) : null;
    items.push({ legId: leg.id, kind, title: leg.title, amount: amount * travellers, provider: capabilityFor(kind).provider, ...(handoffUrl ? { handoffUrl } : {}) });
  }
  if (problems.length) throw new AppError('INVALID_SELECTION', 'Some legs cannot be approved', { problems });
  if (!items.length) throw new AppError('INVALID_SELECTION', 'This plan has no bookable legs');
  return items;
}

export async function createApproval(userId: string, body: CreateApprovalBody, idempotencyKey?: string): Promise<{ approval: ApprovalView; created: boolean }> {
  const trip = await findTrip(body.tripId);
  await assertTraveller(trip, userId);
  if (idempotencyKey) {
    const existing = await Approval.findOne({ userId, idempotencyKey }).exec();
    if (existing) return { approval: approvalView(existing, tripKey(trip)), created: false };
  }

  const latest = await getLatestPlans(tripKey(trip));
  const plan = latest.plans.plans.find((p) => p.id === body.planId);
  if (!plan) throw new AppError('INVALID_SELECTION', `No plan '${body.planId}' in the latest version`);
  const selections = latest.selectedPlanId === plan.id ? latest.selections : {};
  const items = itemsFor(plan.legs, body.legIds, selections, travellersOf(trip));

  try {
    const approval = await Approval.create({
      tripId: trip._id,
      userId,
      planId: plan.id,
      version: latest.version,
      items,
      total: items.reduce((sum, item) => sum + item.amount, 0),
      expiresAt: new Date(nowMs() + APPROVAL_TTL_MS),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    return { approval: approvalView(approval, tripKey(trip)), created: true };
  } catch (err) {
    if (!idempotencyKey || !isDuplicateKey(err)) throw err;
    const existing = await Approval.findOne({ userId, idempotencyKey }).exec();
    if (!existing) throw err;
    return { approval: approvalView(existing, tripKey(trip)), created: false };
  }
}

export async function ownApproval(userId: string, id: string): Promise<IApproval> {
  const approval = isValidObjectId(id) ? await Approval.findById(id).exec() : null;
  if (!approval || String(approval.userId) !== userId) throw new AppError('NOT_FOUND', `No approval '${id}'`);
  if (approval.status === 'pending' && approval.expiresAt.getTime() <= nowMs()) {
    approval.status = 'expired';
    await approval.save();
  }
  return approval;
}

async function keyOf(approval: IApproval): Promise<string> {
  return tripKey(await findTrip(String(approval.tripId)));
}

export async function getApproval(userId: string, id: string): Promise<ApprovalView> {
  const approval = await ownApproval(userId, id);
  return approvalView(approval, await keyOf(approval));
}

export async function confirmApproval(userId: string, id: string): Promise<ApprovalView> {
  const approval = await ownApproval(userId, id);
  const trip = await findTrip(String(approval.tripId));
  await assertTraveller(trip, userId);
  const key = tripKey(trip);
  if (approval.status === 'confirmed') return approvalView(approval, key);
  if (approval.status !== 'pending') throw new AppError('APPROVAL_EXPIRED', `Approval is ${approval.status}`, { status: approval.status });

  const confirmed = await Approval.findOneAndUpdate(
    { _id: approval._id, status: 'pending', expiresAt: { $gt: clockNow() } },
    { $set: { status: 'confirmed', confirmedAt: clockNow() } },
    { returnDocument: 'after' },
  ).exec();
  if (!confirmed) {
    const current = await ownApproval(userId, id);
    if (current.status === 'confirmed') return approvalView(current, key);
    throw new AppError('APPROVAL_EXPIRED', `Approval is ${current.status}`, { status: current.status });
  }
  const view = approvalView(confirmed, key);
  emitToTrip(key, 'approval.confirmed', { approvalId: view.id, tripId: key, planId: view.planId, total: view.total });
  return view;
}
