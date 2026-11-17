# Tavira backend · Build plan for Samith

**Hand this file and `BUILD-SHARED-CONTRACTS.md` to Claude Code. Work through the steps in order. Each step ends with a check that must pass before you move on.**

## Goal of this sprint (Feature 1: trip planning)

The app must be able to read three ranked, door-to-door plans for each demo trip, let the user swap a step, and pick a plan. Sanjeev's side sends requests in, runs the planner and pushes socket events. Your side produces the plans.

## Your half: data, seed, providers, the ranking engine and the trips API

Sanjeev's half is config, auth, envelope and errors, the queue, sockets and the AI integration. You share `src/shared/contracts/*` and the interfaces table in `BUILD-SHARED-CONTRACTS.md`. **The functions in that table are promises to Sanjeev. Keep their signatures exactly.**

### Files you own (only edit these)

```
src/modules/*/*.model.ts          all models
src/shared/models.ts
src/shared/mongoose.ts
src/seed/index.ts                 new
src/seed/fixtures/types.ts        new
src/seed/fixtures/chennai.ts      new
src/seed/fixtures/araku.ts        new
src/providers/registry.ts
src/providers/mock.ts             new
src/providers/tools.ts            new
src/modules/ranking/ranking.service.ts
src/modules/ranking/ranking.engine.ts   new
src/modules/ranking/ranking.test.ts
src/modules/trips/trips.service.ts
src/modules/trips/trips.routes.ts
src/modules/trips/trips.schemas.ts
src/modules/trips/trips.test.ts
```

Do not edit `src/apps/*`, `src/shared/config.ts`, `src/shared/sockets.ts`, `src/shared/queues.ts`, `src/integrations/*`, `src/modules/auth/*.routes|service.ts` or `src/modules/planning/*.routes|service.ts`. Those are Sanjeev's.

## What already exists in the repo

- Your 8 models with indexes: `User`, `Consent`, `Preference`, `Trip`, `TripVersion`, `RouteLeg`, `AgentExecution`, `ToolInvocation`. They are good. Step 1 lists the fixes needed to match the app and the contracts.
- `src/shared/mongoose.ts`: connection helper. It reads `MONGODB_URL`.
- Every other file under `src/` is empty.
- `package.json` is ESM with NodeNext resolution. Every relative import needs a `.js` extension.

## Rules for every step

- TypeScript strict, ESM, `.js` extensions on relative imports. No code comments.
- Money is **integer rupees** (`₹4,600` = `4600`). Never floats, never paise.
- Throw `AppError` from `src/shared/contracts/errors.ts` for expected failures.
- Route handlers return plain data. Sanjeev's app builder wraps it in the envelope.
- `req.user!.id` is set by Sanjeev's auth guard on every `/v1` route you register.
- Before every commit: `npm run typecheck` and `npm test` pass.

## Dependencies to add

```
npm i -D vitest mongodb-memory-server
```

Add this script (Sanjeev adds `typecheck` and `test`; merge both):

```json
"seed": "tsx src/seed/index.ts"
```

---

## Step 0 · Pull the shared contracts

Pull `main`. If Sanjeev hasn't pushed `src/shared/contracts/plan.ts`, `tools.ts`, `errors.ts` and `src/shared/request-user.ts` yet, create them yourself, exactly as in `BUILD-SHARED-CONTRACTS.md`. The content is identical, so the merge is clean.

## Step 1 · Fix the models

| File | Change |
| --- | --- |
| `trips.model.ts` | Add `slug: { type: String, lowercase: true, trim: true }` with a **unique sparse** index. Add `origin: { label: String }`. Change `currency` default from `'USD'` to `'INR'`. Rename `totalBudget` to `budgetPerPerson` (integer rupees, optional). Add `kind: { type: String, enum: ['time_critical', 'leisure'], default: 'leisure' }`. |
| `planning.model.ts` (`TripVersion`) | Replace `plans: IPlanOption[]` with `tripPlans: { type: Schema.Types.Mixed, required: true }` (validated by the `TripPlans` zod schema in the service, not by Mongoose). Add `selectedPlanId: { type: String, default: null }` and `selections: { type: Map, of: Number, default: {} }`. Make `itinerary` optional. Remove `ILeg` and `IPlanOption`. |
| `agent-execution.model.ts` | `agent` becomes a free `String` with default `'trip_planner_agent'` (the AI engineer owns agent names). The step's `durationMs` gets `default: 0` instead of `required`. |
| `routing.model.ts` | `TransportMode` adds `'cab'`, `'auto'`, `'metro'`. `ValueState` becomes `'estimate' \| 'quote' \| 'confirmed' \| 'unknown'` (default `'estimate'`). Fare fields are integer rupees. `currency` defaults to `'INR'`. |
| `consent.model.ts` | Add purposes `'family_sharing'`, `'sms_alerts'`, `'publication'`. |
| `shared/models.ts` | Keep the exports in sync. |

**Check:** `npm run typecheck` passes.

## Step 2 · Fixtures for the two demo trips

All the display text and numbers already exist in the mobile app at `tavira-app/src/data/demo.ts`. Port them; don't invent new ones.

### `src/seed/fixtures/types.ts`

```ts
import type { CostLine, Leg, TripPlans } from '../../shared/contracts/plan.js';
import type { TransportSearchResult } from '../../shared/contracts/tools.js';

export interface CandidateFacts {
  doorToDoorMin: number;
  daytimeLostMin: number;
  arrivesAt: string;
  comfort: number;
  risk: number;
  bookable: boolean;
  confirmationChance: number;
}

export interface Candidate {
  id: string;
  shortName: string;
  title: string;
  subtitle: string;
  stats: { value: string; label: string }[];
  costs: CostLine[];
  legs: Leg[];
  highlight: string;
  tradeoff: string;
  facts: CandidateFacts;
}

export interface TripFixture {
  slug: 'chennai' | 'araku';
  kind: 'time_critical' | 'leisure';
  title: string;
  purpose: 'business' | 'leisure';
  origin: string;
  destinations: string[];
  startDate: string;
  endDate: string;
  deadline: string | null;
  minBufferMin: number;
  budgetPerPerson: number | null;
  ownerPhone: string;
  memberPhones: string[];
  header: Omit<TripPlans, 'tripId' | 'travellers' | 'plans'>;
  comfortBadge: string;
  candidates: Candidate[];
  pickers: Record<'train' | 'flight' | 'bus', Omit<TransportSearchResult, 'cards'> & { cards: Omit<TransportSearchResult['cards'][number], 'retrievedAt'>[] }>;
  routes: Record<string, { mode: 'cab' | 'auto' | 'metro' | 'bus' | 'walk'; label: string; durationMin: number; amount: number }[]>;
  stays: { near: string; id: string; name: string; subtitle: string; amount: number }[];
  places: { near: string; name: string; kind: string; note: string }[];
}
```

### `chennai.ts`

- Slug `chennai`, kind `time_critical`. Owner Aarav `+919900000001`, solo.
- Origin Nizampet, Hyderabad. Destination Chennai.
- Deadline `2026-11-12T10:00:00+05:30` (visa interview), `minBufferMin: 60`.
- Candidates (at least 5, so the feasibility filter has something to drop):

| id | What | Facts that matter |
| --- | --- | --- |
| `train-1ac` | Overnight 1AC train. Costs and legs from the app's Recommended plan | arrives 06:40, comfort 0.8, risk 0.15, bookable, chance 0.9 |
| `train-3ac` | Overnight 3AC train (app's Budget plan) | arrives 06:40, comfort 0.5, risk 0.15 |
| `flight-eve` | Wed evening flight + hotel (app's Comfort plan) | arrives the night before, comfort 0.95, risk 0.1 |
| `train-late` | Late Superfast | arrives 09:10 → **must be dropped** (inside the 60 min buffer), chance 0.3 |
| `flight-early` | Same-day 6 AM flight | arrives 07:20, comfort 0.6, risk 0.6 |

### `araku.ts`

- Slug `araku`, kind `leisure`.
- Owner Aarav, members Ravi `+919900000002`, Kiran `+919900000003`, Priya `+919900000004`.
- Dates 13–16 Nov 2026. `budgetPerPerson: 800000`. No deadline.
- Candidates:

| id | What | Facts |
| --- | --- | --- |
| `train-vistadome` | 3AC + Vistadome (app's Recommended) | comfort 0.75, risk 0.15 |
| `sleeper-bus` | Sleeper train + ghat bus (Budget) | comfort 0.4, risk 0.2 |
| `fly-suv` | Fly + SUV + resort (Comfort) | comfort 0.95, risk 0.1 |
| `late-mail` | Late Mail, misses the Vistadome | `bookable: true`, comfort 0.5, risk 0.7 |

Copy `pickers` (train, flight, bus cards), `routes`, `stays` and `places` from the app's demo data. Keep `header` strings identical to the app (`title`, `subtitle`, `perLabel`, `backup`, `ctaNote`).

**Check:** each candidate's costs add up to the app's plan total (Chennai 1AC = ₹5,170 = `5170`).

## Step 3 · Seed

`src/seed/index.ts` (`npm run seed`):

1. `connectMongoDB()`.
2. Delete demo data only: users with the four demo phones, trips with slug `chennai` or `araku`, and their `tripVersions`.
3. Insert the users: Aarav, Ravi, Kiran, Priya, locale `en-IN`.
4. Insert both trips from the fixtures (owner and participants by phone lookup, `criticalEvents` from the deadline, `status: 'planning'`, `currentVersion: 1`).
5. For each trip: `const plans = await buildPlans(slug)` then `await savePlanVersion(slug, plans, ownerId)`.
6. Print a summary table: slug, the three plan titles, totals in ₹. Exit 0.

Re-running it must give the same result: idempotent and deterministic.

**Check:** `npm run seed` twice in a row, then `tripVersions` holds exactly one version per trip.

## Step 4 · Trips service (ship a thin version first, by Sync A)

`src/modules/trips/trips.service.ts`:

```ts
export async function findTrip(idOrSlug: string): Promise<ITrip>
export function assertTripMember(trip: ITrip, userId: string): void
export async function listTripsForUser(userId: string): Promise<{ id: string; slug: string | null; title: string; startDate: string; status: string }[]>
export async function getLatestPlans(idOrSlug: string): Promise<{ version: number; plans: TripPlans; selectedPlanId: string | null; selections: Record<string, number> }>
export async function savePlanVersion(idOrSlug: string, plans: TripPlans, createdBy: string): Promise<{ version: number }>
export async function selectPlan(idOrSlug: string, planId: string, selections: Record<string, number>): Promise<{ selectedPlanId: string; total: number; perPersonTotal: number }>
```

- `findTrip`: if `idOrSlug` is a valid ObjectId, look up by `_id`, else by `slug`. Not found → `TRIP_NOT_FOUND`.
- `assertTripMember`: owner or any participant. Otherwise `NOT_TRIP_MEMBER`.
- `savePlanVersion`: validate with `TripPlans.parse` (an invalid shape is a bug, so let the `ZodError` throw). Set `tripPlans.tripId` to the slug. The new version is `trip.currentVersion + 1`, except the very first save, which is 1. Insert the `TripVersion` and update `trip.currentVersion` in one transaction if the cluster supports it; otherwise insert, then update. Return the version.
- `getLatestPlans`: the latest `TripVersion`, or `PLANS_NOT_READY`.
- `selectPlan`: the plan must exist (else `INVALID_SELECTION`). Every key in `selections` must be a leg id in that plan that has `options`, with an index in range (else `INVALID_SELECTION` with details). Recalculate `total = plan.total + Σ(options[sel].amount − options[0].amount)`. Save `selectedPlanId` and `selections` on the latest version. Return `perPersonTotal = total` and `total = total × travellers`.

## Step 5 · Mock provider and tool handlers

`src/providers/mock.ts` reads the fixtures by trip slug. Every returned item gets `retrievedAt: new Date().toISOString()` and `valueState` (`quote` for tickets and stays, `estimate` for local transport).

`src/providers/registry.ts` exports a capability record for the mock provider: `{ id: 'mock', modes: ['train','flight','bus','cab','auto','metro','walk'], capabilities: ['search','quote'], freshnessSec: 300 }`. Feature 2 will add `reserve` and `ticket`.

`src/providers/tools.ts` exports `toolHandlers: ToolHandlers` (the type from `contracts/tools.ts`):

| Tool | Implementation |
| --- | --- |
| `search_transport` | `findTrip` → `fixture.pickers[mode]` with `retrievedAt`. If `travelClass` is given and is one of `filters`, move it to the front of `filters`. |
| `get_route` | `fixture.routes[`${from}→${to}`]`. If missing, throw `PROVIDER_UNAVAILABLE`. Never invent a route. |
| `search_stays` | Stays whose `near` matches, case-insensitive substring. |
| `search_places` | Places whose `near` matches, optionally filtered by `kind`. |
| `get_weather` | Return `{ place, date, summary: 'No live weather in demo mode', source: 'mock' }`. Don't fabricate a forecast. |
| `rank_plans` | `buildPlans(input.tripId)` |
| `save_plan_draft` | `savePlanVersion(input.tripId, input.plans, ctx.userId)` |

**Ship a thin version by Sync A:** `buildPlans` may first just return the first three candidates mapped to plans, so Sanjeev's pipeline can run. Replace it with the real engine in step 6.

## Step 6 · Ranking engine (the core of your half)

Put pure functions with no I/O in `src/modules/ranking/ranking.engine.ts`. `ranking.service.ts` loads the trip and fixture and calls the engine.

```ts
export function totalOf(c: Candidate): number
export function isFeasible(c: Candidate, ctx: RankContext): { ok: true } | { ok: false; reason: string }
export function score(c: Candidate, pool: Candidate[], weights: Weights): number
export function assignTabs(feasible: Candidate[]): { recommended: Candidate; budget: Candidate; comfort: Candidate }
export function toPlan(c: Candidate, tab: Tab, ctx: RankContext, others: { recommended: Candidate; comfort: Candidate }): Plan
export function rank(fixture: TripFixture, travellers: number): TripPlans
```

**1. Total.** The sum of non-null `costs[].amount`. It must equal the sum of leg amounts, with each leg's `options[0]` as its amount. Fixture data that breaks this is a bug, so throw.

**2. Feasibility.** A candidate is dropped if any of these hold:
- `bookable === false` → reason `"not bookable yet"`
- `confirmationChance < 0.5` → `"low confirmation chance"`
- there is a deadline and `arrivesAt > deadline − minBufferMin` → `"arrives too close to the deadline"`
- there is a budget and `total > 2 × budgetPerPerson` → `"far over budget"`

**3. Normalise across the feasible pool** with min–max into the 0–1 range: `cost` (total) and `lost` (`daytimeLostMin`). If max equals min, use 0. `discomfort = 1 − comfort`. `risk` stays as is.

**4. Weights** (lower score wins):

| Tab | cost | lost | discomfort | risk |
| --- | --- | --- | --- | --- |
| recommended | 0.35 | 0.25 | 0.20 | 0.20 |
| budget | 0.70 | 0.10 | 0.10 | 0.10 |
| comfort | 0.10 | 0.25 | 0.50 | 0.15 |

**5. Assign tabs**, so the three are always distinct:
- `recommended` is the lowest recommended score of all.
- `budget` is the lowest budget score among the rest.
- `comfort` is the lowest comfort score among the rest.
- Fewer than 3 feasible → `AppError('NOT_ENOUGH_FEASIBLE_PLANS', …, { dropped })`.
- Ties break by lower total, then by `id`.

**6. Build each `Plan`:**
- `id`: `${slug}-${tab}-${candidate.id}`
- `tabLabel`: Recommended, Budget or Comfort.
- `badge`: recommended → `Best fit` (`ink`). Budget → `Cheapest` (`green`) if it is the cheapest feasible candidate, otherwise `Budget pick`. Comfort → `fixture.comfortBadge` (`coral`).
- `title`, `subtitle`, `stats`, `costs`, `legs` come from the candidate.
- `total` = `totalOf(c)`.
- `why` templates. Use the `formatINR` from the app's `theme.ts`: Indian grouping, no decimals.
  - recommended: `` `About ${formatINR(comfort.total − rec.total)} cheaper than ${comfort.shortName} once every transfer and stay is counted. ${rec.highlight}` ``. If comfort is not more expensive, use `` `${rec.highlight}` `` alone.
  - budget: `` `The cheapest plan that passes every check. ${budget.tradeoff}` ``
  - comfort: `` `${comfort.highlight} It costs about ${formatINR(comfort.total − rec.total)} more than ${rec.shortName}.` ``

**7. Assemble `TripPlans`:** `{ tripId: slug, ...fixture.header, travellers, plans: [recommended, budget, comfort] }`, then `TripPlans.parse` it before returning.

`ranking.service.ts`:

```ts
export async function buildPlans(idOrSlug: string): Promise<TripPlans>
```

It finds the trip and its fixture by slug (no slug → `PLANS_NOT_READY`, because live AI is needed for non-demo trips). `travellers = 1 + participants.length`.

### Tests (`ranking.test.ts`, pure, no database)

- **The Tatkal-vs-flight case.** A 1AC train and a flight with the **same ticket price** (`460000`). The train has local cabs `45000`. The flight has airport cabs `135000` and a hotel night `150000`. The train must be `recommended`, and the flight must not be `budget`.
- A candidate arriving 30 min before the deadline with a 60 min buffer is dropped with the right reason.
- `confirmationChance` 0.3 is dropped.
- Only 2 feasible → `NOT_ENOUGH_FEASIBLE_PLANS`.
- The three tabs are always different candidates.
- Every plan's `total` equals the sum of its costs, and the output passes `TripPlans.parse`.
- Running `rank` twice gives deep-equal output (deterministic).
- Chennai fixture: recommended is `train-1ac`, and `train-late` is never chosen. Araku fixture: recommended is `train-vistadome`, and `late-mail` is never chosen.

## Step 7 · Trips routes

`src/modules/trips/trips.schemas.ts` holds zod schemas for the params and the select body: `{ selections: z.record(z.string(), z.number().int().min(0)) }`.

`src/modules/trips/trips.routes.ts` exports `tripsRoutes`. Sanjeev mounts it under the authenticated `/v1` scope. Every route except the list calls `findTrip` and then `assertTripMember`.

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/trips` | `listTripsForUser(req.user!.id)` |
| GET | `/trips/:id` | `{ id, slug, title, kind, origin, destinations, startDate, endDate, criticalEvents, travellers, currentVersion, status }` |
| GET | `/trips/:id/plans` | `getLatestPlans(id).plans`. **This is exactly the `TripPlans` the app renders.** |
| GET | `/trips/:id/options/:mode` | `toolHandlers.search_transport({ tripId: id, mode }, ctx)`. `mode` is `train`, `flight` or `bus` (else 400). This feeds the app's picker screens. |
| POST | `/trips/:id/plans/:planId/select` | `selectPlan(...)` |

### Tests (`trips.test.ts`)

Use `mongodb-memory-server`, seed one fixture trip and build a tiny Fastify app that sets `req.user` in a hook (don't depend on Sanjeev's auth).

- A member gets the plans. A non-member → 403 `NOT_TRIP_MEMBER`. Unknown slug → 404 `TRIP_NOT_FOUND`.
- `select` with a valid swap returns the recalculated total. Chennai recommended, first road leg swapped to Auto (`18000` vs `25000`) → total drops by `7000`.
- `select` with an out-of-range index or a leg without options → 400 `INVALID_SELECTION`.
- `options/train` returns cards with `retrievedAt`. `options/boat` → 400.
- `savePlanVersion` twice → versions 1 and 2, and `getLatestPlans` returns 2.

## Done means

- [ ] `npm run typecheck` and `npm test` pass.
- [ ] `npm run seed` loads both trips with three plans each, every run.
- [ ] `GET /v1/trips/chennai/plans` (with Aarav's token from Sanjeev's demo login) returns three plans the app renders without changes. Recommended is the 1AC train.
- [ ] The ranking engine drops infeasible candidates and passes the Tatkal-vs-flight test.
- [ ] Selections recalculate the total, and bad selections are rejected.

## Order and sync points with Sanjeev

| When | You | Sanjeev |
| --- | --- | --- |
| First 30 min | Step 0, then step 1 | Pushes the shared contracts |
| Morning | Steps 2–4, plus the thin step 5 | Config, app builder, auth, queue |
| **Sync A** | Push models, fixtures, seed, thin `buildPlans` and `toolHandlers` | Pulls them |
| Afternoon | Step 6 (real engine), step 7 | Sockets, AI integration, planning endpoints |
| **Sync B** | Run the mock-mode end-to-end check together (see his step 8) | Same |
| Next | Ranking tests, picker endpoint polish | Tests, live mode with the AI engineer |

Out of scope for this sprint: approvals, booking, tracking and community. Those are Feature 2 and 3.

---

# Part 2 · Live-demo hardening

Start after Sync B. Pull `src/shared/contracts/trip.ts` from `main` (Sanjeev pushes it), and read "Part 2" in `BUILD-SHARED-CONTRACTS.md`.

**Goal:** `buildPlans` returns three honest plans for **any** trip between known Indian cities, offline, in under a second. Chennai and Araku keep their hand-made fixtures.

New files you own:

```
src/providers/geo/cities.ts
src/providers/geo/distance.ts
src/providers/estimate.config.ts
src/providers/estimate.ts
src/providers/estimate.test.ts
src/providers/chain.ts
src/providers/cache.model.ts
src/modules/ranking/candidates.ts
src/modules/ranking/candidates.test.ts
```

## Step 8 · City data

`cities.ts` exports `cities: City[]` (the `City` type comes from `contracts/trip.ts`) and `findCity(text)`.

- Cover at least **120 cities**: every state capital, every city with a commercial airport, and the main tourist towns (Araku, Goa/Panaji, Ooty, Munnar, Manali, Shimla, Darjeeling, Rishikesh, Pondicherry, Hampi, Coorg/Madikeri, Tirupati, Varanasi, Udaipur, Leh and so on).
- Each city needs `lat`/`lng`, its main railway station code (or `null`), the nearest commercial airport with its IATA code and distance from the city in km (or `null`), and whether it has a metro.
- Add common aliases: Bangalore/Bengaluru, Vizag/Visakhapatnam, Bombay/Mumbai, Madras/Chennai, Pondy/Puducherry, Gurgaon/Gurugram, Calcutta/Kolkata, Trivandrum/Thiruvananthapuram, Hyd.
- `findCity` does a case-insensitive exact match on name or alias, then a match ignoring spaces and dots. **No fuzzy guessing beyond that**; returning `null` is better than the wrong city.

`distance.ts` exports `haversineKm(a, b)`. It also exports `roadKm = haversine × 1.25` and `railKm = haversine × 1.2`.

**Check:** a test confirms that `findCity('bangalore')`, `findCity('Vizag')` and `findCity('hyd')` resolve, and `findCity('Atlantis')` is `null`.

## Step 9 · Estimator

`estimate.config.ts` holds every rate as one exported object, in rupees and minutes. Per-km rates can be fractional; every amount the functions return is rounded to a whole rupee. These are starting values; check 5 real routes against current fares before the demo and tune them.

| Item | Starting value |
| --- | --- |
| Train fare per rail-km | SL 0.70, 3A 1.80, 2A 2.60, 1A 6.50 (₹). Minimum fares: SL 150, 3A 500, 2A 800, 1A 1500 |
| Train speed | 55 km/h, plus 20 min |
| Bus fare per road-km | 1.50 (sleeper), minimum 300 |
| Bus speed | 50 km/h |
| Flight fare | 2500 + 4 × haversine km, ×1.4 within 3 days of travel, ×0.85 more than 21 days out |
| Flight time | 45 min + haversine km ÷ 12 per min, plus 120 min airport overhead |
| Cab | 100 + 18 per road-km, 28 km/h in the city, 55 km/h intercity |
| Auto | 30 + 15 per km, cities only, up to 15 km |
| Metro | 40 flat, only where `metro: true` |
| Stay per night | budget 1500, mid 3500, comfort 7000 (per room, 2 people per room) |

`estimate.ts` exports pure functions that return the **contract shapes**:

```ts
estimateTrains(from: City, to: City, date: string): TransportOption[]
estimateFlights(from: City, to: City, date: string, today: string): TransportOption[]
estimateBuses(from: City, to: City, date: string): TransportOption[]
estimateLocal(city: City, km: number): { mode; label; durationMin; amount }[]
estimateStays(city: City, nights: number): { id; name; subtitle; amount; valueState }[]
```

Rules:
- `valueState: 'estimate'`, `tag: 'Estimated fare'`, `tone: 'wait'`.
- Names are **generic**: "Overnight express", "Morning flight", "AC sleeper bus". Never invent train numbers, flight numbers, airlines, operators or hotel names. Stays are "Budget stay near …", "Mid-range hotel near …", and so on.
- Departure times come from fixed templates. Trains: 18:30 and 21:15 when the trip is over 8 h, otherwise 06:00 and 14:00. Flights: 06:30, 13:00 and 19:30. Buses: 21:00.
- No trains when either city has no station. No flights when either has no airport or the distance is under 300 km. No buses over 1000 road-km.
- The same input always gives the same output.

`estimate.test.ts`:
- Hyderabad → Chennai 1A lands within ±30% of the fixture's ₹4,600.
- Every output passes its zod schema.
- Determinism.
- The station, airport and distance rules above.

## Step 10 · Provider chain and cache

`cache.model.ts` defines `ProviderCache { key (unique), tool, value: Mixed, createdAt }` with a 6 h TTL index on `createdAt`.

`chain.ts`:

```ts
export async function resolveTransport(trip: ITrip, mode: 'train' | 'flight' | 'bus'): Promise<TransportSearchResult>
export async function resolveLocal(city: City, km: number): Promise<…>
export async function resolveStays(city: City, nights: number): Promise<…>
```

Each tries, in order:
1. The fixture if the trip slug is a demo slug.
2. Live adapters from the registry, skipped when `config.DEMO_SAFE` is true, with a 3 s timeout each. Write a success to the cache.
3. The cache, keyed by a hash of tool and input.
4. The estimator.

Log which source answered. Throw `PROVIDER_UNAVAILABLE` only when a city is unknown.

Switch `toolHandlers` (`search_transport`, `get_route`, `search_stays`) to use the chain, so the AI gets estimates for non-demo trips too. `get_weather` stays honest: "No live weather" unless a live adapter exists.

Expose `providerStatus()` from `registry.ts` for Sanjeev's `/health/deep`: `{ fixtures: 'ok', estimator: 'ok', live: string[] }`.

No live adapters are required in this sprint. The registry just has to accept them later.

## Step 11 · Candidate generator

`candidates.ts` exports `generateCandidates(trip: ITrip): Promise<{ candidates: Candidate[]; header: …; deadline; minBufferMin; budgetPerPerson }>`. It produces the same `Candidate` shape as the fixtures, so the ranking engine doesn't change.

For each transport option from the chain, build one candidate:
- **First mile:** a road leg from the origin to the station, airport or bus stand. Its `options` come from `resolveLocal`, as `[Cab, Auto, Metro]` where available, and the first one is the default.
- **Main leg:** `change: { label: 'Change', picker: mode }`.
- **Last mile:** the same as the first mile, at the destination.
- **Stay leg:**
  - Leisure trips: `nights = endDate − startDate`, at least 1, with the tier matched to the candidate (budget for SL or bus, comfort for 1A or flight, mid otherwise).
  - Deadline trips: a stay only if the candidate arrives the evening before.
- **`costs`:** one line per leg, per person. Stays are split per room.
- **`facts`:**
  - `doorToDoorMin`, and `arrivesAt` as an ISO string.
  - `daytimeLostMin`: the minutes of 08:00–22:00 spent travelling.
  - `comfort`: 1A .85, flight .8, 2A .75, 3A .6, cab .55, bus .4, SL .35.
  - `risk`: train .3, flight .15, bus .2, and +.2 for trains departing within 48 h (Tatkal).
  - `bookable`: true.
  - `confirmationChance`: .75, or .45 for SL and 3A within 48 h.
- **`highlight` and `tradeoff`:** short template sentences from these facts, for example "Sleep on the train and arrive by 06:40" or "Cheapest, but a long sleeper ride".
- **`header`:** the title is `${origin} → ${destination}`, and the subtitle is the date and traveller count. `perLabel` is 'per person'. `backup` is the best feasible candidate that wasn't picked. `ctaNote` is 'Prices are estimates until you book'.

Deadline trips choose departure times so that arrival is before `deadline − minBufferMin`. Use `minBufferMin = 90` for generated trips.

**Fewer than 3 feasible after the filter:** relax the rules in this order, adding a warning each time. First drop the budget rule, then shrink the buffer to 30 min. Only then throw `NOT_ENOUGH_FEASIBLE_PLANS`.

## Step 12 · `createTrip` and generic `buildPlans`

In `trips.service.ts`:
- `createTrip(draft, ownerId)`:
  - Resolve both cities with `findCity`. Unknown → `VALIDATION_FAILED` with `{ field: 'origin' | 'destination', value }`.
  - Create the `Trip` with `kind: 'time_critical'` when there's a deadline, a `criticalEvents` entry from `deadline` and `deadlineLabel`, `currency: 'INR'`, `budgetPerPerson`, and `participants` as `travellers − 1` placeholder entries.
  - Return `{ id, tripId: id }`.
- `travellers` everywhere becomes `1 + participants.length`.

In `ranking.service.ts`, `buildPlans`:
- A demo slug uses the fixture path, unchanged.
- Anything else: `generateCandidates(trip)` → `rank(...)`. Refactor `rank` to take `{ candidates, header, deadline, minBufferMin, budgetPerPerson, slugOrId, comfortBadge }` instead of a fixture.

`candidates.test.ts`, using an in-memory Mongo:
- For 15 city pairs (short, medium and long; with and without airports; leisure and deadline), `buildPlans` returns a valid `TripPlans` in under 1 s with three distinct tabs.
- Hyderabad → Chennai with a 10 AM deadline: recommended is an overnight train or a night-before flight, never an arrival after 08:30.
- Chennai → Pondicherry (about 150 km): no flights.
- Running it twice gives identical output.

## Done means (Part 2)

- [ ] Any pair of known cities gives three plans offline, with every number labelled `estimate`.
- [ ] Chennai and Araku still come back exactly as before from their fixtures.
- [ ] Nothing contains a made-up train number, flight number, airline or hotel name.
- [ ] The rates are in one config file, checked against 5 real routes before the demo.
