# Tavira backend · Day 2 build plan (all three features, backend only)

**Give this file to Claude Code with `BUILD-SHARED-CONTRACTS.md` and `BUILD-LIVE-DATA.md`. Work through the blocks in order on one branch per block, opening a PR for each. Each step ends with a Check.**

## The line between backend and agents

The agents (see `docs/reference/JOURNEY_AI_ENGINE_13_Agents_Directory.pdf`) **decide**: they plan, rank, personalise, translate, give advice and monitor disruption. The backend **stores, secures, syncs and delivers**: users, trips, plans, approvals, bookings, locations, messages, community trips, and the data tools the agents call.

**Never build in the backend:** ranking or choosing plans, itinerary scheduling, destination scoring, safety advice, translation, voice (STT/TTS), FX conversion, disruption detection, preference learning. If a step seems to need one of these, call the AI service through the existing `runAgent` client with the right `agent` name, or leave a clear `AI_SERVICE_FAILED` path. Never write the logic yourself.

**Ask Sanjeev before building** (they may already exist on the agent side): expense ledger storage (`budget_agent`), traveller profile storage (`personalization_agent`), audio upload (`voice_agent`).

## Rules (same as before)

- TypeScript strict, ESM, `.js` extensions on relative imports, no code comments, small files.
- Validate every body with zod, throw `AppError` for expected failures, handlers return plain data, money in integer rupees, times in UTC ISO.
- Add new error codes to `contracts/errors.ts` on `main` first.
- Every route under the authenticated `/v1` scope checks trip membership with `findTrip` and `assertTripMember`.
- Every write that a phone may retry takes an `Idempotency-Key` header or a client-generated id, and is safe to repeat.
- No hard-coded travel data. Tests mock `fetch` and never call live APIs.
- Use the existing empty module folders: `approvals`, `booking`, `location`, `sync`, `messaging`, `notify`, `community`, `consent`, `moderation`.

---

# Block A · Close Feature 1 (agentic planning and booking)

## A1 · Rescope (already running)

The ranking was removed, and the agent pipeline always calls the AI service. Merge that PR before starting A2.

## A2 · Fake AI service for testing

`dev/fake-ai/server.ts`, run with `npm run fake-ai` on port 4100. It is a dev tool only, outside `src/` and never imported by the app.

- `POST /run` takes an `AgentRequest`. It calls our real tools `POST {toolBaseUrl}/internal/tools/search_transport` (train and flight) and `search_stays` using the bearer token it received, then builds a valid `TripPlans` with simple fixed rules: cheapest feasible = budget, fastest = comfort, the middle one = recommended. Returns `AgentResponse { status: 'success', data: { plans } }`.
- It posts two progress events to `/internal/agent-events`.
- `GET /health` → `{ ok: true }`.

This is test scaffolding, not product logic. Its plans exist only to exercise the pipeline.

**Check:** with `AI_SERVICE_URL=http://localhost:4100`, `POST /v1/agent/messages` for `chennai` → socket `trip.plan.ready` → `GET /v1/trips/chennai/plans` returns three plans made from live tool data.

## A3 · Approvals

Model `Approval` (`approvals.model.ts`):
- Fields: `tripId`, `userId`, `planId`, `version`, `items[] { legId, kind, title, amount, provider }`, `total`, `status: pending|confirmed|expired|cancelled`, `expiresAt` (15 min), `confirmedAt`.

Routes:

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/approvals` | Body `{ tripId, planId, legIds?: string[] }`. Builds the items from the saved plan and the user's selections (all legs if `legIds` is missing), and fixes the total. 201 with the approval. |
| POST | `/v1/approvals/:id/confirm` | Only the owner. Only if `pending` and not expired (else `APPROVAL_EXPIRED` 409). Sets `confirmed`. Emits `approval.confirmed` to the trip. |
| GET | `/v1/approvals/:id` | Owner only. |

## A4 · Bookings with honest handoff

There are no booking APIs for IRCTC, airlines or hotels, so a booking here is a **record plus a verified external handoff**. Never mark a booking `confirmed` unless the user enters a real reference.

Model `Booking` (`booking.model.ts`):
- Fields: `tripId`, `userId`, `approvalId`, `legId`, `kind`, `provider`, `status: handoff|confirmed|failed|cancelled`, `handoffUrl`, `reference` (PNR or booking id, user-entered), `amount`, `idempotencyKey` (unique per user), `history[]`.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/bookings` | Header `Idempotency-Key` is required (`IDEMPOTENCY_KEY_REQUIRED` 400). Body `{ approvalId, legId }`. The approval must be `confirmed` and contain the leg. Creates `status: handoff` with `handoffUrl` (see below). Repeating with the same key returns the same booking. |
| POST | `/v1/bookings/:id/reference` | Body `{ reference }`. Sets `confirmed`, appends to history, and emits `booking.updated`. |
| GET | `/v1/trips/:id/bookings` | The trip's bookings. |

`handoffUrl` comes from a provider capability record in `providers/registry.ts` (`deepLink(leg)`). Train → IRCTC's public search page. Flight → the airline's or Google Flights' page for the route and date if SerpApi gave a booking link, else none. Hotel → the link SerpApi returned. If there's no link, `handoffUrl: null` and the app shows "Book with the provider directly".

Add a tool `get_booking_status` (input `{ tripId }`) so `booking_agent` can read bookings. **Do not add a tool that creates bookings.**

**Check:** approval → confirm → booking with key K → same request with K returns the same id → reference → `confirmed` with a socket event.

---

# Block B · Feature 2 (offline tracking, family circle, resilient messaging)

The app does the offline part (SQLite, GPS, Bluetooth). The backend accepts late, batched, repeated and relayed data safely, and shows family only what has really synced.

## B1 · Consent

The `consent` routes:
- `GET /v1/consents`
- `PUT /v1/consents/:purpose`, body `{ granted, scope }`. Purposes come from the model: `location_tracking`, `family_sharing`, `sms_alerts` and the others.

A helper `assertConsent(userId, purpose)` → `CONSENT_REQUIRED` 403.

## B2 · Trip circle (family and friends)

Model `CircleMember`:
- Fields: `tripId`, `userId?`, `name`, `phone` (E.164), `role: traveller|family|friend`, `canSeeLocation`, `inviteStatus: invited|accepted|removed`, `inviteCode`.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/trips/:id/circle` | Owner invites `{ name, phone, role, canSeeLocation }`. Returns `inviteCode` (8 chars, unique). |
| POST | `/v1/circle/join` | `{ inviteCode }` for a logged-in user. Links `userId` and sets `accepted`. |
| GET | `/v1/trips/:id/circle` | Members. |
| DELETE | `/v1/trips/:id/circle/:memberId` | The owner, or the member themselves. |

`assertTripMember` must also accept accepted circle members, but **read-only**: they can read the trip, plans, last location and messages, but can't create approvals or bookings (`NOT_TRIP_OWNER` 403).

## B3 · Location batch sync

Model `LocationPoint` (`location.model.ts`):
- Fields: `tripId`, `userId`, `clientPointId` (unique with `userId`), `lat`, `lng`, `accuracyM`, `speed?`, `heading?`, `battery?`, `capturedAt`, `receivedAt`, `via: direct|relay`.
- Indexes: 2dsphere, plus `tripId + userId + capturedAt`.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/trips/:id/locations/batch` | Needs `location_tracking` consent. Body `{ points: [...] }`, at most 500. Upsert by `clientPointId`, so repeats do nothing. Reject points with `capturedAt` more than 7 days old or in the future (more than 5 min ahead), returning them in `rejected` with a reason. Reply `{ accepted: [...ids], duplicates: [...ids], rejected: [...] }` so the app can mark each point synced or failed. Emits `location.updated { userId, lat, lng, capturedAt }` to the trip room, for the newest point only. |
| GET | `/v1/trips/:id/locations/last` | One entry per traveller, for every viewer. Visible: `shared: true` with the newest synced `point` (or `null` if none yet), `ageSec` and `stale: ageSec > 900`. Hidden from a circle member: `{ userId, name, shared: false, reason }` with no coordinates, where `reason` is `not_allowed` (the member's `canSeeLocation` is false) or `not_shared` (the traveller has not granted `family_sharing`). |
| GET | `/v1/trips/:id/locations/trail?userId&from&to` | Breadcrumbs, at most 2000, thinned evenly if more. Same access rule as `last`: `not_allowed` → `LOCATION_NOT_ALLOWED` 403, `not_shared` → `CONSENT_REQUIRED` 403, each with `details.reason`. A `userId` who isn't a traveller on the trip → `NOT_FOUND` 404. |

Never present a stale point as live. The response always carries `capturedAt` and `stale`.

## B4 · Check-ins and SOS

Model `CheckIn`:
- Fields: `tripId`, `userId`, `clientId` (unique), `kind: ok|delayed|need_help|sos`, `note?`, `lat?`, `lng?`, `capturedAt`, `via: direct|relay|sms`.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/trips/:id/checkins` | Idempotent by `clientId`. Emits `checkin.created` to the trip room. For `need_help` or `sos`, also queues SMS (B6) to circle members with `sms_alerts` consent. |
| GET | `/v1/trips/:id/checkins` | Newest first. Each check-in carries `seenBy: [{ userId, name, seenAt }]`. |
| POST | `/v1/trips/:id/checkins/:checkinId/seen` | An accepted circle member marks a check-in seen, once per member (repeats change nothing). Stores `{ userId, name, seenAt }` in `seenBy`, using the member's circle name, and emits `checkin.seen { checkinId, userId, name, seenAt }` to each traveller's user room, the first time only. A traveller calling it gets 200 and nothing is recorded. |

**Never call emergency services automatically.** The app shows local numbers; the backend only notifies the circle.

## B5 · Messages (online, queued and relayed)

Model `Message` (`messaging.model.ts`):
- Fields: `tripId`, `senderId`, `clientMessageId` (unique), `body` (max 2000), `sentAt` (the sender's clock), `receivedAt`, `via: direct|relay|sms`, `relayedBy?`, `expiresAt?`.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/trips/:id/messages/batch` | Up to 100 messages. Idempotent by `clientMessageId`. Returns acks `{ accepted, duplicates, rejected }`. Emits `message.created` per new message. |
| POST | `/v1/relay/messages` | For Bluetooth-relayed payloads. The relaying user (authenticated) submits messages **signed by the original sender's device**: each item is `{ tripId, senderId, clientMessageId, body, sentAt, signature }`. Verify the signature with the sender's registered device public key (B7). The relayer must be a member of the same trip. Same dedupe and acks. `via: relay`, `relayedBy` = the relayer. Bad signature → rejected with reason `bad_signature`. |
| GET | `/v1/trips/:id/messages?after=<cursor>` | Cursor pagination, oldest first. |

End-to-end encryption of bodies is an app-side choice. The backend stores whatever body it is given and never logs bodies.

## B6 · SMS fallback (Twilio)

`notify/sms.ts`: `sendSms(to, text)` using Twilio's REST API (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`). Read Twilio's current docs for the exact endpoint.
- Queue sends through the existing queue abstraction (`notify-sms` job), with 3 retries.
- Without Twilio config, log `sms_not_configured` and mark the notification `skipped`. Never pretend it was sent.
- Model `Notification { channel, to, template, status: queued|sent|failed|skipped, providerId?, error? }`.

The only text is fixed templates: "<name> checked in: <kind> at <time>. Last known location: <maps link or 'not available'>". Never put message bodies in SMS.

## B7 · Device keys (for relay signatures)

`POST /v1/devices`, body `{ deviceId, publicKey (Ed25519, base64), platform }`, upserts for the logged-in user. Use Node's `crypto.verify` with Ed25519.

## B8 · Offline bundle

`GET /v1/trips/:id/offline-bundle` returns everything the app should cache before departure in one response:
- trip, selected plan (with selections applied), bookings with references and handoff links, circle contacts, the latest check-ins, and the `generatedAt` and `version`.

Send an `ETag` (a hash of the content). `If-None-Match` → 304.

Include `readiness: { hasPlan, hasBookingRefs, hasCircle, missing: string[] }` so the app can show "Ready for offline".

**Check for Block B:**
- A batch with 3 points, repeated, gives 3 accepted then 3 duplicates.
- A family member sees the last location with `stale` correct.
- An SOS check-in queues SMS (skipped without Twilio config).
- A relayed message with a bad signature is rejected, and with a good one is accepted once.
- The offline bundle returns 304 on a repeat.

---

# Block C · Feature 3 (community, reusable journeys)

## C1 · Publish (opt-in, redacted)

Model `CommunityTrip` (`community.model.ts`):
- Content: `sourceTripId`, `authorId`, `version`, `status: draft|published|unlisted|removed`, `title`, `destination`, `durationDays`, `season`, `travelStyle[]`, `group`, `transportModes[]`, `interests[]`, `accessibility?`, `itinerary` (from the selected plan's legs, without references), `costs { planned, actual? }`, `tips[]`, `publishedAt`.
- Engagement: `followers`, `clones`.
- Indexes: text on title, destination and tips, plus a compound index on the search filters.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/trips/:id/publish-draft` | Owner only. Builds a draft **deterministically** from stored trip data: route, legs, stays, planned costs and the dates' season. **Redact:** booking references, phone numbers, names of other travellers, exact home address (origin becomes the city only). Returns the draft without publishing. Tips and the title can be edited before publishing. |
| PATCH | `/v1/community/:cid` | Edits the draft or published fields (title, tips, interests, visibility). Owner only. A change to a published trip bumps `version`. |
| POST | `/v1/community/:cid/publish` | Explicit confirm. Runs moderation (C4), then `published`. |

Writing nicer tips or descriptions with AI is the agents' job. If wanted, call `runAgent` with agent `voice_agent` or `trip_planner_agent`. Not required today.

## C2 · Discover

`GET /v1/community/search` with query params:
- `destination`, `minDays`, `maxDays`, `maxBudget` (rupees, per person), `transport`, `group`, `style`, `interest`, `season`, `q` (text), `cursor`.

Filter with Mongo. Order by text score when `q` is given, otherwise by `publishedAt` desc then `followers`. Each result shows `publishedAt`, `version` and `costs` labelled planned or actual.

`GET /v1/community/:cid` for the details.

## C3 · Follow and clone

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/community/:cid/follow`, DELETE to unfollow | Model `Follow { userId, communityTripId }`, unique. Updates the `followers` count atomically. **Never creates bookings or trips.** |
| GET | `/v1/me/follows` | The user's saved trips. |
| POST | `/v1/community/:cid/clone` | Body `{ startDate, travellers, budgetPerPerson?, origin }`. Creates a **new Trip** owned by the user with `clonedFrom: { communityTripId, version, authorId }`. Copies nothing that would change the original. Increments `clones`. Then calls the planner exactly as `POST /v1/agent/messages` does, with `context.sourceItinerary` set to the community itinerary and the message "Personalise this journey for my dates, party and budget". Returns `{ tripId, executionId }`. Header `Idempotency-Key` is required (`IDEMPOTENCY_KEY_REQUIRED` 400): a repeat with the same key returns the same trip and execution and counts one clone. |

## C4 · Moderation and reporting

- On publish, block when the text has phone numbers, emails or URLs (simple regex) → `CONTENT_REJECTED` 422 with details. That's all the moderation needed today.
- `POST /v1/community/:cid/report`, body `{ reason }`. Model `Report`. Three reports from different users set `status: unlisted` until reviewed.

**Check for Block C:**
- A publish draft has no booking reference or phone number.
- Search finds it by destination and by budget.
- Follow twice gives 1 follower.
- Clone creates a new trip with attribution and starts an agent execution, and the original is unchanged.

---

# Block D · Wrap up

1. **Tools for the agents.** Add read-only tools the agents may need, all scoped to the token's trip:
   - `get_trip` (trip plus circle summary, no phones)
   - `get_bookings`
   - `get_last_locations` (respects consent)
   - `get_community_trip` (by id)

   Put them in `contracts/tools.ts` on `main` first and send the list to the AI engineer.
2. **Socket events.** List every event in one table in `docs/EVENTS.md`, with its payload, for the frontend team.
3. **API reference.** Generate `docs/API.md` from the routes: method, path, body, response and error codes.
4. **Health.** Extend `/health/deep` with Twilio configured yes/no and AI reachable.

## Done means

- [ ] Every block's Check passes. `npm run typecheck` and `npm test` pass.
- [ ] Nothing in `src/` ranks, schedules, translates, scores or advises.
- [ ] Every phone-retried write is idempotent.
- [ ] Family only ever sees synced locations, with their age.
- [ ] Nothing is published without an explicit confirm, and nothing personal is published.

---

# Block E · Voice pass-through (do not start, waiting on the voice agent's API)

**Do not start this block.** It waits on the `voice_agent` API: its endpoints, auth and message format. When that is published, read it first and follow it exactly. Speech-to-text and text-to-speech stay in `voice_agent`. The backend only checks the caller and forwards the audio.

| Method | Path | Behaviour |
| --- | --- | --- |
| POST | `/v1/voice/transcribe` | Multipart upload, at most 10 MB. Audio must be WAV or PCM at 16 kHz, otherwise 400 with the reason. Forwarded to the voice agent unchanged; the reply is returned as is. |
| GET | `/v1/voice/ws/:sessionId` | WebSocket proxy to the voice agent's streaming endpoint. JWT auth on connect, rejected before any audio flows. Frames pass through both ways. Closing either side closes the other. |

Both routes are under the authenticated `/v1` scope. Never store audio or transcripts in the backend.

**Check:** a 16 kHz WAV under 10 MB reaches a fake voice agent and its reply comes back; an 11 MB file and a 44.1 kHz file are rejected; a WebSocket without a valid JWT is refused at connect.
