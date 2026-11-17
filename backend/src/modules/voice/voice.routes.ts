import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../../shared/contracts/errors.js';
import { currentUser, requireUser } from '../../shared/http.js';
import { FixedWindowCounter, tooManyAttempts } from '../auth/attempts.js';
import { AUDIO_TYPES, baseType, MAX_AUDIO_BYTES, tooLarge, transcribe } from './voice.service.js';

export const TRANSCRIBE_LIMIT_PER_MIN = 10;
export const transcriptionsByUser = new FixedWindowCounter(TRANSCRIBE_LIMIT_PER_MIN, 60 * 1000);

/** Room for the multipart boundaries and part headers around a 10 MB file. */
const MAX_BODY_BYTES = MAX_AUDIO_BYTES + 64 * 1024;

async function readCapped(req: FastifyRequest, payload: NodeJS.ReadableStream): Promise<Buffer> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of payload) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw tooLarge();
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function parseMultipart(req: FastifyRequest, payload: NodeJS.ReadableStream): Promise<FormData> {
  const raw = await readCapped(req, payload);
  try {
    return await new Response(new Uint8Array(raw), { headers: { 'content-type': String(req.headers['content-type']) } }).formData();
  } catch {
    throw new AppError('INVALID_AUDIO', 'The upload is not valid multipart/form-data');
  }
}

export async function voiceRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser('multipart/form-data', parseMultipart);

  // Sign-in and the rate limit run before the body is read, so a blocked or anonymous caller never uploads 10 MB.
  app.addHook('onRequest', async (req) => {
    await requireUser(req);
    const userId = currentUser(req).id;
    const retry = transcriptionsByUser.blocked(userId);
    if (retry !== null) throw tooManyAttempts(retry);
    transcriptionsByUser.hit(userId);
  });

  /** Speech to text through the agents service. The audio and the transcript are never stored or logged. */
  app.post('/voice/transcribe', async (req) => {
    const form = req.body;
    const audio = form instanceof FormData ? form.get('audio') : null;
    if (!(audio instanceof File)) throw new AppError('INVALID_AUDIO', 'Send the recording as a multipart file in the field "audio"');
    if (!AUDIO_TYPES.has(baseType(audio.type))) {
      throw new AppError('INVALID_AUDIO', `Unsupported audio type '${audio.type || 'none'}'`, { accepted: [...AUDIO_TYPES] });
    }
    if (audio.size > MAX_AUDIO_BYTES) throw tooLarge();
    if (audio.size === 0) throw new AppError('INVALID_AUDIO', "Couldn't hear anything");
    return transcribe(audio);
  });
}
