import * as Crypto from './uuid';
import { api, ApiError } from '../api/client';
import type { JourneyStage } from '../api/types';
import { useJourneyStore } from '../store/journey';
import { actionFailure } from './runFailure';

export type ActionResult = { ok: true; message?: string } | { ok: false; message: string };

const store = useJourneyStore.getState;

const fail = (e: unknown): ActionResult => ({ ok: false, message: actionFailure(e) });

const busyRun = (tripId: string, e: unknown) => {
  if (!(e instanceof ApiError) || e.code !== 'JOURNEY_BUSY') return;
  const executionId = (e.details as { executionId?: unknown } | undefined)?.executionId;
  if (typeof executionId === 'string' && !store().trips[tripId]?.pending) {
    store().startRun(tripId, { executionId, stageId: null, label: 'Another change is still running…' });
  }
};

/** `inline: true` means the message is already shown on the stage, so callers don't toast it. */
export type ReplanResult = { ok: true } | { ok: false; message: string; inline?: boolean };

async function replan(
  tripId: string,
  stage: JourneyStage,
  action: 'alternative' | 'remove',
  label: string,
  call: () => Promise<{ executionId: string }>,
): Promise<ReplanResult> {
  store().setFailure(tripId, null);
  store().setStageNote(tripId, null);
  try {
    const { executionId } = await call();
    store().startRun(tripId, { executionId, stageId: stage.id, label, action, stage });
    return { ok: true };
  } catch (e) {
    busyRun(tripId, e);
    const message = actionFailure(e);
    if (e instanceof ApiError && (e.code === 'NO_ALTERNATIVE' || e.code === 'STAGE_LOCKED')) {
      store().setStageNote(tripId, { stageId: stage.id, text: message });
      return { ok: false, message, inline: true };
    }
    return { ok: false, message };
  }
}

export const findAlternative = (tripId: string, stage: JourneyStage, hint?: string) =>
  replan(tripId, stage, 'alternative', 'Finding an alternative…', () => api.findAlternative(tripId, stage.id, hint));

export const removeStage = (tripId: string, stage: JourneyStage) =>
  replan(tripId, stage, 'remove', `Removing ${stage.title}…`, () => api.removeStage(tripId, stage.id));

export async function removeExtra(tripId: string, stageId: string, extraId: string): Promise<ActionResult> {
  try {
    const journey = await api.removeExtra(tripId, stageId, extraId);
    store().applyJourney(tripId, journey);
    store().setNotice(tripId, { variant: 'healed', title: 'Removed from your journey', version: journey.version });
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function undo(tripId: string): Promise<ActionResult> {
  try {
    store().applyJourney(tripId, await api.undoJourney(tripId));
    store().setNotice(tripId, null);
    return { ok: true, message: 'Restored the previous journey' };
  } catch (e) {
    return fail(e);
  }
}

export async function setStatus(tripId: string, stageId: string, status: 'on_board' | 'done' | 'took_other'): Promise<ActionResult> {
  try {
    const res = await api.setStageStatus(tripId, stageId, status);
    store().setStageStatus(tripId, stageId, res.status);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const bookingKeys = new Map<string, string>();

export async function book(tripId: string, stageId: string): Promise<ActionResult & { url?: string | null }> {
  const slot = `${tripId}:${stageId}`;
  const key = bookingKeys.get(slot) ?? Crypto.randomUUID();
  bookingKeys.set(slot, key);
  try {
    const booking = await api.bookStage(tripId, stageId, key);
    bookingKeys.delete(slot);
    store().setBooking(tripId, stageId, booking);
    return { ok: true, url: booking.handoffUrl };
  } catch (e) {
    if (e instanceof ApiError && e.code !== 'NETWORK' && e.code !== 'TIMEOUT') bookingKeys.delete(slot);
    return fail(e);
  }
}

export async function addReference(tripId: string, stageId: string, reference: string): Promise<ActionResult> {
  try {
    const booking = await api.addBookingReference(tripId, stageId, reference.trim().toUpperCase());
    store().setBooking(tripId, stageId, booking);
    void store().load(tripId);
    return { ok: true, message: 'Booking saved' };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') {
      return { ok: false, message: 'Use 4–40 letters or digits for the PNR or booking id.' };
    }
    return fail(e);
  }
}

export async function simulateDelay(tripId: string, stageId: string, minutes: number): Promise<ActionResult> {
  try {
    const res = await api.simulateDelay(tripId, stageId, minutes);
    if (res.duplicate) return { ok: true, message: 'That delay was already sent in the last 30 minutes' };
    if (res.waiting) return { ok: true, message: 'Waiting for the current change to finish' };
    const signal = res.signal;
    if (signal?.outcome === 'healing' && signal.executionId) {
      store().startRun(tripId, { executionId: signal.executionId, stageId, label: 'Re-planning around the delay…' });
    }
    if (signal?.outcome === 'ignored') return { ok: true, message: 'This stage is over, so the delay was ignored' };
    return { ok: true };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && e.code === 'NOT_FOUND') {
      return { ok: false, message: 'Demo tools are off on this server (DEMO_TOOLS=1).' };
    }
    return fail(e);
  }
}
