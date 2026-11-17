import { config } from '../../shared/config.js';

export const TWILIO_API_BASE = 'https://api.twilio.com/2010-04-01';

export class SmsError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}

export function smsConfigured(): boolean {
  return Boolean(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM);
}

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export async function sendSms(to: string, text: string): Promise<{ sid: string; status: string }> {
  const sid = config.TWILIO_ACCOUNT_SID;
  const token = config.TWILIO_AUTH_TOKEN;
  const from = config.TWILIO_FROM;
  if (!sid || !token || !from) throw new SmsError('sms_not_configured', false);

  let res: Response;
  try {
    res = await fetch(`${TWILIO_API_BASE}/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: from, Body: text }),
      signal: AbortSignal.timeout(config.PROVIDER_TIMEOUT_MS),
    });
  } catch {
    throw new SmsError('twilio_unreachable', true);
  }

  const body = (await res.json().catch(() => null)) as { sid?: unknown; status?: unknown; code?: unknown } | null;
  if (!res.ok) {
    const code = typeof body?.code === 'number' ? `twilio_${body.code}` : `twilio_http_${res.status}`;
    throw new SmsError(code, retryableStatus(res.status));
  }
  if (typeof body?.sid !== 'string') throw new SmsError('twilio_bad_response', true);
  return { sid: body.sid, status: typeof body.status === 'string' ? body.status : 'queued' };
}
