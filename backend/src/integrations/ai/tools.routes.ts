import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError } from '../../shared/contracts/errors.js';
import { toolNames, toolSchemas, type ToolContext, type ToolName } from '../../shared/contracts/tools.js';
import { bearerToken } from '../../shared/http.js';
import { ToolInvocation } from '../../shared/models.js';
import { toolHandlers } from '../../providers/tools.js';
import { findTrip } from '../../modules/trips/trips.service.js';
import { verifyToolToken, type ToolTokenClaims } from './tokens.js';

type LooseToolHandler = (input: unknown, ctx: ToolContext) => Promise<unknown>;
type InvocationResult = 'success' | 'error' | 'blocked';

const SENSITIVE_KEY = /^(phone|token|passenger.*|email|age|travellerAge|preferences|homeCity|password.*)$/i;

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SENSITIVE_KEY.test(key))
      .map(([key, inner]) => [key, strip(inner)]),
  );
}

export function sanitise(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  const clean = strip(value);
  return typeof clean === 'object' && !Array.isArray(clean) ? (clean as Record<string, unknown>) : { value: clean };
}

function isToolName(name: string): name is ToolName {
  return (toolNames as string[]).includes(name);
}

async function tripKey(idOrSlug: string): Promise<string | undefined> {
  try {
    return String((await findTrip(idOrSlug))._id);
  } catch (err) {
    if (err instanceof AppError && err.code === 'TRIP_NOT_FOUND') return undefined;
    throw err;
  }
}

async function assertSameTrip(inputTripId: string, tokenTripId: string): Promise<void> {
  if (inputTripId === tokenTripId) return;
  const [inputKey, tokenKey] = await Promise.all([tripKey(inputTripId), tripKey(tokenTripId)]);
  if (!inputKey || !tokenKey || inputKey !== tokenKey) {
    throw new AppError('TOOL_SCOPE_DENIED', `Tool token is not valid for trip '${inputTripId}'`);
  }
}

function resultFor(err: unknown): InvocationResult {
  if (err instanceof AppError && (err.code === 'UNAUTHENTICATED' || err.code === 'TOOL_SCOPE_DENIED')) return 'blocked';
  return 'error';
}

async function runTool(req: FastifyRequest, name: string, claims: ToolTokenClaims): Promise<unknown> {
  if (!isToolName(name)) throw new AppError('TOOL_NOT_FOUND', `No tool '${name}'`);
  const schema = toolSchemas[name];
  const input = schema.input.parse(req.body);
  await assertSameTrip(input.tripId, claims.tripId);

  const handler = toolHandlers[name] as LooseToolHandler;
  const result = await handler(input, { userId: claims.sub, tripId: claims.tripId, correlationId: req.correlationId });

  const output = schema.output.safeParse(result);
  if (!output.success) {
    req.log.error({ tool: name, issues: output.error.issues, correlationId: req.correlationId }, 'Tool handler returned output that breaks its contract');
    throw new AppError('INTERNAL', `Tool '${name}' returned invalid output`);
  }
  return output.data;
}

async function audit(req: FastifyRequest, entry: { tool: string; agentRequestId?: string; output?: unknown; result: InvocationResult; errorMessage?: string; durationMs: number }) {
  try {
    await ToolInvocation.create({
      correlationId: req.correlationId,
      tool: entry.tool,
      agentRequestId: entry.agentRequestId,
      sanitisedInput: sanitise(req.body),
      sanitisedOutput: sanitise(entry.output),
      result: entry.result,
      errorMessage: entry.errorMessage,
      durationMs: entry.durationMs,
    });
  } catch (err) {
    req.log.error({ err, tool: entry.tool, correlationId: req.correlationId }, 'Failed to write ToolInvocation');
  }
}

export async function toolsRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { name: string } }>('/tools/:name', async (req) => {
    const started = Date.now();
    const tool = req.params.name;
    let claims: ToolTokenClaims | undefined;
    try {
      claims = verifyToolToken(bearerToken(req));
      const output = await runTool(req, tool, claims);
      await audit(req, { tool, agentRequestId: claims.requestId, output, result: 'success', durationMs: Date.now() - started });
      return output;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      await audit(req, { tool, agentRequestId: claims?.requestId, result: resultFor(err), errorMessage, durationMs: Date.now() - started });
      throw err;
    }
  });
}
