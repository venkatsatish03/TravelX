import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import type { Db } from './db.js';
import { PHONES, required, type ActorKey, type E2eMode } from './env.js';
import { get, type Actor } from './http.js';
import type { Peer } from './sockets.js';
import { nowMs } from '../../shared/clock.js';

export interface TripRef {
  id: string;
  key: string;
}

export interface World {
  db: Db;
  mode: E2eMode;
  runId: string;
  seedPassword: string;
  actors: Record<ActorKey, Actor>;
  peers: Partial<Record<ActorKey, Peer>>;
  trip: TripRef;
  chennai: TripRef;
  araku: TripRef;
  dates: { startDate: string; endDate: string; deadline: string };
  plan: { correlationId: string; executionId: string; plans: any; planId: string; perPersonTotal: number };
  book: { approvalId: string; bookingId: string; legId: string; pnr: string; itemAmount: number };
  circle: { priyaMemberId: string; kiranMemberId: string; priyaCode: string; kiranCode: string };
  checkinId: string;
  community: { cid: string; cid2: string; cloneTripId: string; cloneExecutionId: string };
  device: { privateKey: import('node:crypto').KeyObject | null; deviceId: string };
  traceability: { checked: number; unmatched: string[] };
  voice: { tripId: string };
  stages: { tripId: string; bookingId: string; pnr: string; cid: string };
}

export function newWorld(db: Db): World {
  const empty: Actor = { key: '', name: '', phone: '', id: '', token: '' };
  return {
    db,
    runId: randomBytes(4).toString('hex'),
    seedPassword: '',
    actors: { aarav: { ...empty }, ravi: { ...empty }, kiran: { ...empty }, priya: { ...empty } },
    peers: {},
    trip: { id: '', key: '' },
    chennai: { id: '', key: 'chennai' },
    araku: { id: '', key: 'araku' },
    dates: { startDate: '', endDate: '', deadline: '' },
    plan: { correlationId: '', executionId: '', plans: null, planId: '', perPersonTotal: 0 },
    book: { approvalId: '', bookingId: '', legId: '', pnr: '', itemAmount: 0 },
    circle: { priyaMemberId: '', kiranMemberId: '', priyaCode: '', kiranCode: '' },
    checkinId: '',
    community: { cid: '', cid2: '', cloneTripId: '', cloneExecutionId: '' },
    device: { privateKey: null, deviceId: '' },
    traceability: { checked: 0, unmatched: [] },
    voice: { tripId: '' },
    stages: { tripId: '', bookingId: '', pnr: '', cid: '' },
    mode: 'replay',
  };
}

export function phoneOf(key: ActorKey): string {
  return PHONES[key];
}

export function toolToken(claims: { sub: string; tripId: string; requestId: string }, secret = required('AI_TOOL_SECRET')): string {
  return jwt.sign({ tripId: claims.tripId, requestId: claims.requestId, scope: 'tools' }, secret, {
    subject: claims.sub,
    audience: 'tavira-tools',
    expiresIn: '10m',
    algorithm: 'HS256',
  });
}

export function userToken(sub: string): string {
  return jwt.sign({}, required('JWT_SECRET'), { subject: sub, audience: 'tavira-app', expiresIn: '10m', algorithm: 'HS256' });
}

export function objectId(): string {
  return randomBytes(12).toString('hex');
}

export function minutesAgo(min: number): string {
  return new Date(nowMs() - min * 60000).toISOString();
}

export async function waitForExecution(actor: Actor, executionId: string, timeoutMs = 90000): Promise<any> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const res = await get(`/v1/agent/executions/${executionId}`, { as: actor });
    const status = res.data?.status;
    if (status && !['queued', 'running'].includes(status)) return res.data;
    if (Date.now() > until) throw new Error(`execution ${executionId} still ${status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

export async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined>, timeoutMs = 10000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function tripRow(w: World, idOrSlug: string): Promise<Record<string, any>> {
  const filter = /^[0-9a-f]{24}$/.test(idOrSlug) ? { _id: new mongoose.Types.ObjectId(idOrSlug) } : { slug: idOrSlug };
  const trip = await w.db.collection('trips').findOne(filter);
  if (!trip) throw new Error(`no trip ${idOrSlug} in the e2e database`);
  return trip;
}

export async function storedPlans(w: World, idOrSlug: string): Promise<any> {
  const trip = await tripRow(w, idOrSlug);
  const latest = await w.db.collection('tripVersions').find({ tripId: trip['_id'] }).sort({ version: -1 }).limit(1).next();
  if (!latest) throw new Error(`no stored plans for ${idOrSlug}`);
  return latest['tripPlans'];
}

export async function selectStoredPlan(w: World, idOrSlug: string, planId: string): Promise<void> {
  const trip = await tripRow(w, idOrSlug);
  const latest = await w.db.collection('tripVersions').find({ tripId: trip['_id'] }).sort({ version: -1 }).limit(1).next();
  if (!latest) throw new Error(`no stored plans for ${idOrSlug}`);
  await w.db.collection('tripVersions').updateOne({ _id: latest['_id'] }, { $set: { selectedPlanId: planId, selections: {} } });
}
