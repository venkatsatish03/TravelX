import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
} from 'expo-audio';
import { api, ApiError } from '../api/client';

export type VoicePhase = 'idle' | 'denied' | 'recording' | 'transcribing' | 'error';

export const MAX_RECORDING_MS = 60000;
const MIN_RECORDING_MS = 500;
const MIN_FILE_BYTES = 2048;
const FLOOR_DB = -60;

const OPTIONS: RecordingOptions = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

interface VoiceError {
  message: string;
  retry: 'record' | 'upload' | null;
}

interface Take {
  uri: string | null;
  bytes: number;
  durationMs: number;
}

const HEARD_NOTHING = 'Couldn’t hear that, try again or type it.';

function voiceError(e: unknown): VoiceError {
  const code = e instanceof ApiError ? e.code : '';
  const status = e instanceof ApiError ? e.status : undefined;
  if (code === 'NETWORK') return { message: 'Can’t reach Tavira, check your connection.', retry: 'upload' };
  if (status === 401 || code === 'UNAUTHENTICATED') return { message: 'Please sign in again.', retry: null };
  if (status === 404 || code === 'NOT_FOUND' || code === 'NO_BACKEND') return { message: 'Voice isn’t available yet, please type your trip.', retry: null };
  if (status === 429) {
    const wait = e instanceof ApiError && e.retryAfterSec ? e.retryAfterSec : 60;
    return { message: `Too many tries, wait ${wait}s.`, retry: 'upload' };
  }
  if (status === 413 || code === 'AUDIO_TOO_LARGE') return { message: 'Recording too long. Try a shorter one or type it.', retry: 'record' };
  if (status === 502 || status === 503 || code === 'AI_SERVICE_FAILED') return { message: 'Voice is busy, type it for now.', retry: 'upload' };
  if (status === 400 || code === 'INVALID_AUDIO') return { message: HEARD_NOTHING, retry: 'record' };
  return { message: HEARD_NOTHING, retry: 'upload' };
}

function devLog(event: string, take: Take | null, e?: unknown) {
  if (!__DEV__) return;
  console.log('[voice]', event, {
    status: e instanceof ApiError ? e.status : undefined,
    code: e instanceof ApiError ? e.code : undefined,
    error: e instanceof ApiError ? (e.causeMessage ?? e.message) : e instanceof Error ? `${e.name}: ${e.message}` : e === undefined ? undefined : String(e),
    uri: take?.uri,
    bytes: take?.bytes,
    durationMs: take?.durationMs,
  });
}

export function useVoiceInput(onText: (text: string) => void) {
  const recorder = useAudioRecorder(OPTIONS);
  const state = useAudioRecorderState(recorder, 100);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [error, setError] = useState<VoiceError | null>(null);
  const lastTake = useRef<Take | null>(null);
  const live = useRef({ bytes: 0, durationMs: 0 });
  const textRef = useRef(onText);
  textRef.current = onText;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  if (phase === 'recording' && state.isRecording) {
    live.current = { bytes: Math.max(live.current.bytes, state.fileSize), durationMs: Math.max(live.current.durationMs, state.durationMillis) };
  }

  const recordingOff = useCallback(() => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined), []);

  const fail = useCallback((err: VoiceError) => {
    setError(err);
    setPhase('error');
  }, []);

  const upload = useCallback(
    async (take: Take) => {
      if (!take.uri) return fail({ message: HEARD_NOTHING, retry: 'record' });
      lastTake.current = take;
      setError(null);
      setPhase('transcribing');
      try {
        const { text } = await api.transcribe(take.uri);
        devLog('transcribed', take);
        if (!text.trim()) throw new ApiError('INVALID_AUDIO', 'Couldn’t hear anything', 400);
        textRef.current(text.trim());
        setPhase('idle');
      } catch (e) {
        devLog('upload failed', take, e);
        fail(voiceError(e));
      }
    },
    [fail],
  );

  const start = useCallback(async () => {
    if (phaseRef.current === 'recording' || phaseRef.current === 'transcribing') return;
    setError(null);
    const permission = await requestRecordingPermissionsAsync().catch(() => null);
    if (!permission?.granted) {
      setPhase('denied');
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      live.current = { bytes: 0, durationMs: 0 };
      recorder.record();
      setPhase('recording');
    } catch (e) {
      devLog('start failed', null, e);
      await recordingOff();
      fail({ message: 'Couldn’t start the microphone. Try again or type it.', retry: 'record' });
    }
  }, [fail, recorder, recordingOff]);

  const stop = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    setPhase('transcribing');
    const before = { ...live.current };
    try {
      await recorder.stop();
    } catch (e) {
      devLog('stop failed', null, e);
    }
    await recordingOff();
    const after = recorder.getStatus();
    const take: Take = {
      uri: recorder.uri ?? after.url,
      bytes: Math.max(before.bytes, after.fileSize),
      durationMs: Math.max(before.durationMs, after.durationMillis),
    };
    devLog('stopped', take);
    if (!take.uri) return fail({ message: HEARD_NOTHING, retry: 'record' });
    if (take.durationMs < MIN_RECORDING_MS || (take.bytes > 0 && take.bytes < MIN_FILE_BYTES)) {
      return fail({ message: 'Too short. Tap the mic and speak a little longer.', retry: 'record' });
    }
    await upload(take);
  }, [fail, recorder, recordingOff, upload]);

  const cancel = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    setPhase('idle');
    try {
      await recorder.stop();
    } catch {
      return;
    } finally {
      await recordingOff();
    }
  }, [recorder, recordingOff]);

  const retry = useCallback(() => {
    if (error?.retry === 'upload' && lastTake.current) return void upload(lastTake.current);
    return void start();
  }, [error, start, upload]);

  useEffect(() => {
    if (phase === 'recording' && state.durationMillis >= MAX_RECORDING_MS) void stop();
  }, [phase, state.durationMillis, stop]);

  const db = state.metering ?? FLOOR_DB;
  const level = Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB));

  return {
    phase,
    error,
    durationMs: phase === 'recording' ? state.durationMillis : 0,
    level: phase === 'recording' ? level : 0,
    start,
    stop,
    cancel,
    retry,
  };
}
