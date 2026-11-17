import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, hasBackend } from '../api/client';
import { failureFromError, failureFromStatus, timeoutFailure, type RunFailure } from '../lib/runFailure';
import { getSocket, joinTrip } from '../api/socket';
import type { ExecutionStatus, ExecutionUpdate, JourneyUpdated } from '../api/types';
import { progressLine } from '../lib/progressText';

export type RunPhase = 'idle' | 'running' | 'needs_input' | 'failed';

export interface RunStep {
  text: string;
  detail?: string;
}

const SILENCE_TIMEOUT_MS = 45000;
const ENDED: ExecutionStatus[] = ['failed', 'cancelled', 'timeout'];


export function useAgentRun(onReady: (tripId: string) => void) {
  const [phase, setPhase] = useState<RunPhase>('idle');
  const [steps, setSteps] = useState<RunStep[]>([]);
  const [failure, setFailure] = useState<RunFailure | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [tripId, setTripId] = useState<string | null>(null);
  const cleanups = useRef<(() => void)[]>([]);
  const runId = useRef(0);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  const reset = useCallback(() => {
    cleanups.current.forEach((fn) => fn());
    cleanups.current = [];
  }, []);

  useEffect(
    () => () => {
      runId.current += 1;
      reset();
    },
    [reset],
  );

  const addStep = useCallback((step: RunStep) => {
    setSteps((prev) => {
      const last = prev[prev.length - 1];
      if (last?.text !== step.text) return [...prev, step];
      return [...prev.slice(0, -1), { ...last, detail: step.detail ?? last.detail }];
    });
  }, []);

  const run = useCallback(
    async (id: number, input: { message: string; requested: string | null } | { executionId: string; tripId: string }) => {
      const requested = 'message' in input ? input.requested : input.tripId;
      const current = () => runId.current === id;
      let executionId: string | null = null;
      let target: string | null = requested;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const stopTimer = () => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      const end = () => {
        runId.current += 1;
        reset();
      };
      const fail = (reason: RunFailure) => {
        if (!current()) return;
        end();
        setFailure(reason);
        setPhase('failed');
      };
      const done = () => {
        if (!current() || !target) return;
        const ready = target;
        end();
        setPhase('idle');
        readyRef.current(ready);
      };
      const arm = () => {
        stopTimer();
        timer = setTimeout(() => fail(timeoutFailure()), SILENCE_TIMEOUT_MS);
      };
      const apply = (status: ExecutionStatus, text: { message?: string | null; question?: string | null; step?: string; agent?: string }) => {
        if (!current()) return;
        if (ENDED.includes(status)) return fail(failureFromStatus(status, text.message));
        if (status === 'completed') return done();
        if (status === 'awaiting_input') {
          stopTimer();
          setQuestion(text.question || null);
          setPhase('needs_input');
          return;
        }
        if (status === 'awaiting_approval') return fail(failureFromStatus(status, text.message));
        arm();
        const line = progressLine(text.step, text.message);
        if (line) addStep(line);
      };

      const socket = requested ? await joinTrip(requested) : await getSocket();
      if (!current()) return;

      const onUpdate = (u: ExecutionUpdate) => {
        if (!executionId || u.executionId !== executionId) return;
        apply(u.status, u);
      };
      const onJourney = (j: JourneyUpdated) => {
        if (executionId && target && j.tripId === target) done();
      };
      socket.on('agent.execution.updated', onUpdate);
      socket.on('journey.updated', onJourney);
      cleanups.current.push(() => {
        socket.off('agent.execution.updated', onUpdate);
        socket.off('journey.updated', onJourney);
        stopTimer();
      });
      arm();

      const accepted = 'message' in input ? await api.sendAgentMessage(requested, input.message) : { executionId: input.executionId, tripId: input.tripId };
      if (!current()) return;
      executionId = accepted.executionId;
      target = accepted.tripId;
      setTripId(accepted.tripId);
      if (accepted.tripId !== requested) await joinTrip(accepted.tripId);
      if (!current()) return;

      const view = await api.getExecution(accepted.executionId);
      if (!current()) return;
      setSteps((prev) => (prev.length ? prev : view.steps.flatMap((s) => progressLine(s.label, null) ?? [])));
      if (view.status !== 'queued' && view.status !== 'running') apply(view.status, { message: view.errorMessage, question: view.question });
    },
    [addStep, reset],
  );

  const begin = useCallback(
    (input: Parameters<typeof run>[1], requested: string | null) => {
      reset();
      const id = ++runId.current;
      setFailure(null);
      setQuestion(null);
      setSteps([]);
      setTripId(requested);
      setPhase('running');
      if (!hasBackend) {
        setFailure(failureFromError(new ApiError('NO_BACKEND', 'EXPO_PUBLIC_API_URL is not set')));
        setPhase('failed');
        return;
      }
      run(id, input).catch((e: unknown) => {
        if (runId.current !== id) return;
        runId.current += 1;
        reset();
        setFailure(failureFromError(e));
        setPhase('failed');
      });
    },
    [reset, run],
  );

  const start = useCallback((message: string, requested: string | null) => begin({ message, requested }, requested), [begin]);

  const watch = useCallback((executionId: string, target: string) => begin({ executionId, tripId: target }, target), [begin]);

  return { phase, steps, failure, question, tripId, start, watch };
}
