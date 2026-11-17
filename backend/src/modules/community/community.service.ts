import { isValidObjectId, type QueryFilter } from 'mongoose';
import type { CommunityCosts, CommunityTripDetail, CommunityTripSummary, Experience } from '../../shared/contracts/community.js';
import { AppError } from '../../shared/contracts/errors.js';
import { isDuplicateKeyError } from '../../shared/batch.js';
import { Trip, User, type ITrip } from '../../shared/models.js';
import { istDate, todayIst } from '../../providers/live/ist.js';
import { assertCleanContent } from '../moderation/moderation.service.js';
import { assertTripMember } from '../trips/trips.service.js';
import { buildDraft } from './community.draft.js';
import { CommunityTrip, Follow, type ICommunityTrip } from './community.model.js';
import type { CommunityPatch, SearchQuery } from './community.schemas.js';
import { now as clockNow } from '../../shared/clock.js';

export type CommunitySummary = CommunityTripSummary;
export type CommunityDetail = CommunityTripDetail;

function costsOf(doc: ICommunityTrip): CommunityCosts {
  const actual = doc.costs.actual ?? null;
  return { planned: doc.costs.planned, actual, label: actual === null ? 'planned' : 'actual' };
}

export function summaryOf(doc: ICommunityTrip, viewerId: string): CommunitySummary {
  return {
    id: String(doc._id),
    version: doc.version,
    status: doc.status,
    title: doc.title,
    origin: doc.origin,
    destination: doc.destination,
    durationDays: doc.durationDays,
    season: doc.season,
    travelStyle: doc.travelStyle,
    group: doc.group,
    transportModes: doc.transportModes,
    interests: doc.interests,
    costs: costsOf(doc),
    experience: doc.experience ?? null,
    authorDisplay: doc.authorDisplay ?? null,
    publishedAt: doc.publishedAt ? doc.publishedAt.toISOString() : null,
    followers: doc.followers,
    clones: doc.clones,
    isAuthor: isAuthor(doc, viewerId),
  };
}

export function detailOf(doc: ICommunityTrip, viewerId: string): CommunityDetail {
  const itinerary = doc.itinerary.map((leg) => {
    const { kind, title, subtitle, amount, from, to } = leg;
    return { kind, title, subtitle, amount: amount ?? null, ...(from ? { from: { name: from.name, lat: from.lat, lng: from.lng } } : {}), ...(to ? { to: { name: to.name, lat: to.lat, lng: to.lng } } : {}) };
  });
  return {
    ...summaryOf(doc, viewerId),
    accessibility: doc.accessibility ?? null,
    itinerary,
    tips: doc.tips,
    ...(isAuthor(doc, viewerId) ? { heldForReview: doc.heldForReview } : {}),
  };
}

export function isAuthor(doc: ICommunityTrip, userId: string): boolean {
  return String(doc.authorId) === userId;
}

export function isPublic(doc: ICommunityTrip): boolean {
  return doc.status === 'published' || (doc.status === 'unlisted' && !doc.heldForReview);
}

export async function findCommunityTrip(cid: string): Promise<ICommunityTrip> {
  const doc = isValidObjectId(cid) ? await CommunityTrip.findById(cid).exec() : null;
  if (!doc || doc.status === 'removed') throw new AppError('NOT_FOUND', `No community trip '${cid}'`);
  return doc;
}

export async function viewableCommunityTrip(cid: string, userId: string): Promise<ICommunityTrip> {
  const doc = await findCommunityTrip(cid);
  if (!isAuthor(doc, userId) && !isPublic(doc)) throw new AppError('NOT_FOUND', `No community trip '${cid}'`);
  return doc;
}

async function authoredCommunityTrip(cid: string, userId: string): Promise<ICommunityTrip> {
  const doc = await viewableCommunityTrip(cid, userId);
  if (!isAuthor(doc, userId)) throw new AppError('NOT_TRIP_OWNER', 'Only the author can change this community trip');
  return doc;
}

function editableText(doc: ICommunityTrip): Record<string, string | string[] | null | undefined> {
  return { title: doc.title, tips: doc.tips, interests: doc.interests, accessibility: doc.accessibility };
}

export async function publishDraft(trip: ITrip, userId: string): Promise<CommunityDetail> {
  await assertTripMember(trip, userId);
  if (String(trip.ownerId) !== userId) throw new AppError('NOT_TRIP_OWNER', 'Only the trip owner can share this trip');
  const existing = await CommunityTrip.findOne({ sourceTripId: trip._id }).exec();
  if (existing && existing.status !== 'draft') return detailOf(existing, userId);
  const content = await buildDraft(trip);
  if (existing) {
    const { title: _title, ...refreshed } = content;
    existing.set(refreshed);
    await existing.save();
    return detailOf(existing, userId);
  }
  try {
    const created = await CommunityTrip.create({ ...content, sourceTripId: trip._id, authorId: userId, status: 'draft', version: 1 });
    return detailOf(created, userId);
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    return detailOf(await CommunityTrip.findOne({ sourceTripId: trip._id }).orFail().exec(), userId);
  }
}

function contentChanged(doc: ICommunityTrip, patch: CommunityPatch): boolean {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return (
    (patch.title !== undefined && patch.title !== doc.title) ||
    (patch.tips !== undefined && !same(patch.tips, doc.tips)) ||
    (patch.interests !== undefined && !same(patch.interests, doc.interests)) ||
    (patch.accessibility !== undefined && patch.accessibility !== (doc.accessibility ?? null))
  );
}

export async function patchCommunityTrip(cid: string, userId: string, patch: CommunityPatch): Promise<CommunityDetail> {
  const doc = await authoredCommunityTrip(cid, userId);
  if (patch.visibility && doc.status === 'draft') throw new AppError('VALIDATION_FAILED', 'Publish the draft before changing its visibility', { field: 'visibility' });
  if (patch.visibility === 'public' && doc.heldForReview) throw new AppError('COMMUNITY_TRIP_HELD', 'This trip is held for review after reports');
  const bump = doc.status !== 'draft' && contentChanged(doc, patch);
  if (patch.title !== undefined) doc.title = patch.title;
  if (patch.tips !== undefined) doc.tips = patch.tips;
  if (patch.interests !== undefined) doc.interests = patch.interests;
  if (patch.accessibility !== undefined) doc.accessibility = patch.accessibility;
  if (doc.status !== 'draft') assertCleanContent(editableText(doc));
  if (patch.visibility) doc.status = patch.visibility === 'public' ? 'published' : 'unlisted';
  if (bump) doc.version += 1;
  await doc.save();
  return detailOf(doc, userId);
}

export function authorDisplayOf(name: string | null | undefined): string | null {
  const words = (name ?? '')
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}'-]/gu, ''))
    .filter((w) => /\p{L}/u.test(w));
  const first = words[0];
  if (!first) return null;
  const last = words.length > 1 ? words[words.length - 1]?.match(/\p{L}/u)?.[0] : undefined;
  const display = last ? `${first} ${last.toLocaleUpperCase('en-IN')}.` : first;
  return display.slice(0, 60);
}

export function experienceOf(trip: Pick<ITrip, 'endDate'>, now: Date = clockNow()): Experience {
  return istDate(trip.endDate.toISOString()) < todayIst(now) ? 'travelled' : 'planned';
}

export async function publishCommunityTrip(cid: string, userId: string, options: { showAuthorName?: boolean | undefined } = {}): Promise<CommunityDetail> {
  const doc = await authoredCommunityTrip(cid, userId);
  if (doc.heldForReview) throw new AppError('COMMUNITY_TRIP_HELD', 'This trip is held for review after reports');
  assertCleanContent(editableText(doc));
  const [source, author] = await Promise.all([Trip.findById(doc.sourceTripId, { endDate: 1 }).exec(), User.findById(doc.authorId, { name: 1 }).exec()]);
  if (options.showAuthorName !== undefined) doc.showAuthorName = options.showAuthorName;
  doc.authorDisplay = doc.showAuthorName ? authorDisplayOf(author?.name) : null;
  if (source) doc.experience = experienceOf(source);
  doc.status = 'published';
  doc.publishedAt ??= clockNow();
  await doc.save();
  return detailOf(doc, userId);
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  let offset: unknown;
  try {
    offset = (JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown }).o;
  } catch {
    offset = undefined;
  }
  if (typeof offset === 'number' && Number.isInteger(offset) && offset >= 0) return offset;
  throw new AppError('VALIDATION_FAILED', 'Bad cursor', { field: 'cursor' });
}

export function searchFilter(q: SearchQuery): QueryFilter<ICommunityTrip> {
  const filter: QueryFilter<ICommunityTrip> = { status: 'published' };
  if (q.destination) filter.destination = new RegExp(`^${escapeRe(q.destination)}$`, 'i');
  if (q.minDays !== undefined || q.maxDays !== undefined) filter.durationDays = { ...(q.minDays !== undefined ? { $gte: q.minDays } : {}), ...(q.maxDays !== undefined ? { $lte: q.maxDays } : {}) };
  if (q.maxBudget !== undefined) filter.$or = [{ 'costs.actual': { $lte: q.maxBudget } }, { 'costs.actual': null, 'costs.planned': { $lte: q.maxBudget } }];
  if (q.transport) filter.transportModes = q.transport;
  if (q.group) filter.group = q.group;
  if (q.style) filter.travelStyle = q.style;
  if (q.interest) filter.interests = q.interest;
  if (q.season) filter.season = q.season;
  if (q.experience) filter.experience = q.experience;
  if (q.q) filter.$text = { $search: q.q };
  return filter;
}

export async function searchCommunity(userId: string, q: SearchQuery): Promise<{ results: CommunitySummary[]; nextCursor: string | null }> {
  const offset = decodeCursor(q.cursor);
  const filter = searchFilter(q);
  const query = q.q
    ? CommunityTrip.find(filter, { score: { $meta: 'textScore' } }).sort({ score: { $meta: 'textScore' }, publishedAt: -1, _id: -1 })
    : CommunityTrip.find(filter).sort({ publishedAt: -1, followers: -1, _id: -1 });
  const rows = await query.skip(offset).limit(q.limit + 1).exec();
  const page = rows.slice(0, q.limit);
  return { results: page.map((doc) => summaryOf(doc, userId)), nextCursor: rows.length > q.limit ? encodeCursor(offset + q.limit) : null };
}

export async function followCommunityTrip(cid: string, userId: string): Promise<{ following: true; followers: number }> {
  const doc = await viewableCommunityTrip(cid, userId);
  try {
    await Follow.create({ userId, communityTripId: doc._id });
    const updated = await CommunityTrip.findByIdAndUpdate(doc._id, { $inc: { followers: 1 } }, { new: true }).orFail().exec();
    return { following: true, followers: updated.followers };
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    return { following: true, followers: (await CommunityTrip.findById(doc._id).orFail().exec()).followers };
  }
}

export async function unfollowCommunityTrip(cid: string, userId: string): Promise<{ following: false; followers: number }> {
  const doc = await findCommunityTrip(cid);
  const { deletedCount } = await Follow.deleteOne({ userId, communityTripId: doc._id }).exec();
  const updated = deletedCount
    ? await CommunityTrip.findOneAndUpdate({ _id: doc._id, followers: { $gt: 0 } }, { $inc: { followers: -1 } }, { new: true }).exec()
    : null;
  return { following: false, followers: (updated ?? doc).followers };
}

export async function myFollows(userId: string): Promise<(CommunitySummary & { followedAt: string })[]> {
  if (!isValidObjectId(userId)) return [];
  const follows = await Follow.find({ userId }).sort({ createdAt: -1 }).exec();
  const docs = await CommunityTrip.find({ _id: { $in: follows.map((f) => f.communityTripId) } }).exec();
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  return follows.flatMap((f) => {
    const doc = byId.get(String(f.communityTripId));
    if (!doc || doc.status === 'removed' || (!isAuthor(doc, userId) && !isPublic(doc))) return [];
    return [{ ...summaryOf(doc, userId), followedAt: f.createdAt.toISOString() }];
  });
}
