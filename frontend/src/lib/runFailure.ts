import { ApiError } from '../api/client';

export type FailureKind = 'unfit' | 'timeout' | 'home_city' | 'network' | 'busy' | 'signed_out' | 'no_backend' | 'approval';

export interface RunFailure {
  kind: FailureKind;
  message: string;
  raw: string | null;
}

const MESSAGES: Record<FailureKind, string> = {
  unfit: 'Tavira couldn’t fit this trip together. Try again, or change the time or dates.',
  timeout: 'This is taking too long. Try again.',
  home_city: 'Where are you starting from?',
  network: 'Can’t reach Tavira, check your connection.',
  busy: 'Another change to this trip is still running. Wait a moment and try again.',
  signed_out: 'Please sign in again.',
  no_backend: 'The Tavira server isn’t set up in this build, so planning is unavailable.',
  approval: 'Tavira wants your approval for this change. Approvals aren’t in the app yet.',
};

const make = (kind: FailureKind, raw: string | null): RunFailure => {
  if (__DEV__ && raw) console.log('[agent] failed', kind, raw);
  return { kind, message: MESSAGES[kind], raw };
};

const homeCityMissing = (details: unknown) =>
  typeof details === 'object' && details !== null && (details as { reason?: unknown }).reason === 'no_home_city';

export function failureFromError(e: unknown): RunFailure {
  if (!(e instanceof ApiError)) return make('unfit', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  const raw = `${e.code}${e.status ? ` (${e.status})` : ''}: ${e.causeMessage ?? e.message}`;
  if (e.code === 'NO_BACKEND') return make('no_backend', raw);
  if (e.code === 'NETWORK') return make('network', raw);
  if (e.status === 401 || e.code === 'UNAUTHENTICATED') return make('signed_out', raw);
  if (homeCityMissing(e.details)) return make('home_city', raw);
  if (e.code === 'JOURNEY_BUSY') return make('busy', raw);
  if (e.code === 'TIMEOUT' || e.status === 504) return make('timeout', raw);
  return make('unfit', raw);
}

export function failureFromStatus(status: string, message: string | null | undefined): RunFailure {
  const raw = `${status}: ${message || 'no message'}`;
  if (status === 'awaiting_approval') return make('approval', raw);
  return make(status === 'timeout' ? 'timeout' : 'unfit', raw);
}

export const timeoutFailure = () => make('timeout', 'client: no update for 45 s');

const LOCKED: Record<string, string> = {
  event: 'This is a fixed event in your trip, so it can’t be changed.',
  booked: 'This stage is booked, so it stays as it is.',
  on_board: 'You’re on this stage, so it can’t be changed now.',
  done: 'This stage is already over.',
  locked: 'This stage is locked.',
};

const detailReason = (details: unknown) =>
  typeof details === 'object' && details !== null ? (details as { reason?: unknown }).reason : undefined;

export function replanFailure(status: string, message: string | null, action?: 'alternative' | 'remove'): string {
  if (__DEV__ && message) console.log('[replan] failed', status, message);
  const text = message ?? '';
  if (/no cheaper option/i.test(text)) return 'There’s no cheaper option for this stage. Your journey is unchanged.';
  if (/no faster option/i.test(text)) return 'There’s no faster option for this stage. Your journey is unchanged.';
  if (/no alternative|no other option/i.test(text)) return 'There’s no other option for this stage right now. Your journey is unchanged.';
  if (/JOURNEY_BUSY/.test(text)) return MESSAGES.busy;
  if (status === 'timeout') return 'This is taking too long. Your journey is unchanged, try again.';
  if (action === 'remove') return 'Tavira couldn’t remove this stage: it’s needed to keep the journey connected. Your journey is unchanged.';
  return 'Tavira couldn’t find another way for this stage. Your journey is unchanged.';
}

export function actionFailure(e: unknown): string {
  if (!(e instanceof ApiError)) return MESSAGES.unfit;
  if (e.code === 'STAGE_LOCKED') {
    const reason = detailReason(e.details);
    return (typeof reason === 'string' && LOCKED[reason]) || LOCKED.locked;
  }
  if (e.code === 'JOURNEY_BUSY') return MESSAGES.busy;
  if (e.code === 'NO_ALTERNATIVE') return 'There’s no other option for this stage right now.';
  if (e.code === 'NOTHING_TO_UNDO') return 'There’s nothing to undo.';
  if (e.code === 'JOURNEY_NOT_READY') return 'This journey isn’t ready yet.';
  if (e.code === 'NOT_TRIP_OWNER') return 'Only the travellers on this trip can change it.';
  if (e.code === 'INVALID_SELECTION') return 'This stage can’t be booked in the app.';
  if (e.code === 'NETWORK') return MESSAGES.network;
  if (e.status === 401 || e.code === 'UNAUTHENTICATED') return MESSAGES.signed_out;
  if (e.code === 'VALIDATION_FAILED') return e.message;
  return failureFromError(e).message;
}
