import { config } from '../../shared/config.js';
import { AgentResponse, type AgentRequest } from '../../shared/contracts/agent.js';
import { AppError } from '../../shared/contracts/errors.js';

async function post(url: string, body: unknown, toolToken: string): Promise<Response> {
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${toolToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.AI_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
    const message = timedOut ? `AI service timed out after ${config.AI_TIMEOUT_MS} ms` : 'AI service is unreachable';
    throw new AppError('AI_SERVICE_FAILED', message, { reason: timedOut ? 'timeout' : 'network' });
  }
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new AppError('AI_OUTPUT_INVALID', 'AI service returned a body that is not JSON');
  }
}

export async function runAgent(request: AgentRequest, toolToken: string): Promise<AgentResponse> {
  if (!config.AI_SERVICE_URL) throw new AppError('AI_SERVICE_FAILED', 'AI service not configured');
  const body: AgentRequest = { ...request, context: { ...request.context, toolBaseUrl: config.PUBLIC_BASE_URL } };
  const res = await post(`${config.AI_SERVICE_URL.replace(/\/$/, '')}/run`, body, toolToken);

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new AppError('AI_SERVICE_FAILED', `AI service responded with ${res.status}`, { status: res.status, body: text.slice(0, 500) });
  }

  const parsed = AgentResponse.safeParse(await readJson(res));
  if (!parsed.success) throw new AppError('AI_OUTPUT_INVALID', 'AI service response does not match AgentResponse', parsed.error.issues);
  return parsed.data;
}
