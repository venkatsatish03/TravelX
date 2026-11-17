# Tavira backend · HTTP API

For the app team and the AI engineer. Every route the backend serves, grouped by feature. The route list comes from the registered Fastify routes and is checked by `src/apps/api-docs.test.ts`, so a route added without a row here fails the tests. Bodies and errors are taken from each route's zod schema and service.

## Conventions

- **Envelope.** Success: `{ requestId, status: 'success', data, warnings: [], createdAt, schemaVersion: '1.0' }`. Failure: `{ requestId, status: 'failed', code, message, details }`. The **Response** column below describes `data`.
- **Correlation id.** Send `x-correlation-id` (`[A-Za-z0-9._-]{1,128}`) or one is generated. It is echoed in the header and as `requestId`. `POST /v1/agent/messages` and clone use it as the agent request id.
- **Auth.** `Authorization: Bearer <accessToken>` from signup or login (demo login in tests). Tokens last 7 days.
- **Money** is integer rupees. **Times** are UTC ISO strings. `tripId` in paths accepts the trip's id or slug.
- **Every `/v1` route except signup, login and demo login** can return `UNAUTHENTICATED` 401. Every route can return `VALIDATION_FAILED` 400 for a bad body, query or params (zod issues in `details`) and `INTERNAL` 500.
- **Every `/v1/trips/:id/...` route** can return `TRIP_NOT_FOUND` 404 and `NOT_TRIP_MEMBER` 403.
- **Deprecated routes** answer as before and add the headers `Deprecation: true` and `Link: <successor>; rel="successor-version"`. They are the approvals flow (`/v1/approvals…`, `POST /v1/bookings`, `POST /v1/bookings/:id/reference`) and `GET /v1/trips/:id/options/:mode`. The app uses the stage routes instead (see Bookings).
- **Approvals and bookings by id** (`/v1/approvals/:id…`, `POST /v1/bookings`, `/v1/bookings/:id…`) are visible only to the user who created them. Anyone else, circle members included, gets `NOT_FOUND` 404, not 403. Circle members read bookings through the reduced `GET /v1/trips/:id/bookings` view.
- **Phone input.** Wherever a phone is sent (signup, circle invite, demo login) it is normalised before it is saved or compared: spaces, dashes, brackets and dots are stripped; 10 digits starting 6–9 get `+91`; a leading `0` plus 10 digits becomes `+91`; `91` plus 10 digits gets `+`; anything else must already be E.164, else `VALIDATION_FAILED` on `phone`. Responses always carry the E.164 form.
- **Private profile fields.** Email, age and onboarding answers are returned only to the user themselves (`/v1/me…`) and to the agent. No circle, trip, community or socket payload carries them.
- **Phone numbers.** Travellers see every circle member's phone. Accepted circle members see the travellers' phones (`travellers`) and their own entry, but only `{ name, role }` for other circle members.

**Auth column:**

| Value | Meaning |
| --- | --- |
| public | No token |
| user | Any signed-in user |
| traveller | The trip's owner or a participant. Circle members get `NOT_TRIP_OWNER` 403 on trip routes, and `NOT_FOUND` 404 on approvals and bookings by id. |
| circle | A traveller, or an accepted circle member (read-only) |
| owner | The trip's owner only (`NOT_TRIP_OWNER` 403) |
| author | The community trip's author only (`NOT_TRIP_OWNER` 403) |
| tool | A tool token from the agent run (`Authorization: Bearer <toolToken>`), scoped to one trip |

## Health

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/` | public | none | `{ name, version, health }` | none |
| GET | `/health` | public | none | `{ status: 'ok' \| 'degraded', timestamp, database: { type, connected } }` | none |
| GET | `/health/deep` | public | none | `{ mongo: 'ok' \| 'down', redis: 'ok' \| 'off' \| 'down', ai: 'ok' \| 'off' \| 'down', demoSafe, providers: { live, demoSafe, railradarPlan, quota } }` | none |

## Auth

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/auth/signup` | public | `SignupBody { name (2–60), age (integer 13–100), email, phone, password (8–72, a letter and a digit) }` | 201 `AuthResponse { accessToken, user: { id, name, email, phone, age }, onboardingComplete: false }`. Email is trimmed and lower-cased; phone is normalised. | `EMAIL_TAKEN` 409, `PHONE_TAKEN` 409, `TOO_MANY_ATTEMPTS` 429 (20 signup and login requests per IP per minute) |
| POST | `/v1/auth/login` | public | `LoginBody { email, password }` | `AuthResponse` with the real `onboardingComplete` | `INVALID_CREDENTIALS` 401 for an unknown email, a wrong password or an account without a password (same body each time), `TOO_MANY_ATTEMPTS` 429 after 5 failed logins for the email in 15 minutes or 20 requests per IP per minute (`details.retryAfterSec`) |
| POST | `/v1/auth/demo-login` | public | `{ phone }` (normalised) | `{ accessToken, user: { id, name, phone } }`. Only when `DEMO_LOGIN` is on (tests, Postman). Existing users only: nobody is created. | `USER_NOT_FOUND` 404 for an unknown phone, `NOT_FOUND` 404 when `DEMO_LOGIN` is off |
| GET | `/v1/me` | user | none | `{ id, name, phone, locale, email, age, homeCity, onboardingComplete }`. `email` and `age` are null for old accounts; `homeCity` is `HomeCity` (see Onboarding preferences) or null. | `USER_NOT_FOUND` 404 |

## Onboarding preferences

The signed-in user's own answers only; there is no route to read another user's. Schemas are in `src/shared/contracts/preferences.ts`. `PreferencesView` is `{ preferences, onboardingComplete }`, where `preferences` holds only the answered fields.

**Home city.** The typed `homeCity` is resolved with the same place resolver as `search_transport`: a state or region goes to its travel hub (Delhi → New Delhi, Kerala → Kochi), and a district to its city (Bangalore or Bangalore Urban → Bengaluru, even when the geocoder answers with the district). It is stored and returned as `HomeCity { name, city, label, lat, lng, resolvedFrom? }`:
- `name` is what to show and where trips without an `origin` start from. It is the typed text, or the hub city when the text was swapped.
- `city` is the resolved town, and `label` is the text as typed (whitespace tidied).
- `resolvedFrom: { input, city, reason: 'region_hub' | 'city' | 'region_town' }` is present only when the text was swapped. Show it as "Delhi → New Delhi".

| Typed | `name` | `city` | `resolvedFrom` |
| --- | --- | --- | --- |
| `Delhi` | New Delhi | New Delhi | `{ input: 'Delhi', city: 'New Delhi', reason: 'region_hub' }` |
| `Bangalore` | Bengaluru | Bengaluru | `{ input: 'Bangalore', city: 'Bengaluru', reason: 'city' }` |
| `Goa` | Goa | Goa | none |
| `Nizampet, Hyderabad` | Nizampet, Hyderabad | Hyderabad | none |

Home cities saved before this change have only `{ name, lat, lng }`.

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/v1/me/preferences` | user | none | `PreferencesView` (`preferences: {}` before any answer) | `USER_NOT_FOUND` 404 |
| PATCH | `/v1/me/preferences` | user | Any subset of `{ interests, transport, trainClass, budgetStyle, pace, travelsWith, diet, stay, homeCity }`; `null` clears a field; `transport` is replaced as a whole | `PreferencesView` | `VALIDATION_FAILED` 400 for an unknown key or value, a mode both preferred and avoided (`path: ['transport', 'avoid']`), or a home city that can't be resolved (`details: { field: 'homeCity', value, suggestions }`: 0–3 hub or town names to offer, e.g. `Banglore` → `['Bengaluru']`; a region with no pickable town also has `reason: 'region'`) |
| PUT | `/v1/me/preferences` | user | `PreferencesInput` (every field optional; missing fields are cleared) | `PreferencesView` | as PATCH |
| POST | `/v1/me/onboarding/complete` | user | none | `{ onboardingComplete: true, onboardingCompletedAt }`. Allowed with every question skipped; a repeat keeps the first time. | `USER_NOT_FOUND` 404 |

## Trips and the journey

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips` | user | `TripCreateBody { origin?, destination, startDate, endDate?, deadline?, deadlineLabel?, travellers, budgetPerPerson?, purpose, title?, events?: [{ label, at, placeText }] }` (up to 10 events, `at` with `+05:30`) | 201 `{ id, tripId }` (`tripId` = slug or id). Without `origin` the trip starts from the owner's `homeCity`. Each event's `placeText` is geocoded into `place`; without `events`, a `deadline` becomes one event at the destination. | `VALIDATION_FAILED` with `details.field: 'origin'` when there is no origin and no home city; `details.field` (`origin`, `destination`, `events.N.placeText`) for an unknown place, or `details.reason: 'region', suggestions` when a region has no town to pick. States and regions otherwise resolve to their travel hub (see *Place names in tools*) |
| GET | `/v1/trips` | user | none | `[{ id, slug, title, startDate, status, role: 'traveller' \| 'circle', isOwner, hasJourney, destination, completedAt }]`. `destination` is the first destination's city or null; `hasJourney` is false for a draft that never got a journey; `completedAt` is set for finished trips (`status: 'completed'`). Deleted trips are never listed. | none |
| GET | `/v1/trips/:id` | circle | none | `{ id, slug, title, kind, purpose, origin, destinations, originPoint?, destinationPoint?, startDate, endDate, events, criticalEvents, travellers, budgetPerPerson, currentVersion, currentJourneyVersion, status, ownerId, isOwner, completedAt, completedDestinations, clonedFrom, deletion? }`. `completedAt` and `completedDestinations` (`[{ name, lat, lng }]`) are set only when `status` is `completed`. `deletion` is sent to the owner only: `{ bookingsWithPnr, communityPublished }`, for the delete confirmation. `events` is `TripEvent[]` (`{ id, label, at, place, placeText }`) in time order; `criticalEvents` is deprecated and kept in step. Points are `{ name, lat, lng }`, left out if unknown. `clonedFrom` is `{ communityTripId, version, authorId }` or null. | common |
| GET | `/v1/trips/:id/journey` | circle | none | `Journey` (the trip's current version; see BUILD-SHARED-CONTRACTS §8 and *Journey fields for the app* below), with `status` on every stage: `planned` (the default), `on_board`, `done` or `took_other`. Every event stage has `event.kind`: `fixed` (a trip event or an "Arrive at" anchor, always `locked: true`) or `sightseeing` (a stop the planner added, always `locked: false`). A stage with a confirmed booking is shown with `locked: true`. Circle members get it without any `handoffUrl`. `warnings` can include auto-heal notes added to the current version. | `JOURNEY_NOT_READY` 409 |
| GET | `/v1/trips/:id/journey/versions` | circle | none | `[{ version, reason, changedFromStageId, healSummary, createdAt }]`, newest first. `reason` is `plan`, `alternative`, `remove`, `undo` or `auto_heal`; `changedFromStageId` is null for `plan` and `undo`. `healSummary` is set for `auto_heal` (e.g. "Train 12760 is 90 min late. Moved you to IndiGo 6E 6112 to reach your 10:00 interview"), else null. `[]` before the first journey. | common |
| POST | `/v1/trips/:id/journey/stages/:stageId/status` | traveller | `{ status: 'on_board' \| 'done' \| 'took_other' }` | `{ tripId, stageId, status, version, updatedAt }`. Stored on the current version (no new version); every change is kept in the version's status history, and statuses carry to later versions for stages that keep their id. `on_board` and `done` stages are locked for replans, like events. Emits `stage.status.updated`. | `STAGE_NOT_FOUND` 404, `VALIDATION_FAILED` 400 (`planned` can't be set), `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| POST | `/v1/trips/:id/journey/simulate-disruption` | traveller | `{ stageId, kind: 'delay' \| 'cancel' \| 'running_late' \| 'weather', minutes? }` (0–1440). **Only with `DEMO_TOOLS=1`.** | `{ duplicate, waiting?, signal }`. Records a `simulated` signal and runs the same impact check and heal as a real one (see Auto-heal). `signal` is `SignalView { id, tripId, stageId, kind, minutes, source, detectedAt, handledAt, outcome, message, executionId }`; `outcome` is `minor`, `healing` (with `executionId` of the heal run), `ignored`, or null with `waiting: true` while another run holds the journey. A repeat of the same stage and kind within 30 minutes gives `{ duplicate: true, signal: null }`. | `NOT_FOUND` 404 when `DEMO_TOOLS` is off, `STAGE_NOT_FOUND` 404, `VALIDATION_FAILED` 400, `NOT_TRIP_OWNER` 403 |
| POST | `/v1/trips/:id/journey/stages/:stageId/alternative` | traveller | `{ hint? }` (up to 200 chars, e.g. "cheaper", "faster"; blank means none) | 202 `{ executionId }`. Queues an agent run in `mode: 'replan'` with `{ stageId, action: 'alternative', hint? }`. On success the next version is saved with `reason: 'alternative'` and `changedFromStageId`, and `journey.updated` is sent. A repeat with the same `x-correlation-id` returns the same execution. Sightseeing stops can be replaced. | `NO_ALTERNATIVE` 409 (`details: { stageId, reason: 'none_available' }`) at once, with no run, for a stage with `alternativesAvailable: false`; `STAGE_NOT_FOUND` 404, `STAGE_LOCKED` 409 (`details.reason`: `event` for fixed events and "Arrive at" anchors, `locked`, `booked` for a confirmed booking on the stage, or `on_board` / `done` for a stage with that status), `JOURNEY_BUSY` 409, `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| DELETE | `/v1/trips/:id/journey/stages/:stageId` | traveller | none | 202 `{ executionId }`. Transport, commute and stay stages and sightseeing stops: queues a replan with `action: 'remove'`; the agent fills the gap or drops the stage. A removed commute comes back as the same leg with `ownWay: true` and `amount: 0` (new id `<id>-own`, title "Your own way to …"); it is never put back as a cab. A gap would need a road leg over 300 km fails the run. Saved with `reason: 'remove'`. | as alternative; fixed events and anchors are `STAGE_LOCKED` |
| DELETE | `/v1/trips/:id/journey/stages/:stageId/extras/:extraId` | traveller | none | The new `Journey`. Removed directly (no agent run), totals recomputed, saved with `reason: 'remove'` and `changedFromStageId: stageId`; `journey.updated` is sent. | `STAGE_NOT_FOUND` 404 for an unknown stage or extra, `JOURNEY_BUSY` 409, `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| POST | `/v1/trips/:id/journey/undo` | traveller | none | The new `Journey`: the previous version's content saved as a new version with `reason: 'undo'`; `journey.updated` is sent. Undo after undo keeps stepping back (v3 → undo gives v4 = v2 → undo gives v5 = v1). | `NOTHING_TO_UNDO` 409 (nothing before it, or the earlier version no longer fits the trip's events), `JOURNEY_BUSY` 409, `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| GET | `/v1/trips/:id/journey/stages/:stageId/options` | traveller | none | The picker for one transport stage: `{ stageId, mode, date, title, subtitle, note?, filters, cards: TransportOption[] }`, from `search_transport` for the stage's own `from`, `to`, IST date and `mode` (`train`, `flight` or `bus`; buses have no live fares and come back with a `note` and no cards). Provider answers are cached and live calls are quota-guarded, so opening the picker again costs nothing. If the stage's stations can't be placed (no town found, or the geocoder is down) it is still 200, with `cards: []` and the reason in `note`. | `STAGE_NOT_FOUND` 404, `INVALID_SELECTION` 400 (not a train, flight or bus stage, or no `from` / `to`), `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| GET | `/v1/trips/:id/options/:mode` | traveller | `mode` is `train`, `flight` or `bus` | **Deprecated** (use the stage picker above). `{ title, subtitle, note?, filters, cards: TransportOption[], warnings }` for the trip's origin → first destination. Cards carry optional `fromPoint` and `toPoint`. | `NOT_TRIP_OWNER` 403 |

### Finishing and deleting a trip

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/complete` | traveller | none | `{ tripId, status: 'completed', completedAt, undoUntil, destinations: [{ name, lat, lng }] }`. Idempotent: a second call returns the first completion. `destinations` are the trip's main destination cities: where its fixed events and stays are, plus the town of a side trip (a sightseeing stop more than 30 km from every other destination), de-duplicated by city, named by the place resolver (`Goa`, `New Delhi`, `Bali`, `Nusa Penida`). Never the home city, and never an airport, station, cab stop or other transit-only stop. Turns live location sharing off, stops the auto-heal watcher for the trip and emits `trip.completed`. | `VALIDATION_FAILED` 400 (`details.reason: 'draft'`), `NOT_TRIP_OWNER` 403 for circle members |
| DELETE | `/v1/trips/:id/complete` | traveller | none | `{ tripId, status, completedAt: null, undoUntil: null, destinations: [] }` with the status the trip had before. Emits `trip.reopened`. | `NOTHING_TO_UNDO` 409 (`details.reason`: `not_completed`, or `undo_expired` after 24 h), `NOT_TRIP_OWNER` 403 |
| GET | `/v1/me/travel-map` | user | none | `[{ tripId, title, completedAt, destinations: [{ name, lat, lng }] }]`, finished trips the user travelled on (owner or participant), newest first. Profile stats: trips = the array's length, places = unique destination names. | none |
| DELETE | `/v1/trips/:id` | owner | `{ unpublish?: boolean }` (send `{}` for none) | `{ tripId, deletedAt, restoreUntil, unpublished }`. Soft delete: the trip is hidden from every route at once and purged with its journey, circle, locations, check-ins and messages after 30 days. Circle members lose access; live sharing and the heal watcher stop; `trip.deleted` is sent. A published community copy stays published unless `unpublish: true` (then it is `removed`). | `NOT_TRIP_OWNER` 403 (co-travellers and circle members), `TRIP_BUSY` 409 while a plan or replan is running (`details.executionId`) |
| POST | `/v1/trips/:id/restore` | owner | none | `{ tripId, restored }`. Within 30 days of the delete; circle members removed by the delete get their access back. `trip.restored` is sent. | `TRIP_NOT_FOUND` 404 (not the owner, purged, or older than 30 days) |
| POST | `/v1/trips/:id/leave` | circle / co-traveller | none | `{ tripId, left: true }`. A circle member's invite is removed; a co-traveller is taken off the trip. `circle.updated` is sent. | `VALIDATION_FAILED` 400 for the owner (`details.reason: 'owner'`; delete instead) |
| DELETE | `/v1/trips/drafts` | user | none | `{ deleted, tripIds, skipped }`. Deletes (softly, restorable) every draft of the user's that never got a journey; drafts with a running plan are in `skipped`. | none |

## Agent runs

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/agent/messages` | traveller (user, without `tripId`) | `{ tripId?, message }` (max 2000 chars) | 202 `{ executionId, tripId, status }`. The run is queued in `mode: 'plan'`; watch `agent.execution.updated` and `journey.updated`. Without `tripId` (voice to trip) a draft trip is created first: you are the owner, the origin is your `homeCity`, there is 1 traveller and no events, and the agent's answer fills in the events, title and travellers. A repeat with the same `x-correlation-id` returns the same execution (and the same draft trip). | `TRIP_NOT_FOUND` 404, `NOT_TRIP_MEMBER` / `NOT_TRIP_OWNER` 403, `VALIDATION_FAILED` if the correlation id belongs to another user, or with `details.field: 'origin'` when there is no `tripId` and no home city |
| GET | `/v1/agent/executions/:id` | user (the run's user) | none | `{ executionId, tripId, status, mode, question, steps, errorMessage, warnings, startedAt, finishedAt }`. `status` can be `awaiting_input`, with the agent's `question`; answer with a new message on the same `tripId`. | `NOT_FOUND` 404 |

A run that fails sets `status: 'failed'` and `errorMessage` to `AI_SERVICE_FAILED: …` or `AI_OUTPUT_INVALID: …`. It does not fail the HTTP call.

### Changing the journey

- **One change at a time.** While a plan, replan or heal run for the trip is `queued` or `running`, alternative, remove, extras removal and undo are `JOURNEY_BUSY` 409 (`details: { executionId, mode }`). A run that has not moved for 15 minutes no longer blocks. Wait for `agent.execution.updated` to reach `completed` or `failed`.
- **What a replan may change.** Stages between the previous fixed event (or the trip start) and the changed stage may change, so an alternative for a train can be a flight with a new cab to the airport. The backend rejects the agent's answer (`AI_OUTPUT_INVALID`, nothing saved) if any stage up to and including the last fixed event or anchor before the changed stage differs from the current version (id, kind, times, amount, from/to), if a booked stage or an `on_board` / `done` stage anywhere in the journey changes, if a fixed event or anchor moves in time or place, if the changed stage comes back unchanged, or if it fails the plan checks. An alternative that is the current train or flight under a new id (same mode, same train or flight number, or operator, and the same departure time) fails the run with `NO_ALTERNATIVE` (nothing saved): there is no other option (shape, locked events, the timeline, and every new train, flight and hotel tracing to a tool result from this run). Stages carried over unchanged from the current version are not traced again.
- **Hints are honest.** With `hint: "cheaper"` the agent only offers an option whose stage costs less than the current one; with `"faster"`, only one that arrives earlier or takes less door-to-door time. If there is none, the run fails with the reason `No cheaper option found` or `No faster option found`, and the current version stays. With no hint, an alternative is the best different option at any price.
- **A failed replan** leaves the current version as it was. The run ends `failed`, and `agent.execution.updated` carries the reason in `message` (`AI_OUTPUT_INVALID: …`, or `AI_SERVICE_FAILED: AI service reported the run as failed: <the agent's reason>`).
- **Sightseeing stops** (`event.kind: 'sightseeing'`) are not locked. They can be removed or replaced, a replan may move or drop them, and freezing never stops at one: it stops at the last fixed event. The agent's older events labelled `Sightseeing: …` with no `kind` are read as sightseeing stops.
- **Booked stages.** A stage with a confirmed booking (a reference added on `POST …/booking/reference`) is locked like an `on_board` stage: alternative and remove are `STAGE_LOCKED` (`booked`), and every replan and heal must bring it back unchanged.
- **The replan's base.** The agent is sent the version that is current when the run starts. If a newer version is saved before the answer comes back, the answer is dropped with `JOURNEY_BUSY`.

### Journey fields for the app

- **`warnings`** are for the traveller only: visa checks, "You'll be about 13 min late…", ₹ estimate notes abroad, "Nothing left today, so I planned it for tomorrow", heal notes. The planner's diagnostics ("No sightseeing stop near <hotel> fits into <date>", a place it could not find) and the timeline check's notes that name stage ids ("Stage 'e1-to-venue' ends 15 min before…") are logged by the agents service and never stored in `warnings`.
- **`freeDays`** (optional): `[{ date: 'YYYY-MM-DD', place, note: 'Free day — explore on your own' }]`, in date order: full days in one place with no sightseeing planned (none found, or none fits). Show `note` on that day. Missing on journeys saved before this field, and when there are none.
- **`stages[].alternativesAvailable`** (optional, commute stages): `false` means there is no other way for that ride (no auto for it, no metro between its ends, e.g. a 60 km cab from a station to a hill town, or an airport transfer the metro does not reach). Hide "Find alternative" on it; the route answers `NO_ALTERNATIVE` 409. `true` (or missing): show it. Alternatives for a commute are an auto (rides up to about 15 km), the metro (both ends in a metro city; airports only in Delhi and Chennai) or a cab; the new stage arrives when the old one did (leaving earlier if slower), and "cheaper" / "faster" only offer a lower known fare or a shorter ride.
- **`stages[].ownWay`** (optional, commute stages): `true` on a commute the traveller removed: they make their own way. Always `amount: 0`; `mode` stays the leg's mode (there is no `'own'` mode). It can be changed back with "Find alternative" (a cab).
- **Road legs are at most 300 km and 6 h.** A plan, replan or heal answer with a commute stage longer than that (over 300 km in a straight line, or `durationMin` over 360) is `AI_OUTPUT_INVALID`; the planner uses a train or flight instead, or fails with the reason.
- **Labels.** A plain destination's goal is "Arrive in <town>" (the town it resolved to, never a country); stages use real place names ("Cab to Da Nang International Airport").

## Auto-heal

The backend watches active trips for disruptions and either adds a note or re-plans around them by itself.

**Signals.** A `TripSignal { tripId, stageId, kind, minutes?, source, detectedAt, handledAt?, outcome? }` is stored for each disruption. `kind` is `delay`, `cancel`, `running_late` or `weather`. Sources:

| `source` | Raised when |
| --- | --- |
| `checkin` | A `delayed` check-in: `running_late` with its `minutes` for the next stage that isn't `done` / `took_other` and hasn't ended. |
| `location` | The traveller's newest point (under 30 min old): the OSRM drive time to the next train, flight or bus stage's start, plus 15 min, ends after its departure. `running_late`, `minutes` = how late. Skipped while a stage is `on_board`. |
| `live_status` | `RAILRADAR_LIVE_STATUS=1` only (default off): RailRadar live running status for the on-board train and the next train, `GET /v1/trains/{number}/live?date=YYYY-MM-DD` ([docs](https://railradar.in/docs/live-train-status)). `data.delayMinutes` (else `currentLocation.delayMinutes`) above 0 → `delay`; an `exceptions[]` entry of type `CANCELLED` (also inside `MULTIPLE`) → `cancel`; `404 TRAIN_NOT_FOUND` and `422 TRAIN_NOT_RUNNING` → nothing. Cached 10 min and counted against the RailRadar monthly quota. **Untested live:** the adapter is built from the docs and tested on their example responses only, never against the real API. `date` is the boarding stage's IST date, which is wrong for a train that left its source the day before. Check both before turning it on. |
| `simulated` | `POST /v1/trips/:id/journey/simulate-disruption`, `DEMO_TOOLS=1` only. |

The same stage and kind within 30 minutes counts once, whatever the source.

**Watcher.** Every 2 minutes (`HEAL_WATCH_INTERVAL_SEC`, default 120; a BullMQ repeat job with `REDIS_URL`, else an in-process interval; `HEAL_WATCHER=false` turns it off) the backend checks every active trip (journey starts within 24 h, last event not passed) for location and live-status signals, then processes every unhandled signal. Check-in and simulated signals are processed at once. A signal waits while another run holds the journey (`JOURNEY_BUSY`), and is dropped (`expired`) after 2 h.

**Impact check** (deterministic, no AI). The delay is applied to the stage (on board: only its arrival moves) and pushed down the timeline: commutes and sightseeing stops move later, a stay checks in later, a train, flight or bus leaves on time. If nothing is missed and every following fixed event is still reached at least 30 min before it starts, it is **minor**: a note like "Train delayed 20 min: you'll still make your 10:00 interview" is added to the current version's `warnings` (no new version) and `journey.alert` (`delay_minor`) is sent. Otherwise (a cancellation, a missed train or flight, an event reached late) it **heals**. A stage that is `done` or `took_other`, or no longer in the journey, is `ignored`. A stage with a confirmed booking is locked: a delay on it heals like an on-board delay (the stage ends later and the heal starts from the next stage), and a cancellation of it, or running late for it, is **minor** with the note "<train> was cancelled. It's booked, so your plan keeps it: check with the operator", since a heal may not replace it.

**Heal.** An agent run in `mode: 'replan'` with `change.action: 'heal'` (see For the AI team). For an `on_board` (or booked) delayed stage the backend first moves that stage's `endAt` by the delay and the replan starts from the next stage. The answer is checked like any replan (frozen stages up to the previous event or anchor, `on_board` / `done` stages unchanged, events fixed, every new train, flight and hotel tracing to a tool result from the run). It is saved as version + 1 with `reason: 'auto_heal'`, `changedFromStageId` and a `healSummary`, and `journey.healed`, `journey.updated` and `journey.alert` (`healed`) are sent. Undo works as for any version. If the heal fails, the version stays, a warning is added and `journey.alert` (`heal_failed`) is sent with it: the agent's `data.alert` when it sent one (e.g. "Your cab to Koramangala Office is 30 min late. You'll be about 13 min late for your 10:30 client meeting: the earliest you can get there is 10:43. Let them know you're running late."), else "We couldn't find a way to make your 10:00 interview. Call the venue or change your plans". A heal run makes the journey busy like any other run.

### For the AI team

A heal is a normal replan request (`mode: 'replan'`, `context.currentJourney`, `context.change`). The shapes are `ReplanChange`, `HealSignal` and `Stage.status` in `src/shared/contracts/`:

```jsonc
"change": {
  "stageId": "e1-train",            // re-plan from here; for an on-board delay, the stage after the one the traveller is on
  "action": "heal",
  "signal": {                       // required for heal
    "kind": "delay",                // 'delay' | 'cancel' | 'running_late' | 'weather'
    "minutes": 90,                  // always sent for delay and running_late; optional for cancel and weather
    "source": "live_status",        // 'checkin' | 'location' | 'live_status' | 'simulated'
    "stageId": "e1-train",          // extra: the stage the disruption is on
    "detectedAt": "2026-11-14T08:02:00.000Z"
  },
  "reason": "Train 12760 is 90 min late, so you'd reach Interview 10 min after it starts (30 min needed)"   // required for heal
},
"stageStatus": { "e1-to-station": "done" }   // the same statuses as stages[].status; stages not listed are planned
```

- **Event kinds.** Send `event.kind` on every event stage: `'fixed'` for the trip's events and "Arrive at" anchors, `'sightseeing'` for stops you add. Sightseeing stops must be `locked: false`; fixed events are saved `locked: true` whatever you send. Without `kind`, an event labelled `Sightseeing: …` is read as a sightseeing stop and anything else as fixed, so the current label prefix keeps working until you send `kind`.
- **Booked stages** come in `currentJourney` with `locked: true`. Return them unchanged, as you do events.
- Every stage in `currentJourney` carries `status` (`planned`, `on_board`, `done` or `took_other`). Return unchanged stages as sent; the backend keeps statuses itself and ignores `status` on the stages you return.
- Re-plan from `change.stageId` so **every following event is still reached** with at least 30 min to spare. Prefer the cheapest option that does; don't offer the delayed or cancelled train or flight again.
- For an on-board delay, `currentJourney` already has the stage the traveller is on ending later. Keep it exactly as sent.
- Return every `on_board` and `done` stage, every locked (booked) stage, every stage up to and including the last fixed event before `change.stageId`, and every fixed event, unchanged. Sightseeing stops may move or go. `change.stageId` itself must change.
- Answer like a replan, with `data.journey`. Put the heal summary for the traveller in **`warnings[0]`** (one line, under 300 chars). Without it the backend writes one: "<cause>. Moved you to <new train or flight> to reach your <time> <event>".
- If nothing works, answer `status: 'failed'` with the reason in `warnings`. The backend keeps the current version and tells the traveller.

### For the app team

- **Stage status.** Send `POST /v1/trips/:id/journey/stages/:stageId/status` with `on_board` when the traveller boards, `done` when a stage is over, `took_other` when they went another way. Read `stages[].status` on `GET /v1/trips/:id/journey`. `on_board` and `done` stages can't be changed (alternative and remove give `STAGE_LOCKED` with `details.reason`).
- **Running late.** A `delayed` check-in can carry `minutes`.
- **Events.** `stage.status.updated` (trip room), `journey.healed` (trip room: show `healSummary` as a banner and offer undo), `journey.updated` with `reason: 'auto_heal'` (refetch), and `journey.alert` (each user's own room, so it arrives off the trip screen too: `kind` is `delay_minor`, `healed` or `heal_failed`; show `message`). See EVENTS.md.
- **Demo button.** With `DEMO_TOOLS=1`, `POST /v1/trips/:id/journey/simulate-disruption { stageId, kind, minutes }` raises a disruption now. Use `kind: 'delay'` with a big `minutes` on a train to show a heal; the response's `signal.executionId` is the heal run (watch `agent.execution.updated`).

## Bookings

Bookings are made on journey stages. There is no approvals step: the traveller taps **Book** on a train, flight or stay stage, the backend returns the provider's link, the traveller books there and comes back with the reference (PNR or booking id).

`BookingView { id, stageId, legId, journeyVersion, kind: 'train' | 'flight' | 'stay', title, provider, status: 'handoff' | 'confirmed' | 'failed' | 'cancelled', handoffUrl, reference, amount }`. `legId` equals `stageId` for stage bookings (it is the link replans and heals use to lock the stage). Bookings from the deprecated approvals flow have `stageId: null`, the plan leg in `legId`, and `journeyVersion: null`.

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/journey/stages/:stageId/booking` | traveller | Header `Idempotency-Key` (8–128 of `[A-Za-z0-9._:-]`), no body | 201 (200 on a repeat) `BookingView` with `status: 'handoff'`, the current `journeyVersion` and the stage `title`. `handoffUrl`: a train goes to the IRCTC search, a flight to a Google Flights search for the stage's from, to and IST date, a stay to the hotel's own web link from SerpApi (the stage's `handoffUrl`, `http(s)` only) or `null`. `amount` is the group amount: the fare × travellers, or a stay's room price × rooms (2 people per room). The same key gives the same booking. A stage that already has a `handoff` or `confirmed` booking for the same title returns that one (200), whoever's key. Emits `booking.updated`. | `IDEMPOTENCY_KEY_REQUIRED` 400, `IDEMPOTENCY_KEY_REUSED` 422 (the key was used for another stage or booking), `STAGE_NOT_FOUND` 404, `INVALID_SELECTION` 400 (`details: { stageId, kind, mode? }`: not a train, flight or stay stage, e.g. a commute, a bus or an event, or a stage with no price), `JOURNEY_NOT_READY` 409, `NOT_TRIP_OWNER` 403 |
| POST | `/v1/trips/:id/journey/stages/:stageId/booking/reference` | traveller | `{ reference }` (4–40 chars, letters, digits, space, `/`, `-`) | `BookingView` with `status: 'confirmed'` and the reference, for the stage's newest standing booking. Any traveller on the trip may add it; a repeat with the same reference changes nothing, a different one replaces it. The stage is then locked for replans and heals. Emits `booking.updated` (travellers get `reference`, circle members don't). | `NOT_FOUND` 404 (no booking started for the stage), `VALIDATION_FAILED` 400 (bad reference, or a failed or cancelled booking), `NOT_TRIP_OWNER` 403 |
| GET | `/v1/trips/:id/bookings` | circle | none | Every booking on the trip, oldest first; index them by `stageId`. Travellers: `BookingView[]`. Circle members: `[{ stageId, kind, title, status }]`, with no amounts, references or links. | common |

### Deprecated: approvals

These still work (with a `Deprecation` header) but the app no longer uses them.

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/approvals` | traveller | `{ tripId, planId, legIds? }`, optional `Idempotency-Key` header | **Deprecated.** 201 (200 on a repeat) `ApprovalView { id, tripId, planId, version, items: [{ legId, kind, title, amount, provider }], total, status, expiresAt, confirmedAt }` | `PLANS_NOT_READY` 409, `INVALID_SELECTION` 400 (unknown plan, unbookable legs; `details.problems`), `NOT_TRIP_OWNER` 403 |
| POST | `/v1/approvals/:id/confirm` | user (the approval's owner) | none | **Deprecated.** `ApprovalView` with `status: 'confirmed'`. Emits `approval.confirmed`. | `NOT_FOUND` 404, `APPROVAL_EXPIRED` 409 with `details.status` |
| GET | `/v1/approvals/:id` | user (the approval's owner) | none | **Deprecated.** `ApprovalView` | `NOT_FOUND` 404 |
| POST | `/v1/bookings` | traveller | Header `Idempotency-Key`, body `{ approvalId, legId }` | **Deprecated.** 201 (200 on a repeat) `BookingView` with `stageId: null` and `status: 'handoff'`. Emits `booking.updated`. | `IDEMPOTENCY_KEY_REQUIRED` 400, `IDEMPOTENCY_KEY_REUSED` 422, `NOT_FOUND` 404, `APPROVAL_NOT_CONFIRMED` 409, `INVALID_SELECTION` 400 (leg not in the approval) |
| POST | `/v1/bookings/:id/reference` | user (the booking's owner) | `{ reference }` | **Deprecated.** `BookingView` with `status: 'confirmed'`. Emits `booking.updated`. | `NOT_FOUND` 404, `VALIDATION_FAILED` 400 if the booking can't take a reference |

### For the app team

The flow on the journey screen:

1. **Book.** On a train, flight or stay stage, call `POST /v1/trips/:id/journey/stages/:stageId/booking` with a fresh `Idempotency-Key` per tap (a UUID). Keep the key and send it again on a retry or a timeout: you get the same booking (200), never a second one. Open `handoffUrl` in the browser. A `null` link (a hotel with no web link) means "book it yourself", so show the stage title and price. Don't show Book on commutes, buses, events or stages with `amount: null` (they are `INVALID_SELECTION`).
2. **Add the reference.** When the traveller is back, ask for the PNR or booking id and send `POST …/booking/reference { reference }`. The stage is then booked: `GET /journey` shows it `locked: true`, and Change and Remove give `STAGE_LOCKED` with `details.reason: 'booked'`, so hide them.
3. **Show booking state per stage.** `GET /v1/trips/:id/bookings` (or the offline bundle's `bookingsByStage`): a stage with a `handoff` booking shows "Waiting for your reference"; with `confirmed`, "Booked" and the reference (travellers only). Refetch on `booking.updated`, which carries `stageId`.
4. **Change a transport stage.** `GET /v1/trips/:id/journey/stages/:stageId/options` fills the picker with live options for that stage's route and date. To switch, send `POST …/alternative` with a `hint` naming the option (e.g. "the 06:00 Vande Bharat 20701"); the agent re-plans and the new version arrives as `journey.updated`.
5. **Sightseeing stops** (`stage.kind === 'event'` and `stage.event.kind === 'sightseeing'`) are not locked. Show Remove (and Change) on them, but never on fixed events (`event.kind === 'fixed'`, including "Arrive at" anchors).
6. **Offline.** The bundle has `journey` (stages with statuses, totals) and `bookingsByStage`, so the journey screen works offline. `readiness.missing` lists `booking_ref:<stageId>` for every train, flight and stay stage without a confirmed reference.
7. **Don't use** `/v1/approvals…`, `POST /v1/bookings`, `POST /v1/bookings/:id/reference` or `GET /v1/trips/:id/options/:mode`. They are deprecated.

## Consent and devices

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/v1/consents` | user | none | `ConsentView[] { purpose, granted, scope, grantedAt, revokedAt, policyVersion }`, one per purpose | none |
| PUT | `/v1/consents/:purpose` | user | `{ granted, scope? }`. `purpose` is one of `ai_planning`, `provider_data_sharing`, `location_tracking`, `marketing_comms`, `analytics`, `family_sharing`, `sms_alerts`, `publication`. `scope` is `full`, `read_only` or `anonymised`. | `ConsentView` | `VALIDATION_FAILED` 400 |
| POST | `/v1/devices` | user | `{ deviceId, publicKey (Ed25519, base64 raw or SPKI), platform: 'ios' \| 'android' \| 'web' }` | `{ deviceId, platform, publicKey, updatedAt }` (upsert) | `VALIDATION_FAILED` 400 for a bad key |

## Family circle

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/circle` | owner | `{ name, phone (normalised, see Conventions), role: 'traveller' \| 'family' \| 'friend', canSeeLocation? }` | 201 (200 if already invited) `{ id, tripId, userId, name, phone, role, canSeeLocation, inviteStatus, acceptedAt, inviteCode }` | `NOT_TRIP_OWNER` 403 |
| POST | `/v1/circle/join` | user | `{ inviteCode }` (8 chars) | `CircleMemberView` with `inviteStatus: 'accepted'`. The user's phone must match the invite's phone after normalisation. | `NOT_FOUND` 404 "This invite code is not valid" |
| GET | `/v1/trips/:id/circle` | circle | none | `{ members, travellers }`. `members` are the invited and accepted members: travellers get `CircleMemberView { id, tripId, userId, name, phone, role, canSeeLocation, inviteStatus, acceptedAt }` for each, plus `inviteCode` on members whose `inviteStatus` is `'invited'` (never on accepted members); a circle member gets their own `CircleMemberView` and `{ name, role }` for everyone else, and never an `inviteCode`. `travellers` is `[{ userId, name, phone, presence: { state, online, lastSeenAt } }]`, owner first, so the family view can show "Call Aarav" and "Online", "Away · last seen …" or "Offline · last seen …" (`state` is `online`, `away` or `offline`, `online` is `state === 'online'`, `lastSeenAt` ISO or `null`; see EVENTS.md *Presence*, live updates by `presence.updated`). | common |
| DELETE | `/v1/trips/:id/circle/:memberId` | owner, or the member themselves | none | `CircleMemberView` with `inviteStatus: 'removed'` | `NOT_FOUND` 404, `NOT_TRIP_OWNER` 403 |

## Locations

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/locations/batch` | traveller with `location_tracking` consent | `{ points: [{ clientPointId, lat, lng, accuracyM, speed?, heading?, battery?, capturedAt }] }` (1–500) | `{ accepted: string[], duplicates: string[], rejected: [{ id, index, reason: 'invalid' \| 'too_old' \| 'in_future' }] }`. Emits `location.updated` for the newest point. | `CONSENT_REQUIRED` 403, `NOT_TRIP_OWNER` 403 |
| GET | `/v1/trips/:id/locations/last` | circle | none | One entry per traveller. Visible: `{ userId, name, shared: true, point: { lat, lng, accuracyM, speed, heading, battery, capturedAt, receivedAt, via } \| null, ageSec, stale, presence }` (`stale` when older than 900 s). Hidden from a circle member: `{ userId, name, shared: false, reason: 'not_shared' \| 'not_allowed', presence }`. `presence` is `{ state, online, lastSeenAt }` as on the circle route. | common |
| GET | `/v1/trips/:id/locations/trail` | circle | Query `userId?` (default: the caller), `from?`, `to?` (default: the last 24 h) | `{ userId, from, to, total, points: PointView[] }`, oldest first, at most 2000 (thinned evenly) | `LOCATION_NOT_ALLOWED` 403 (`details.reason: 'not_allowed'`), `CONSENT_REQUIRED` 403 (`details.reason: 'not_shared'`), `NOT_FOUND` 404 (not a traveller), `VALIDATION_FAILED` 400 (`from` after `to`) |


## Live location sharing

A per-trip switch the trip owner turns on to show their live position to the trip's circle. It is separate from `/locations/batch` (which keeps a history for auto-heal and needs the `location_tracking` consent): sharing keeps **only the latest point**, never a history, and needs no consent beyond the switch. One document per trip (`locationShares`).

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/v1/trips/:id/location-sharing` | circle | none | `LocationSharingView`: `{ enabled: false }` when off (no point, nothing else), else `{ enabled: true, userId, point: { lat, lng, accuracyM, capturedAt } \| null, updatedAt \| null }` (`point` is null until the first point after turning it on; `updatedAt` is when the backend received it). Nothing else about the trip. | common (`NOT_TRIP_MEMBER` 403 for non-members) |
| PUT | `/v1/trips/:id/location-sharing` | owner | `{ enabled: boolean }` | `LocationSharingView`. Turning it off clears the stored point at once and emits `location.updated` `{ tripId, userId, source: 'sharing', enabled: false }` to the trip room. Turning it on starts with `point: null`. | `NOT_TRIP_OWNER` 403 |
| POST | `/v1/trips/:id/location-sharing/point` | owner | `SharedPointInput { lat, lng, accuracyM, capturedAt }` (`capturedAt` with offset, at most 5 min in the future) | `LocationSharingView` with the latest point. Replaces the stored point (an older `capturedAt` than the stored one is ignored) and emits `location.updated` `{ tripId, userId, source: 'sharing', enabled: true, lat, lng, accuracyM, capturedAt }` to the trip room. | `LOCATION_SHARING_OFF` 409 (sharing is off), `NOT_TRIP_OWNER` 403, `VALIDATION_FAILED` 400 |

Contracts: `src/shared/contracts/location-sharing.ts`.

### For the app team

1. **The switch is the trip's, on the server.** Read it with `GET …/location-sharing` and flip it with `PUT`; don't keep a local copy. Show the same switch on the Live tab and in Profile.
2. **While on**, send `POST …/location-sharing/point` every 1–2 minutes while the app is open (foreground only). A `LOCATION_SHARING_OFF` answer means it was turned off elsewhere: stop sending and show it off.
3. **Circle members** read `GET …/location-sharing` on focus and listen for `location.updated` with `source: 'sharing'` on the trip room: `enabled: false` means remove the marker at once.
4. The auto-heal points (`/locations/batch`) are separate. The app may feed both from one GPS watcher.

## Check-ins

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/checkins` | traveller | `{ clientId, kind: 'ok' \| 'delayed' \| 'need_help' \| 'sos', note?, minutes?, lat?, lng?, capturedAt, via? }`. `minutes` (0–1440) is how late, for `delayed`. | 201 (200 on a repeat) `CheckInView { id, tripId, userId, clientId, kind, note, lat, lng, hasLocation, capturedAt, receivedAt, via, seenBy }`. Emits `checkin.created`; `need_help` and `sos` queue SMS to the circle. `delayed` raises a `running_late` auto-heal signal for the next stage that isn't done (15 min if `minutes` is missing). | `IDEMPOTENCY_KEY_REUSED` 422, `VALIDATION_FAILED` 400 (`details.reason: 'too_old' \| 'in_future'`), `NOT_TRIP_OWNER` 403 |
| GET | `/v1/trips/:id/checkins` | circle | Query `limit?` (1–200, default 50) | `CheckInView[]`, newest first. `lat`/`lng` are null for travellers the viewer may not see. | common |
| POST | `/v1/trips/:id/checkins/:checkinId/seen` | circle | none | `CheckInView`. An accepted circle member is recorded once in `seenBy: [{ userId, name, seenAt }]` and `checkin.seen` is emitted. Travellers are not recorded. | `NOT_FOUND` 404 |

## Messages

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/messages/batch` | circle | `{ messages: [{ clientMessageId, body (≤2000), sentAt, expiresAt? }] }` (1–100) | `{ accepted, duplicates, rejected: [{ id, index, reason: 'invalid' \| 'in_future' \| 'expired' }] }`. Emits `message.created` per new message. | common |
| POST | `/v1/relay/messages` | user (the relayer) | `{ messages: [{ tripId, senderId, clientMessageId, body, sentAt, signature }] }` (1–100), signed by the sender's device key | Same ack. Rejection reasons: `invalid`, `trip_not_found`, `relayer_not_member`, `sender_not_member`, `no_device_key`, `bad_signature`, `in_future`. | none beyond the ack |
| GET | `/v1/trips/:id/messages` | circle | Query `after?` (cursor), `limit?` (1–200, default 100) | `{ messages: MessageView[] { id, tripId, senderId, clientMessageId, body, sentAt, receivedAt, via, relayedBy, expiresAt, cursor }, nextCursor }`, oldest first | `VALIDATION_FAILED` 400 (bad cursor) |

## Offline bundle

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/v1/trips/:id/offline-bundle` | circle | Optional `If-None-Match` | `{ version, trip, journey, selectedPlan, bookings, bookingsByStage, circle, travellers, checkIns, readiness: { hasPlan, hasBookingRefs, hasCircle, missing }, generatedAt }` with an `ETag` header; 304 with no body when it matches. `journey` is the current journey as on `GET /journey` (stages with `status`, booked stages `locked`, `totals`), or `null` before the first one. `bookings` is as on `GET /bookings`; `bookingsByStage` maps each `stageId` to its booking (the newest `handoff` or `confirmed` one). With a journey, `readiness.missing` has `booking_ref:<stageId>` for every train, flight and stay stage with a price and no confirmed reference (travellers only); without one, the selected plan's legs as before. `circle` entries are `{ id, name, phone, role, inviteStatus, canSeeLocation, userId }`, except that a circle member gets `{ name, role }` for other members. `travellers` is `[{ userId, name, phone }]`. Circle members get no handoff links or references: their `journey` has no `handoffUrl` and their bookings are `{ stageId, kind, title, status }`. | common |

## Community

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/trips/:id/publish-draft` | owner | none | `CommunityTripDetail` with `status: 'draft'`, built from the current journey and redacted. The itinerary is one leg per transport (`train`, `flight`, else `road`), commute (`road`) and stay stage, in order, with each stage's extras as `road` legs right after it (subtitle like "Break · 15 min"). Events are left out. Amounts are per person (a stay's room price shared by the people in it), and `costs.planned` is the journey's `totals.perPerson`. Redacted: the home area (names, and any point within 1 km of home), booking references, phone numbers, other travellers' and circle members' names, and the trip's event labels and venues (names, and any point within 1 km of a venue). A trip with no journey yet is drafted from its selected plan, as before. | `NOT_TRIP_OWNER` 403, `PLANS_NOT_READY` 409 (no journey and no plans), `INVALID_SELECTION` 400 (no journey and no selected plan), `VALIDATION_FAILED` 400 (no destination) |
| GET | `/v1/community/search` | user | Query `destination?`, `minDays?`, `maxDays?`, `maxBudget?` (per person), `transport?` (`road`, `train`, `flight`), `group?` (`solo`, `pair`, `family`, `group`), `style?`, `interest?`, `season?` (`winter`, `summer`, `monsoon`, `post_monsoon`), `experience?` (`travelled`, `planned`), `q?`, `cursor?`, `limit?` (1–50, default 20) | `{ results: CommunityTripSummary[], nextCursor }`. Published trips only, ordered by text score when `q` is given, else `publishedAt` desc then `followers`. | `VALIDATION_FAILED` 400 (bad cursor, `minDays` > `maxDays`) |
| GET | `/v1/community/:cid` | user | none | `CommunityTripDetail { …summary, accessibility, itinerary, tips, heldForReview? (author only) }`. Drafts and held trips are visible to the author only. | `NOT_FOUND` 404 |
| PATCH | `/v1/community/:cid` | author | `{ title?, tips?, interests?, accessibility?, visibility?: 'public' \| 'unlisted' }` | `CommunityTripDetail`. A content change to a published trip bumps `version`. | `NOT_FOUND` 404, `NOT_TRIP_OWNER` 403, `VALIDATION_FAILED` 400 (visibility on a draft), `COMMUNITY_TRIP_HELD` 409, `CONTENT_REJECTED` 422 (published trips) |
| POST | `/v1/community/:cid/publish` | author | `{ showAuthorName? }` (default true) | `CommunityTripDetail` with `status: 'published'`, `authorDisplay` ("Aarav S." or null) and `experience` (`travelled` or `planned`) | `NOT_FOUND` 404, `NOT_TRIP_OWNER` 403, `COMMUNITY_TRIP_HELD` 409, `CONTENT_REJECTED` 422 with `details.issues: [{ field, kind: 'phone' \| 'email' \| 'url' }]` |
| POST | `/v1/community/:cid/follow` | user | none | `{ following: true, followers }` (idempotent) | `NOT_FOUND` 404 |
| DELETE | `/v1/community/:cid/follow` | user | none | `{ following: false, followers }` (idempotent) | `NOT_FOUND` 404 |
| GET | `/v1/me/follows` | user | none | `[CommunityTripSummary & { followedAt }]`, newest first | none |
| POST | `/v1/community/:cid/clone` | user | Header `Idempotency-Key`, body `{ startDate, travellers, budgetPerPerson?, origin }` | 202 `{ tripId, executionId }`. A new trip owned by the caller with `clonedFrom`, planned through the same path as agent messages with `context.sourceItinerary`. | `IDEMPOTENCY_KEY_REQUIRED` 400, `IDEMPOTENCY_KEY_REUSED` 422, `NOT_FOUND` 404, `VALIDATION_FAILED` 400 (unknown origin) |
| POST | `/v1/community/:cid/report` | user (not the author) | `{ reason }` (3–500 chars) | `{ reported: true }`. One per user; three users hold the trip for review. | `NOT_FOUND` 404, `VALIDATION_FAILED` 400 (own trip) |

`CommunityTripSummary` is `{ id, version, status, title, origin, destination, durationDays, season, travelStyle, group, transportModes, interests, costs: { planned, actual, label }, experience, authorDisplay, publishedAt, followers, clones, isAuthor }`. The schemas are in `src/shared/contracts/community.ts`.

## Voice

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/v1/voice/transcribe` | user | `multipart/form-data` with one file in the field `audio` (≤ 10 MB). Types: `audio/m4a`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/x-aac`, `audio/wav`, `audio/x-wav`, `audio/mpeg`, `audio/ogg`, `audio/webm`, `audio/flac` (parameters such as `;codecs=opus` are allowed). | `{ text, language, durationMs, confidence }`. `text` is trimmed; `language`, `durationMs` and `confidence` are `null` when the agents don't report them. | `AUDIO_TOO_LARGE` 413, `INVALID_AUDIO` 400 (no `audio` file, an unsupported type, audio the agents can't read, or an empty transcript: message `Couldn't hear anything`), `TOO_MANY_ATTEMPTS` 429 (10 per user per minute, `details.retryAfterSec`), `AI_SERVICE_FAILED` 502 (agents down, or no answer within 20 s: `details.reason` `network` or `timeout`), `AI_OUTPUT_INVALID` 502 |

The file goes to the agents service's `POST {AI_SERVICE_URL}/voice/transcribe` unchanged: the same bytes, field name, filename and MIME type, with no conversion. The backend never stores or logs the audio or the transcript. Transcribing does not start a run; send the (possibly edited) text to `POST /v1/agent/messages`.

### For the app team

- **Upload.** expo-audio's default m4a works as is: `form.append('audio', { uri, name: 'voice.m4a', type: 'audio/m4a' })`. Don't set `Content-Type` yourself; let fetch add the boundary.
- **Show the text before sending.** Put `data.text` in the editable input. Nothing is planned until the user sends it to `/v1/agent/messages`.
- **Errors.** `INVALID_AUDIO`: "Couldn't hear that, try again or type it" (the empty-transcript case has the message `Couldn't hear anything`). `AUDIO_TOO_LARGE`: keep recordings short (60 s of m4a is well under 10 MB). `TOO_MANY_ATTEMPTS`: wait `details.retryAfterSec`. `AI_SERVICE_FAILED`: offer typing.
- **Rate limit.** 10 attempts per user per minute, counted when the request arrives, so failed attempts count too.

## Internal (AI service)

| Method | Path | Auth | Body | Response | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/internal/tools/:name` | tool | The tool's input (see below). `tripId` must match the token's trip. | The tool's output, validated against its schema | `UNAUTHENTICATED` 401, `TOOL_SCOPE_DENIED` 403, `TOOL_NOT_FOUND` 404, plus the tool's own errors |
| POST | `/internal/agent-events` | tool | `AgentEvent { requestId, step, status: 'started' \| 'finished' \| 'needs_input' \| 'failed', message?, agent?, durationMs?, sources? }` | `{ ok: true }`. Records the step and emits `agent.execution.updated`. | `UNAUTHENTICATED` 401, `TOOL_SCOPE_DENIED` 403, `NOT_FOUND` 404 (no execution for the request) |

Tools (`src/shared/contracts/tools.ts`):

| Tool | Input | Output |
| --- | --- | --- |
| `search_transport` | `{ tripId, from, to, date, mode: 'train' \| 'flight' \| 'bus', travelClass?, departAfter?, arriveBy? }` (`from`/`to`: place name or map point) | `TransportSearchResult { title, subtitle, note?, filters, cards, resolvedFrom?: { from?, to? } }`. A town with no airport or station for the mode is searched through its hub (see *Place names in tools*); `note` then says so. |
| `search_stays` | `{ tripId, near, checkIn, checkOut }` | `{ stays: [{ id, name, subtitle, amount, nights, totalAmount, valueState, handoffUrl?, lat?, lng? }], note?, resolvedFrom?: { near? } }` |
| `get_booking_status` | `{ tripId }` | `{ bookings: BookingStatus[] }` (includes references, for `booking_agent`) |
| `get_trip` | `{ tripId }` | `{ trip: { id, slug, title, kind, purpose, status, origin, destination, originPoint?, destinationPoint?, startDate, endDate, deadline, travellers, budgetPerPerson, selectedPlanId }, circle: [{ name, role }] }` |
| `get_bookings` | `{ tripId }` | `{ bookings: [{ id, legId, kind, title, status, provider, amount }] }`, no references |
| `get_last_locations` | `{ tripId }` | `{ locations: LastLocationEntry[] }`, as a circle member with `canSeeLocation` would see them |
| `get_community_trip` | `{ tripId, communityTripId }` | `{ communityTrip: CommunityTripDetail }`, public view only (`NOT_FOUND` otherwise) |
| `get_traveller_preferences` | `{ tripId }` | `{ preferences: Preferences, travellerAge, onboardingComplete }` for the tool token's user only. Left out of the tool audit log. |

#### Place names in tools

Place names (`from`, `to`, `near`, and trip `origin`/`destination`/event `placeText`) go through one resolver (`resolvePlace` in `src/providers/index.ts`, table in `src/providers/live/place-hubs.ts`):

- **States, UTs and regions resolve to their main travel hub** instead of failing: Delhi → New Delhi, Kerala → Kochi, Kashmir → Srinagar, Ladakh → Leh, Sikkim → Gangtok, Andaman → Port Blair, Himachal → Shimla, Rajasthan → Jaipur, Uttarakhand → Dehradun. Chandigarh, Puducherry and Goa stay as they are (Goa uses Dabolim/Mopa for flights and Madgaon for trains). Every other state or UT resolves to its capital, or its largest city with an airport or railhead. A region missing from the table uses the hub of the state the geocoder puts it in, then the first town found in that state.
- **Big cities resolve to the city, never the district or division of the same name** (Bangalore/Bengaluru, Mumbai, Hyderabad, Chennai, Kolkata, Pune, Ahmedabad). If the geocoder returns a district ("Bangalore Urban") it is asked again for the settlement; if that still isn't the city, or the geocoder is down, the hub city is used.
- When the name was swapped, the tool output says so in `resolvedFrom`, keyed by input field. Each entry is `{ input, city, reason }`, where `reason` is `'region_hub'` (a state/region became its hub), `'city'` (another name for the city, e.g. Bangalore → Bengaluru) or `'region_town'` (the first town found in a region). The field is left out when nothing was swapped. Example: `search_transport { to: 'Delhi' }` → `resolvedFrom: { to: { input: 'Delhi', city: 'New Delhi', reason: 'region_hub' } }`, `title: 'Trains to New Delhi'`.
- **Places abroad** (`src/providers/live/world-places.ts`): Bali (→ Denpasar), Phuket, Krabi, Bangkok, Maldives (→ Malé), Dubai and Singapore resolve without a geocoder call, and so do their near-miss spellings ("Phukat" → Phuket). Any other name is looked up in India first, so a name India has (Puri, Pali, Dehri) stays in India; only when India has no matching town is it looked up worldwide, held to the same name check. Trains and buses are not searched for a route that starts or ends abroad (`search_transport` returns no cards and the note *Trains and buses are searched only within India; this route needs a flight*); `estimate_commute` adds `fromCountry` / `toCountry` for points abroad and notes that the cab fare is a rough ₹ estimate.
- **Countries resolve to their main arrival city, never the centroid** (`src/providers/live/world-places.ts`, `COUNTRY_HUBS`): Vietnam → Hanoi, Thailand → Bangkok, Japan → Tokyo, UAE → Dubai, … with `resolvedFrom: { input, city, reason: 'country_hub', options }`, where `options` are the country's arrival cities (Vietnam: Hanoi, Ho Chi Minh City, Da Nang). The planner asks "Which city in Vietnam?" with those as one-tap answers unless the message names a hotel or town there. A home city that is a country is `VALIDATION_FAILED` (`details: { field: 'homeCity', reason: 'country', suggestions }`). A country not in the table is not a town and fails as before.
- **Towns with no airport or station** (`src/providers/live/access-hubs.ts`): `search_transport` searches the nearest hub for the mode and the planner adds the road leg: Kodaikanal → Madurai (flights) / Kodai Road (trains), Ooty → Coimbatore, Munnar → Kochi / Aluva, Coorg → Mangaluru / Mysuru, Manali → Kullu, Mussoorie → Dehradun, Nainital → Pantnagar / Kathgodam, Darjeeling and Gangtok → Bagdogra / New Jalpaiguri, Shillong → Guwahati, Mahabaleshwar → Pune, Hampi → Hubballi / Hosapete, Hoi An → Da Nang. A town matches by name or within 20 km. For flights, any other town the airport lookup finds no airport near uses the nearest hub city within 250 km. The swap is in `resolvedFrom` with `reason: 'access_hub'` and in `note` ("Kodaikanal has no airport: flights go to Madurai, then on by road"). Buses have no live fares, so the road leg is a cab.
- **Hub cities keep the city's name**, never the landmark or suburb the geocoder's top hit is named after (Hyderabad, not Charminar).
- `estimate_commute` also returns `fromCity` / `toCity` (the town a typed place resolved to) and `resolvedFrom` for typed places that were swapped.
- The tool fails only when no town can be picked: `VALIDATION_FAILED` with message `Could not find '<name>'` and `details { field, value, suggestions }`, where `suggestions` lists 2–3 towns to retry with. For a region with no town, `details.reason` is `'region'` and the suggestions are towns in it, or the nearest hubs. For an unknown name, the suggestions are hub cities in India or abroad with a similar spelling ("Banglore" → `['Bengaluru']`), which may be `[]`.

Every planning run (agent messages and clones) sends the trip owner's answers as `context.preferences` (`{}` when none) and their age as `context.travellerAge` (number or null).
