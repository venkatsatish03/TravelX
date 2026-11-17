# Tavira backend · Build plan for Sanjeev

**Hand this file and `BUILD-SHARED-CONTRACTS.md` to Claude Code. Work through the steps in order. Each step ends with a check that must pass before you move on.**

## Goal of this sprint (Feature 1: trip planning)

1. The app sends a spoken or typed trip request to `POST /v1/agent/messages`.
2. The backend runs the planner. In **mock mode** that is Samith's ranking engine; in **live mode** it is the AI engineer's service.
3. The three plans are saved and pushed to the app over Socket.IO as `trip.plan.ready`.
4. The app reads them from `GET /v1/trips/:id/plans`. Samith builds that endpoint.

## Your half: platform, auth, the request pipeline and the AI integration

Samith's half is data, seeding, providers, the ranking engine and the trips API. You share `src/shared/contracts/*` and the interfaces table in `BUILD-SHARED-CONTRACTS.md`.

### Files you own (only edit these)

```
src/apps/build-app.ts            new
src/apps/api.ts                  rewrite
src/apps/app.api.ts              keep as is
src/shared/config.ts
src/shared/logger.ts
src/shared/redis.ts
src/shared/queues.ts
src/shared/sockets.ts
src/shared/http.ts               new
src/shared/contracts/*           shared, commit first
src/shared/request-user.ts       shared, commit first
src/modules/auth/auth.routes.ts
src/modules/auth/auth.service.ts
src/modules/auth/auth.schemas.ts
src/modules/auth/auth.test.ts
src/modules/planning/planning.routes.ts
src/modules/planning/planning.service.ts
src/modules/planning/planning.schemas.ts
src/modules/planning/planning.test.ts
src/modules/planning/agent-run.ts       new
src/integrations/ai/client.ts
src/integrations/ai/tokens.ts
src/integrations/ai/tools.routes.ts
src/integrations/ai/events.routes.ts
src/integrations/ai/ai.test.ts          new
```

Do not edit models, `src/providers/*`, `src/modules/trips/*` or `src/modules/ranking/*`. Those are Samith's. If you need a change there, ask him.

## What already exists in the repo

- `src/apps/api.ts`: Fastify server with `/` and `/health`. It self-starts on import. You will split it.
- `src/shared/mongoose.ts`: `connectMongoDB`, `checkMongoHealth`. Reads `MONGODB_URL`. Keep it.
- 8 Mongoose models from Samith: `User`, `Consent`, `Preference`, `Trip`, `TripVersion`, `RouteLeg`, `AgentExecution`, `ToolInvocation`. All are re-exported from `src/shared/models.ts`.
- Every other file under `src/` is empty.
- `package.json` is ESM (`"type": "module"`), with NodeNext resolution. Every relative import needs a `.js` extension.

## Rules for every step

- TypeScript strict, ESM, `.js` extensions on relative imports.
- No code comments. Small files, clear names.
- Validate every request body with zod using `Schema.parse(req.body)`. `ZodError` is mapped to a 400 by the error handler, so don't use a Fastify type provider.
- Throw `AppError` from `src/shared/contracts/errors.ts` for every expected failure. Never `reply.code().send()` an error by hand.
- Route handlers return plain data. The envelope is added for you (step 3).
- Money is integer rupees everywhere (₹1,675 = 1675).
- Before every commit: `npm run typecheck` and `npm test` pass.

## Dependencies to add

```
npm i jsonwebtoken bullmq ioredis
npm i -D vitest @types/jsonwebtoken
```

Add these scripts to `package.json` (Samith adds `seed`; merge both):

```json
"typecheck": "tsc --noEmit",
"test": "vitest run"
```

---

## Step 1 · Commit the shared contracts (first 30 minutes)

Create the four files in `BUILD-SHARED-CONTRACTS.md` exactly as written. Push them to `main` and tell Samith.

**Check:** `npm run typecheck` passes.

## Step 2 · Config and logger

`src/shared/config.ts` validates env at boot with zod and exports a frozen `config` object:

| Var | Rule |
| --- | --- |
| `PORT` | number, default 3000 |
| `HOST` | default `0.0.0.0` |
| `NODE_ENV` | `development` \| `test` \| `production`, default `development` |
| `MONGODB_URL` | required |
| `JWT_SECRET` | required, min 16 chars |
| `REDIS_URL` | optional. Without it the queue runs in-process |
| `AI_SERVICE_URL` | optional. Without it, `aiMode = 'mock'` |
| `AI_TOOL_SECRET` | required when `AI_SERVICE_URL` is set, min 16 chars |
| `AI_TIMEOUT_MS` | number, default 60000 |
| `PUBLIC_BASE_URL` | default `http://localhost:${PORT}`. Sent to the AI service so it knows where to call tools |
| `DEMO_LOGIN` | boolean, default `true` unless `NODE_ENV=production` |

Also export `aiMode: 'mock' | 'live'`. If config is invalid, print the list of bad vars and exit with code 1.

`src/shared/logger.ts` exports a pino logger. Fastify already ships pino, so use `pino` from Fastify's dependency or add it. Use pretty output in development only if `pino-pretty` is installed, otherwise JSON.

Update `.env.example` with every variable above.

**Check:** starting with a missing `JWT_SECRET` exits with a clear message.

## Step 3 · App builder, envelope, errors, correlation ID, auth guard

Create `src/apps/build-app.ts` exporting `buildApp(): Promise<FastifyInstance>`. It must not connect to Mongo or listen; that keeps it usable in tests.

Inside `buildApp`:

1. Register `@fastify/cors` with `origin: '*'`.
2. Correlation ID: an `onRequest` hook that sets `req.correlationId` from header `x-correlation-id`, or a new `crypto.randomUUID()`, and echoes it back in the response header.
3. Envelope: a `preSerialization` hook. If the payload is an object that already has both `requestId` and `status`, return it unchanged. Otherwise return `{ requestId, status: 'success', data: payload, warnings: [], createdAt, schemaVersion: '1.0' }`.
4. Error handler (`setErrorHandler`):
   - `AppError` → its `statusCode`, body `{ requestId, status: 'failed', code, message, details }`.
   - `ZodError` → 400 `VALIDATION_FAILED`, with `details: error.issues`.
   - Anything else → 500 `INTERNAL`. Log the error; never leak the stack.
5. `setNotFoundHandler` → 404 `NOT_FOUND` in the same shape.
6. Public routes: `GET /`, `GET /health` (move them from the current `api.ts`).
7. Auth guard as a plugin in `src/shared/http.ts`: `requireUser` reads `Authorization: Bearer <jwt>`, verifies it with `JWT_SECRET`, loads nothing from the database, and sets `req.user = { id: payload.sub }`. Missing or invalid token → `AppError('UNAUTHENTICATED')`.
8. Route mounting:
   - `/v1/auth/*` (public login, protected `/v1/me`)
   - a scoped plugin under prefix `/v1` with `requireUser` as a `preHandler`, registering your `planningRoutes` and Samith's `tripsRoutes`
   - `/internal/*` routes (tool token auth, step 7)

Rewrite `src/apps/api.ts`: `connectMongoDB()` → `buildApp()` → `attachSockets(app)` → `startAgentRunner()` → `listen`. Keep `app.api.ts` importing it, so `npm run dev` still works.

**Check:**
- `GET /health` → `{ status: 'success', data: { status: 'ok', … } }`
- `GET /v1/me` without a token → 401 with `code: 'UNAUTHENTICATED'`
- `GET /nope` → 404 `NOT_FOUND`

## Step 4 · Auth (demo login)

`src/modules/auth/auth.schemas.ts`: `DemoLoginBody = z.object({ phone: z.string().regex(/^\+[1-9]\d{7,14}$/) })`.

`src/modules/auth/auth.service.ts`:
- `demoLogin(phone)` finds a `User` by phone. If there is none and `DEMO_LOGIN` is true, it creates one (locale `en-IN`), named from the newest pending circle invite for that phone, else "Traveller". If `DEMO_LOGIN` is false it throws `USER_NOT_FOUND`. It returns `{ accessToken, user: { id, name, phone } }`, where the token is a JWT `{ sub: userId }` signed with `JWT_SECRET`, expiring in 7d.
- `getMe(userId)` returns `{ id, name, phone, locale }`.

`src/modules/auth/auth.routes.ts`:
- `POST /v1/auth/demo-login` is public. If `config.DEMO_LOGIN` is false, it throws `NOT_FOUND`.
- `GET /v1/me` requires a user.

The seeded demo users (Samith's seed) are Aarav `+919900000001`, Ravi `+919900000002`, Kiran `+919900000003` and Priya `+919900000004`.

**Check (after Samith's seed has run):** `POST /v1/auth/demo-login {"phone":"+919900000001"}` returns a token, and `GET /v1/me` with that token returns Aarav.

## Step 5 · Queue abstraction

`src/shared/redis.ts` exports a lazily created `ioredis` connection only when `REDIS_URL` is set, with `maxRetriesPerRequest: null` (BullMQ needs this).

`src/shared/queues.ts` exports:

```ts
export interface AgentRunJob { executionId: string }
export function enqueueAgentRun(job: AgentRunJob): Promise<void>
export function startAgentRunner(handler: (job: AgentRunJob) => Promise<void>): void
```

- With `REDIS_URL`, it uses a BullMQ queue named `agent-run` and a Worker in the same process: concurrency 2, 1 retry, backoff 5 s, `removeOnComplete: 100`.
- Without `REDIS_URL`, it uses an in-process queue. `enqueueAgentRun` calls the handler in `setImmediate`, and handler errors are caught and logged.

**Check:** a unit test shows that in-process mode runs the handler once per enqueue.

## Step 6 · Sockets

`src/shared/sockets.ts`:

```ts
export function attachSockets(app: FastifyInstance): void
export function emitToTrip(tripId: string, event: string, payload: unknown): void
export function emitToUser(userId: string, event: string, payload: unknown): void
```

- Attach `new Server(app.server, { cors: { origin: '*' } })`.
- Handshake auth: `socket.handshake.auth.token` is the same JWT. If it's invalid, reject the connection.
- On connect, join `user:<userId>`.
- Client event `trip:join` `{ tripId }`: call `findTrip(tripId)` and `assertTripMember(trip, userId)` from Samith's trips service, then join `trip:<trip._id>`, and also `trip:<trip.slug>` when a slug exists. Ack `{ ok: true }` or `{ ok: false, code }`.
- `emitToTrip` is a no-op before `attachSockets` runs, so tests don't need sockets.

Events you emit in this sprint:

| Event | Payload |
| --- | --- |
| `agent.execution.updated` | `{ executionId, tripId, status, step?, message? }` |
| `trip.plan.ready` | `{ tripId, version }` (the `tripId` is the slug) |

**Check:** a small socket.io-client test joins `trip:chennai` with Aarav's token and receives a test emit.

## Step 7 · AI integration

### 7a · `src/integrations/ai/tokens.ts`

```ts
export interface ToolTokenClaims { sub: string; tripId: string; requestId: string; scope: 'tools' }
export function signToolToken(claims: Omit<ToolTokenClaims, 'scope'>): string
export function verifyToolToken(token: string): ToolTokenClaims
```

These are JWTs signed with `AI_TOOL_SECRET` (in mock mode, `JWT_SECRET`), expiring in 10 minutes. Verification failure → `AppError('UNAUTHENTICATED')`.

### 7b · `src/integrations/ai/client.ts`

```ts
export async function runAgent(request: AgentRequest, toolToken: string): Promise<AgentResponse>
```

- `POST ${AI_SERVICE_URL}/run` with the JSON body `AgentRequest` and header `Authorization: Bearer <toolToken>`. Set `context.toolBaseUrl = PUBLIC_BASE_URL`.
- Abort after `AI_TIMEOUT_MS` (`AbortController`). Timeout or network error → `AppError('AI_SERVICE_FAILED')`.
- A non-2xx response → `AI_SERVICE_FAILED`, with the status and the first 500 chars of the body in `details`.
- Parse the body with `AgentResponse`. Failure → `AI_OUTPUT_INVALID`.

Add the agent contract to `src/shared/contracts/agent.ts` (yours):

```ts
import { z } from 'zod';
import { TripPlans } from './plan.js';

export const AgentRequest = z.object({
  requestId: z.string(),
  userId: z.string(),
  tripId: z.string(),
  agent: z.string(),
  message: z.string().min(1),
  context: z.record(z.string(), z.unknown()),
  approval: z.object({ approvalId: z.string() }).nullable(),
});
export type AgentRequest = z.infer<typeof AgentRequest>;

export const AgentResponse = z.object({
  requestId: z.string(),
  status: z.enum(['success', 'partial', 'requires_approval', 'failed']),
  data: z.looseObject({ plans: TripPlans.optional() }),
  warnings: z.array(z.string()).default([]),
  sources: z.array(z.object({ name: z.string(), retrievedAt: z.string() })).default([]),
  schemaVersion: z.string(),
});
export type AgentResponse = z.infer<typeof AgentResponse>;

export const AgentEvent = z.object({
  requestId: z.string(),
  step: z.string(),
  status: z.enum(['started', 'finished', 'needs_input', 'failed']),
  message: z.string().optional(),
});
export type AgentEvent = z.infer<typeof AgentEvent>;
```

Share this file with the AI engineer. It is the contract they implement.

### 7c · `src/integrations/ai/tools.routes.ts`: `POST /internal/tools/:name`

1. Read the `Bearer` token and call `verifyToolToken`.
2. Check `name` is in `toolNames`, else `TOOL_NOT_FOUND`.
3. Parse the body with `toolSchemas[name].input` (400 on failure).
4. If `input.tripId` differs from the token's `tripId` → `TOOL_SCOPE_DENIED`. Compare after resolving both through `findTrip`, so a slug and an id for the same trip match.
5. Call `toolHandlers[name](input, { userId: claims.sub, tripId: claims.tripId, correlationId })`.
6. Parse the result with `toolSchemas[name].output`. Failure → `INTERNAL` (it's a bug on our side, so log it loudly).
7. Write a `ToolInvocation` document every time, success or failure: `correlationId`, `tool`, `agentRequestId = claims.requestId`, sanitised input and output (drop any key named `phone`, `token` or `passenger*`), `result`, `durationMs`, `errorMessage`.
8. Return the result. It is enveloped like every other route.

### 7d · `src/integrations/ai/events.routes.ts`: `POST /internal/agent-events`

Same token auth. Parse `AgentEvent`. Find the `AgentExecution` by `requestId`. Append a step `{ stepIndex, kind: 'decision', label: step, durationMs: 0, startedAt: now }`, and set `status` to `running` (or `awaiting_approval` on `needs_input`). Emit `agent.execution.updated` to the trip. Return `{ ok: true }`.

**Check:** with a token from `signToolToken`, `POST /internal/tools/search_transport {"tripId":"chennai","mode":"train"}` returns train cards and creates one `toolInvocations` document. The same call with a token for `araku` → 403 `TOOL_SCOPE_DENIED`.

## Step 8 · Planning endpoints and the agent runner

`src/modules/planning/planning.schemas.ts`:

```ts
export const SendMessageBody = z.object({ tripId: z.string().min(1), message: z.string().trim().min(1).max(2000) });
```

`src/modules/planning/planning.routes.ts` (mounted under the authenticated `/v1` scope):

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/agent/messages` | Parse the body. `findTrip`, then `assertTripMember`. Create an `AgentExecution` `{ requestId: correlationId, userId, tripId: trip._id, agent: 'trip_planner_agent', goal: message, status: 'queued' }`. Call `enqueueAgentRun({ executionId })`. Reply **202** with `{ executionId, tripId: trip.slug ?? trip.id, status: 'queued' }`. |
| GET | `/agent/executions/:id` | Load the execution and check the user owns it (else `NOT_FOUND`). Return `{ executionId, tripId, status, steps, errorMessage, startedAt, finishedAt }`. |

`src/modules/planning/agent-run.ts` exports `runAgentJob({ executionId })`, which is passed to `startAgentRunner` in `api.ts`:

1. Load the execution and trip. Set `status: 'running'` and emit `agent.execution.updated`.
2. **Mock mode** (`aiMode === 'mock'`): `plans = await buildPlans(trip.slug ?? trip.id)`.
3. **Live mode**: build the `AgentRequest` (`requestId`, `userId`, `tripId` = slug or id, `agent`, `message` = goal, `context: { toolBaseUrl, travellers, criticalEvents }`, `approval: null`). Then `toolToken = signToolToken(...)` and `res = await runAgent(request, toolToken)`.
   - `res.status === 'failed'` → `AI_SERVICE_FAILED`.
   - `res.status === 'requires_approval'` → set the execution to `awaiting_approval`, emit, stop.
   - No `res.data.plans` → `AI_OUTPUT_INVALID`.
   - Otherwise `plans = TripPlans.parse(res.data.plans)`.
4. `const { version } = await savePlanVersion(trip.slug ?? trip.id, plans, userId)`.
5. Set the execution to `completed` with `finishedAt`. Emit `agent.execution.updated` and then `trip.plan.ready { tripId: slug, version }`.
6. On any error, set it to `failed` with `errorMessage`, emit `agent.execution.updated` with `status: 'failed'` and `message`, then rethrow so BullMQ records it. **Never save partial plans.**

**Check (mock mode, after Samith's seed):**
1. Log in as Aarav.
2. Open a socket and join `trip:chennai`.
3. `POST /v1/agent/messages {"tripId":"chennai","message":"Visa interview Thursday 10 AM"}` → 202.
4. Within 2 s the socket receives `agent.execution.updated` (running, then completed) and `trip.plan.ready`.
5. `GET /v1/agent/executions/:id` shows `completed`.
6. `GET /v1/trips/chennai/plans` returns three plans.

## Step 9 · Tests (Vitest)

Use `buildApp()` with `app.inject`, and `vi.mock` Samith's services where you don't want a database.

- `auth.test.ts`: demo login happy path, unknown phone → 404, `/v1/me` without a token → 401.
- `planning.test.ts`: `POST /agent/messages` → 202 and enqueues. A non-member → 403. An empty message → 400 `VALIDATION_FAILED`.
- `ai.test.ts`: the tool route rejects a bad token (401), an unknown tool (404) and a wrong trip (403). A valid call writes a `ToolInvocation`. In live mode with a mocked `fetch`: a timeout → execution `failed` with `AI_SERVICE_FAILED`, and invalid output → `AI_OUTPUT_INVALID`.
- Envelope test: success and error bodies match the shapes in `BUILD-SHARED-CONTRACTS.md`.

## Done means

- [ ] `npm run typecheck` and `npm test` pass.
- [ ] Mock mode runs end to end: login, send a message, socket events, plans saved, plans readable.
- [ ] Live mode works against a fake AI service, such as a 20-line Fastify app in a test that returns a fixed `AgentResponse`.
- [ ] A failed or timed-out AI call marks the execution `failed`, the app is told over the socket, and no plans are saved.
- [ ] Every tool call shows up in `toolInvocations`.

## Order and sync points with Samith

| When | You | Samith |
| --- | --- | --- |
| First 30 min | Step 1: push the shared contracts | Pull them, start fixing models |
| Morning | Steps 2–5 | Models, fixtures, seed, thin services |
| **Sync A** | Pull Samith's models, seed and thin `buildPlans`/`toolHandlers` | Push them |
| Afternoon | Steps 6–8 | Real ranking engine, trips routes |
| **Sync B** | Run the mock-mode check in step 8 together | Same |
| Next | Step 9, then live mode with the AI engineer | Ranking tests, picker endpoint |

Out of scope for this sprint: approvals, booking, tracking and community. Those are Feature 2 and 3.

---

# Part 2 · Live-demo hardening

Start after Sync B. Read "Part 2" in `BUILD-SHARED-CONTRACTS.md` first.

**Goal:** a judge says any trip ("Bangalore to Goa this Friday, 3 of us, under 6k each") and gets three plans in seconds. That has to hold even when the AI service is down or slow.

New files you own:

```
src/shared/contracts/trip.ts            shared, commit to main first
src/modules/trips/trips.create.routes.ts
src/modules/planning/extract.ts
src/modules/planning/extract.test.ts
src/modules/planning/rehearsal.test.ts
```

## Step 10 · Trip creation

1. Commit `src/shared/contracts/trip.ts` exactly as written in the shared doc. Push it to `main` and tell Samith.
2. `trips.create.routes.ts` adds `POST /v1/trips` under the authenticated scope. It parses the body with `TripDraft`, calls Samith's `createTrip(draft, req.user!.id)` and replies **201** with `{ id, tripId }`. An unknown city comes back as Samith's `VALIDATION_FAILED` with `details.field`.
3. Mount it in `build-app.ts` next to `tripsRoutes`.

**Check:** `POST /v1/trips {"origin":"Bengaluru","destination":"Goa","startDate":"2026-11-13","travellers":3}` → 201. Then `POST /v1/agent/messages` with that `tripId` produces three plans.

## Step 11 · Messages without a trip

`SendMessageBody.tripId` becomes optional. When it is missing:

1. Extract a `TripDraft` from the message:
   - **Live mode:** call `POST ${AI_SERVICE_URL}/extract { message, today, defaultOrigin }` with an 8 s timeout and parse the response with `TripDraft`. Agree this endpoint with the AI engineer; it's a single LLM call.
   - **Mock mode, or the AI call fails:** use the rule-based `extractDraft(message, { today, defaultOrigin })` in `extract.ts`.
2. Call `createTrip(draft, userId)`, then continue exactly as before with the new trip.
3. If the destination can't be found → `AppError('TRIP_REQUIRED', 'Where are you going?', { missing: ['destination'], draft })`. The app uses `details.missing` to ask the user. Never guess a destination.

`extract.ts` rules. Use pure functions. `today` is passed in, never read from the clock inside, so tests are stable. `defaultOrigin` is `'Hyderabad'`.

| Part | Patterns |
| --- | --- |
| Cities | "from X to Y", "X to Y", "to Y", "Y trip", "visit Y". Resolve each candidate with `findCity`, trying 3-word, 2-word, then 1-word spans. Origin defaults to `defaultOrigin`. |
| Dates | today, tomorrow, day after (tomorrow), this/next + weekday, a weekday alone (the next one, not today), "13 Nov", "Nov 13", "13/11". "weekend" means the coming Saturday to Sunday. "for N days" sets the end date. |
| Deadline | A time ("10 AM", "10:30", "by 9") near interview, meeting, exam, appointment, wedding, "reach by" or "before". It becomes `deadline` at that date in `+05:30`, with `deadlineLabel` set to the noun, and `purpose: 'business'`. |
| Travellers | "N of us" → N. "me and N friends" → N+1. "N friends" → N+1. "family of N" → N. "solo" or "alone" → 1. "with my wife/husband/partner" → 2. |
| Budget | "under 6k", "₹6,000", "6000 rupees", "budget 6k". Per person unless "total" is said, in which case divide by travellers. Store integer rupees. |

`extract.test.ts` needs at least 20 phrases, including:
- the two demo sentences
- Hindi-English mixes ("kal Chennai jaana hai") → origin Hyderabad, destination Chennai, tomorrow
- a sentence with no destination → `TRIP_REQUIRED`
- "Vizag" and "Bengaluru/Bangalore" aliases

## Step 12 · The AI must never be a single point of failure

Change `agent-run.ts` live mode:

- Lower the `AI_TIMEOUT_MS` default to 25000.
- On `AI_SERVICE_FAILED`, `AI_OUTPUT_INVALID` or a timeout: log it, then emit `agent.execution.updated { status: 'running', message: 'Planning offline, AI is unavailable' }`. Then run `buildPlans` and save with the warning `planned_without_ai`.
- A plan the AI returned that fails `TripPlans.parse` gets the same fallback.
- Mark the execution `failed` only if `buildPlans` itself fails.

Add `DEMO_SAFE` to config (boolean, default false). When it's true:
- `aiMode` is forced to `mock`.
- Samith's chain skips live adapters.

This is the on-stage kill switch: flip one env var and restart.

## Step 13 · Deep health

`GET /health/deep` (public) returns:

```json
{ "mongo": "ok", "redis": "ok|off|down", "ai": "ok|off|down", "aiMode": "live|mock", "demoSafe": false, "providers": { "fixtures": "ok", "estimator": "ok", "live": ["…"] } }
```

- AI is checked with `GET ${AI_SERVICE_URL}/health` and a 2 s timeout.
- Providers come from Samith's registry.
- Respond within 3 s even if everything is down.

## Step 14 · Rehearsal test

`rehearsal.test.ts` runs in mock mode against an in-memory Mongo with Samith's seed and city data. For each of these 10 messages it goes message → extract → createTrip → buildPlans → savePlanVersion, and asserts three plans with totals that add up, in under 3 s each:

1. "Visa interview in Chennai Thursday 10 AM"
2. "Araku this weekend with 3 friends"
3. "Bangalore to Goa Friday, 3 of us, under 6k each"
4. "Delhi to Jaipur tomorrow solo"
5. "Mumbai to Pune meeting at 11 AM day after"
6. "Hyderabad to Vizag for 3 days with my wife"
7. "Kolkata to Darjeeling next Saturday, family of 4"
8. "Chennai to Pondicherry this weekend"
9. "Hyderabad to Tirupati tomorrow, budget 3000"
10. "kal Bangalore jaana hai"

## Done means (Part 2)

- [ ] Any of the 10 rehearsal messages produces three plans with the AI service switched off.
- [ ] Killing the AI service mid-run still gives plans, with a socket message saying so.
- [ ] A message without a destination comes back as `TRIP_REQUIRED` with `missing`. It never crashes.
- [ ] `DEMO_SAFE=true` produces no outgoing network calls except Mongo.
- [ ] `/health/deep` answers in under 3 s with everything down.
