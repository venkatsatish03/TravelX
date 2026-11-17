/**
 * Test helpers that make fake tool gateways answer like the real Tavira backend.
 * The backend wraps every reply: { status: 'success', data } or { status: 'failed', code, message, details }.
 */
import type http from 'node:http';

type FetchImpl = (url: any, init?: any) => Promise<Response>;

function wrap(status: number, body: unknown): unknown {
  if (status >= 200 && status < 300) return { requestId: 'test', status: 'success', data: body, warnings: [] };
  // Already a backend failure (code, message, details): send as the backend would.
  if (typeof body === 'object' && body !== null && (body as { status?: unknown }).status === 'failed') return { requestId: 'test', ...body };
  const message =
    typeof body === 'object' && body !== null && 'error' in body ? String((body as { error: unknown }).error) : 'Request failed';
  return { requestId: 'test', status: 'failed', code: status === 404 ? 'NOT_FOUND' : 'INTERNAL', message };
}

/** Wraps a fetch mock so JSON replies come back inside the backend envelope. */
export function enveloped(impl: FetchImpl): FetchImpl {
  return async (url, init) => {
    const res = await impl(url, init);
    if (!String(url).includes('/internal/tools/')) return res;
    const body = await res.clone().json().catch(() => undefined);
    if (body === undefined) return res;
    return new Response(JSON.stringify(wrap(res.status, body)), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  };
}

/** Wraps an http.createServer handler so JSON replies go out inside the backend envelope. */
export function withBackendEnvelope(handler: http.RequestListener): http.RequestListener {
  return (req, res) => {
    const end = res.end.bind(res) as (chunk?: unknown, ...rest: unknown[]) => http.ServerResponse;
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk === 'string' && (req.url ?? '').includes('/internal/tools/')) {
        try {
          chunk = JSON.stringify(wrap(res.statusCode, JSON.parse(chunk)));
        } catch {
          // not JSON: send as is
        }
      }
      return end(chunk, ...rest);
    }) as typeof res.end;
    return handler(req, res);
  };
}
