# Integration changes in agents/ (for the AI team)

These are the changes the integration branch made inside `agents/` so the Tavira backend can call `/v1/run`
and save the journey. Only the integration layer was touched: request and response shapes, tool calls through
the backend, and contract imports. The agents, the prompts and the planner's route logic are yours and were
not rewritten.

Run setup: the backend calls `POST http://127.0.0.1:4000/v1/run` (`AI_SERVICE_URL=http://127.0.0.1:4000/v1`)
with our `AgentRequest` and the tool token as `Authorization: Bearer …`. Every train, flight, stay and commute
must come from `POST {context.toolBaseUrl}/internal/tools/{search_transport|search_stays|estimate_commute}`
with that same bearer token.

## What changed

### Contracts: one source of truth
- `src/shared/contracts/{agent,journey,plan,tools,trip,preferences,community}.ts` are now one-line re-exports of
  `backend/src/shared/contracts/*.ts`. Your copies had drifted from ours (`computeTotals`, the arrival-label
  check, plan fields, an extra `warnings` on `TransportSearchResult`, defaults on `mode` and `approval`).
  Change a contract in `backend/src/shared/contracts/`, never here.
- Your own schemas (`agent-request.schema.ts`, `agent-response.schema.ts`, `domain-payloads.schema.ts`,
  `flight-search.schema.ts`, `journey.schema.ts`, `layover.schema.ts`) are unchanged.
- zod: our contracts use zod 4 and this service uses zod 3. Your code stays on zod 3 (moving it to zod 4 breaks
  66 places in your agent schemas). The contracts resolve `zod` from `backend/node_modules` (zod 4.6.7), so
  run `npm ci` in `backend/` before building or testing `agents/`.
- `tsconfig.json`: `rootDir` is now `..` so `tsc` can compile the imported backend contracts. The build output
  moved: `dist/agents/src/server.js` (`main` and `start` updated).
- `npm run build` now runs `scripts/link-contract-zod.mjs` after `tsc`. It links
  `dist/backend/node_modules/zod` to the backend's zod 4, so only the compiled contracts get zod 4.
- Added the `@types/ws` dev dependency. `tsc --noEmit` now has 0 errors; it had 2 before.
- `src/agents/trip-planner/trip-planner.graph.ts`: reads `warnings` from transport results through a cast,
  because our `TransportSearchResult` has no `warnings` field (type change only).
- **Docker:** `Dockerfile` copies only `agents/`, so it can no longer build. To fix it, build with the repo root
  as the context, and at build time copy `backend/src/shared/contracts/` (to `backend/src/shared/contracts/`
  next to `agents/`) and install zod 4 for it (`backend/package*.json` + `npm ci`, or zod 4.6.7 under
  `backend/node_modules`), then run `npm run build` so `scripts/link-contract-zod.mjs` can link it. The runtime
  image needs `dist/` plus that zod. Not changed here.

### /run answers
- `src/api/routes/agents.routes.ts`:
  - Before replying, the plan and replan journeys are parsed with our `Journey` schema, and the whole answer
    with our `AgentResponse`.
  - A planner or tool failure now answers HTTP 200 with `AgentResponse` `status: 'failed'` and the reason in
    `warnings`. Previously it was a 4xx/5xx with `AGENT_EXECUTION_ERROR`, `UNAVAILABLE` or `TIMEOUT`. The
    backend stores that reason on the execution.
  - "I need more information" answers `status: 'needs_input'` with `data.question`.
  - A missing `toolBaseUrl` still answers 503 `NOT_CONFIGURED`.
- `src/runtime/journey/gateway-journey-planner.service.ts`: new `PlannerError` (`failed` or `needs_input`).
  Fallbacks that invented data were removed:
  - The invented train card (12785, ₹395) and flight card (QP 1331, ₹19,935) used when a search returned
    nothing. A search with no cards now fails the run with `search_transport (train|flight) returned no …`.
  - The fallback to the sample's events (Interview in Bangalore, Conference in Navi Mumbai) when nothing was
    parsed, and the regex parser that ran when Groq failed:
    - A Groq timeout or error now fails the run (`Groq did not answer within 3.5 s`).
    - A Groq reply that isn't JSON fails the run.
    - A Groq reply with no events, or an event without a place or label, answers `needs_input`.
  - The invented times: an unreadable event time returned `2026-11-15T12:00`, and a bad time in
    `addMinutesToIstIso` returned `2026-11-15T13:00`. Both now raise `PlannerError`.
  - Journey rule violations from `validateJourney` (`errors`) now fail the run instead of only being logged.
- `src/app.ts`: `/health` is also served under `/v1` and `/api/v1`. The backend probes
  `{AI_SERVICE_URL}/health`.

### Tool and event calls through the backend
- `src/integrations/claude/claude-tools.client.ts`:
  - Unwraps the backend envelope `{ status: 'success', data }`. Before this, every real backend reply failed
    to parse; it only worked against the local stand-in, which replies without the envelope.
  - `{ status: 'failed', code, message }` becomes an error carrying the backend's code and message.
  - Calls one URL. The retry against `/v1/internal/tools/...` after a 404 is gone.
  - The "use unvalidated output anyway" branches on a schema mismatch are gone. Tool output must match our
    schema.
  - The invented request defaults are gone (`'Hyderabad'`, `'Bengaluru'`, `'2026-11-15'`, `'City Center'`,
    `checkIn 2026-11-15`, `checkOut 2026-11-16`). The backend validates what you send.
  - The default timeout went from 7 s to 25 s, because live provider lookups take up to about 7 s.
  - Retries only on network errors and 502/503/504. Timeouts are not retried, because the first call may
    still be spending SerpApi or RailRadar quota.
- `src/shared/utils/agent-events.ts`: posts once to `{toolBaseUrl}/internal/agent-events` with a 5 s timeout,
  and logs a warning if it fails. It used to try `/v1/internal/agent-events`, `/v1/events` and
  `/v1/agent-events` first.
- `src/server.ts`: the local tools stand-in (`claude-tools-server.ts`) used to start on port 3000, the
  backend's port, and serve made-up cards. It now starts only with `ENABLE_LOCAL_TOOL_SERVER=1`
  (documented in `.env.example`).

### Tests
- `tests/helpers/backend-envelope.ts`: wraps fake tool replies in the backend envelope (`enveloped` for fetch
  mocks, `withBackendEnvelope` for http servers). Used in `trip-planner-agent`, `trip-planner-contract`,
  `original-contract-compat`, `claude-tools-integration` and `tool-gateway-joint`.
- Fixtures now carry the fields our contract requires: `departAt` and `arriveAt` on cards, `nights` and
  `totalAmount` on stays.
- `/run` requests in tests send `mode: 'plan'`, as the backend always does.
- The unreachable-gateway tests now expect HTTP 200 with `status: 'failed'` and the reason.
- Groq is stubbed where `/run` plans, because Groq is now the only event extractor.
- `tests/unit/config.test.ts:336` held a real Google Maps API key. It was replaced with a fake one.
  **Rotate that key.**
- Result on the 18 test files that cover these areas, with metered keys blanked: 60 passed, 10 failed. The
  same 10 failed before these changes: 4 in `contracts.test.ts`, and 6 files that import modules that don't
  exist (`src/agents/booking/…`, `budget/…`, `destination/…`, `discovery/…`, `itinerary/…`, `local_guide/…`).
  The full suite crashes a vitest worker (`ERR_IPC_CHANNEL_CLOSED`) on Node 26 before and after.

## Still hard-coded in the plan-mode planner (yours to fix)

All in `src/runtime/journey/gateway-journey-planner.service.ts`. Today it only gives a sensible journey for the
sample message (Hyderabad → Bangalore interview → Navi Mumbai conference).

| What | Where | Do instead |
| --- | --- | --- |
| Train search date `'2026-11-14'` | first `searchTransport` (train) | Use the day before or the day of the first event, from `context.events` / the extracted event `at`, with `arriveBy` the event time minus a buffer |
| Fixed stage times: commute 1 `18:30–18:35` (and `departAt`), commute 2 `06:20–06:30`, commute 3 `03:17–04:05`, commute 4 `08:05–08:35` on 14–16 Nov | `stages.push` blocks | Derive from the chosen card's `departAt` / `arriveAt` and the commute's `minutes` (leave before departure; arrive after arrival) |
| Train/flight picked by regex `/ashokapuram\|12785/i` and `/akasa\|1331/i` | `trainCard`, `flightCard` | Choose from the returned cards by arrival before the event, price and duration, using your preferences |
| Station and airport coordinates (Kacheguda, KSR Bengaluru, Kempegowda, CSMIA) used when a card has no `fromPoint` / `toPoint` | `departureStation`, `arrivalStation`, `airportBlr`, `airportBom` | Use the card's `fromPoint` / `toPoint` from our tool result; if a card has none, skip that card or fail; don't fill in a city's coordinates |
| Fallbacks `'SL'`, `'Kacheguda'`, `'11h 05m'`, `665`, `'Economy'`, `'2h 00m'`, `120`, `'Kempegowda …'` in titles and durations | transport stages | Use the card fields only (they are required by the contract) |
| Origin point `Hyderabad 17.385, 78.4867` when `context.originPoint` is missing; default origin `'Hyderabad'` | `originPoint`, `extractTripDetails` | Use `context.originPoint` / `context.trip.origin`; if missing, answer `needs_input` |
| Second hop always `to: 'Mumbai'` (flight) | second `searchTransport` | Search to the next event's place (`ev.placeText` or its point) |
| Only 2 events (`events[0]`, `events[1]`), and hop 1 is always a train and hop 2 always a flight | whole `planJourney` | Loop over N events; pick the mode per hop from distance, time available and `context.preferences.transport` |
| Snack break extra, fixed at `00:38`, 20 min, ₹150 | train stage `extras` | Derive it or leave it out |
| Event duration fixed at 60 min | event stages | Use the event's own end time if known; otherwise state the assumption |
| `search_stays` result is fetched but never used (no stay stage) | hop 2 | Add a stay stage from a `search_stays` result when there is an overnight gap, or don't call it |
| Groq extraction timeout 3.5 s; prompt says "if year is not mentioned, use 2026" | `extractTripDetails` | Allow a realistic timeout for `openai/gpt-oss-120b`, and take the year from the trip dates in `context.trip` |
| `context.events` from the backend is ignored; events are always re-extracted from the message | `planJourney` | Use `context.events` when the trip already has events |

Also outside the `/run` path: `src/runtime/journey/hop-tool-executor.service.ts` calls SerpApi and OSRM
directly, and is used by your own `/journey` routes and `journey-replan.service.ts`. The backend never calls
those, but any new planning work must go through our tools instead. The local tools stand-in
(`claude-tools-server.ts`) returns made-up cards and is for offline development only.

## Live check (one run, 2026-11-14)
- Message: the sample's own message, sent through `POST /v1/agent/messages` as `aarav@tavira.demo`.
- Result: `completed` in 19 s, journey saved as version 1.
  - 8 stages: train 12785 ₹395, flight Akasa QP 1335 ₹22,185.
  - Per person ₹24,300, travel 863 min.
- Tool calls: 7 `toolInvocations` rows, all `success`.
  - 2 × `search_transport` (train: 10 cards, flight: 5 cards)
  - 1 × `search_stays` (3 stays)
  - 4 × `estimate_commute`
- Quota used: SerpApi 3 (52 → 55 of 240), RailRadar 4 (52 → 56 of 95).
