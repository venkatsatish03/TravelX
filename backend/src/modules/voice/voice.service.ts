import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';

export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
export const TRANSCRIBE_TIMEOUT_MS = 20000;

export const AUDIO_TYPES = new Set([
  'audio/m4a',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
]);

/** audio/webm;codecs=opus → audio/webm */
export function baseType(mime: string): string {
  return mime.split(';')[0]!.trim().toLowerCase();
}

/** What the agents' POST /voice/transcribe returns. Older builds send `language` instead of `detectedLanguage`. */
const AgentTranscript = z.object({
  text: z.string(),
  detectedLanguage: z.string().optional(),
  language: z.string().optional(),
  durationMs: z.number().optional(),
  confidence: z.number().optional(),
});

export type Transcript = { text: string; language: string | null; durationMs: number | null; confidence: number | null };

export function tooLarge(): AppError {
  return new AppError('AUDIO_TOO_LARGE', 'Audio is larger than 10 MB', { maxBytes: MAX_AUDIO_BYTES });
}

async function send(url: string, audio: File): Promise<Response> {
  const form = new FormData();
  form.append('audio', audio, audio.name);
  try {
    return await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS) });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
    const message = timedOut ? `Transcription timed out after ${TRANSCRIBE_TIMEOUT_MS / 1000} s` : 'AI service is unreachable';
    throw new AppError('AI_SERVICE_FAILED', message, { reason: timedOut ? 'timeout' : 'network' });
  }
}

/** Only the error code is read from a failed reply: the body is never passed on or logged, in case it echoes the audio or text. */
async function agentErrorCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/** Forwards the upload unchanged (same bytes, filename and MIME type) and maps the reply. */
export async function transcribe(audio: File): Promise<Transcript> {
  if (!config.AI_SERVICE_URL) throw new AppError('AI_SERVICE_FAILED', 'AI service not configured');
  const res = await send(`${config.AI_SERVICE_URL.replace(/\/$/, '')}/voice/transcribe`, audio);

  if (!res.ok) {
    const code = await agentErrorCode(res);
    if (res.status === 413) throw tooLarge();
    if (res.status === 400 || res.status === 415 || code === 'UNSUPPORTED_MEDIA_TYPE') {
      throw new AppError('INVALID_AUDIO', 'The audio could not be read', { agentCode: code ?? null });
    }
    throw new AppError('AI_SERVICE_FAILED', `AI service responded with ${res.status}`, { status: res.status, agentCode: code ?? null });
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new AppError('AI_OUTPUT_INVALID', 'AI service returned a body that is not JSON');
  }
  const parsed = AgentTranscript.safeParse(body);
  if (!parsed.success) throw new AppError('AI_OUTPUT_INVALID', 'AI service transcript does not match the expected shape');

  const { text, detectedLanguage, language, durationMs, confidence } = parsed.data;
  if (!text.trim()) throw new AppError('INVALID_AUDIO', "Couldn't hear anything");
  return { text: text.trim(), language: detectedLanguage ?? language ?? null, durationMs: durationMs ?? null, confidence: confidence ?? null };
}
