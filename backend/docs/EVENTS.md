# Tavira backend · Socket.IO events

For the app team. Every event the backend sends, and the events the app sends. Taken from the `emitToTrip` / `emitToUser` calls in `src/` and from `src/shared/sockets.ts`.

## Connecting

- Socket.IO on the same host and port as the API.
- Send the user's access token in the handshake: `io(url, { auth: { token: '<accessToken>' } })`.
- A missing or bad token is refused at connect with the error `UNAUTHENTICATED`.
- On connect, the socket joins the user's own room `user:<userId>` automatically.
- The server pings every 20 s and drops a socket that doesn't answer within 20 s, so a dead connection is noticed within ~40 s.

## Presence

Each traveller has a `state`: `online`, `away` or `offline`. Presence is per user and announced on every trip the traveller has joined (`trip:join`) as a traveller.

- **online**: the app has a socket open and sends `presence:heartbeat` every 30 s while in the foreground. A connect or heartbeat from `away` or `offline` makes it online at once.
- **away**: the app sent `presence:away` when it went to the background (a known closed app). It stays away after the socket drops or heartbeats stop, until the next connect or heartbeat. Show "Away · last seen …".
- **offline**: the connection was lost without a `presence:away` first: the last socket dropped (after a 60 s grace period; a reconnect inside it cancels it) or no heartbeat for 90 s with the socket open. Show "Offline · last seen …".
- `lastSeenAt` is the last connect, heartbeat, away or disconnect. It and an `away` state are stored, so they survive an API restart (a traveller who was online then reads as `offline`).
- After a reconnect the app should send `trip:join` and a heartbeat right away.

## Rooms

| Room | Who is in it |
| --- | --- |
| `user:<userId>` | Every socket of that user. Joined on connect. |
| `trip:<tripId>` and `trip:<slug>` | Sockets that sent `trip:join` for the trip. Allowed for travellers (owner and participants) and accepted circle members. Both the id room and the slug room are joined. |

Trip-room events therefore reach circle members too. Events that must not, such as raw coordinates or booking references, go to user rooms instead.

## Client → server

| Event | Payload | Ack | Notes |
| --- | --- | --- | --- |
| `trip:join` | `{ tripId: string }` (id or slug) | `{ ok: true }` or `{ ok: false, code }` | `code` is `VALIDATION_FAILED`, `TRIP_NOT_FOUND`, `NOT_TRIP_MEMBER` or `INTERNAL`. Send it again after a reconnect. A traveller's join also announces their presence on that trip. |
| `presence:heartbeat` | none | none | Every 30 s while the app is in the foreground, and once right after a reconnect or on returning to the foreground. See *Presence*. |
| `presence:away` | none | none | Once when the app goes to the background, while the socket is still up. Stop heartbeats after it. |

## Server → client

`tripId` in payloads is the trip's slug when it has one, else its id.

| Event | Room | Who receives it | When | Payload |
| --- | --- | --- | --- | --- |
| `agent.execution.updated` | `trip:<tripId>` | Everyone who joined the trip | An agent run changes state: it starts (`running`), the AI service posts a progress step, it finishes (`completed`), waits (`awaiting_approval`, `awaiting_input`) or fails (`failed`) | `{ executionId, tripId, status, agent, step?, message?, question? }`. `status` is `queued`, `running`, `awaiting_approval`, `awaiting_input`, `completed`, `failed`, `cancelled` or `timeout`. `step` is set for AI progress events. `message` is the AI's step message, or `"<CODE>: <text>"` on failure. `question` is what the agent needs to know when it waits. Replan runs (alternative, stage removal and auto-heal) send the same updates as plan runs; a rejected or failed replan ends `failed` with the reason in `message`. |
| `journey.updated` | `trip:<tripId>` | Everyone who joined the trip | After every new journey version: a plan, replan or heal run saved one, an extra was removed (`DELETE …/extras/:extraId`), or an undo (`POST …/journey/undo`) | `{ tripId, version, reason, changedFromStageId? }`. `reason` is `plan`, `alternative`, `remove`, `undo` or `auto_heal` (also sent with `journey.healed`). `changedFromStageId` is the stage that was changed (for `alternative` and `remove`, including the stage whose extra was removed); it is left out for `plan` and `undo`. Fetch `GET /v1/trips/:id/journey`. A failed replan sends no `journey.updated`. |
| `journey.healed` | `trip:<tripId>` | Everyone who joined the trip | An auto-heal saved a new version (sent with its `journey.updated`) | `{ tripId, version, healSummary }`. `healSummary` is one line for the traveller, e.g. "Train 12760 is 90 min late. Moved you to IndiGo 6E 6112 to reach your 10:00 interview". |
| `stage.status.updated` | `trip:<tripId>` | Everyone who joined the trip | A traveller set a stage's status (`POST …/journey/stages/:stageId/status`) | `{ tripId, stageId, status }`. `status` is `on_board`, `done` or `took_other`. The version doesn't change. |
| `journey.alert` | `user:<userId>` of each traveller and accepted circle member | Travellers and circle members, on or off the trip screen | Auto-heal: a minor delay was noted (`delay_minor`), a heal was saved (`healed`), or a heal found no way (`heal_failed`) | `{ tripId, kind, message, stageId, version }`. `message` is the note, heal summary or warning to show. For `delay_minor` and `heal_failed` the same text is added to the current version's `warnings`. |
| `trip.plan.ready` | `trip:<tripId>` | Everyone who joined the trip | A run saved a new plan version | `{ tripId, version, warnings: string[] }`. **Deprecated:** the plans route is gone; the journey (`GET /v1/trips/:id/journey`) replaces it, and runs will announce journeys instead. |
| `approval.confirmed` | `trip:<tripId>` | Everyone who joined the trip | `POST /v1/approvals/:id/confirm` confirms an approval | `{ approvalId, tripId, planId, total }` (`total` in rupees). **Deprecated** with the approvals flow: stage bookings have no approval step. |
| `booking.updated` | `user:<userId>` of each traveller | Travellers | A booking is created on a stage (`POST …/journey/stages/:stageId/booking`, `handoff`) or gets its reference (`POST …/booking/reference`, `confirmed`); also for the deprecated `/v1/bookings` routes | `{ bookingId, tripId, stageId, legId, status, reference }`. `stageId` is the booked stage (`null` for an approvals-flow booking; `legId` then holds the plan leg). `reference` is `null` until a traveller enters it. A repeat with the same Idempotency-Key, or a second Book on a stage that already has a booking, sends nothing. |
| `booking.updated` | `user:<userId>` of each accepted circle member who isn't a traveller | Circle members | Same as above | `{ bookingId, tripId, stageId, legId, status }`. No reference. |
| `location.updated` | `user:<userId>` of each viewer | Travellers always. Accepted circle members with `canSeeLocation`, only if the sender granted `family_sharing`. | A location batch was accepted and contained the sender's newest point | `{ tripId, userId, lat, lng, capturedAt }`. `capturedAt` is when the phone took the point; it can be old if the batch synced late. |
| `location.updated` | `trip:<tripId>` | Everyone who joined the trip | Live location sharing: the owner sent a point (`POST …/location-sharing/point`) or turned sharing off (`PUT …/location-sharing { enabled: false }`) | `{ tripId, userId, source: 'sharing', enabled: true, lat, lng, accuracyM, capturedAt }`, or `{ tripId, userId, source: 'sharing', enabled: false }` (remove the marker). Tell it apart from the batch event above by `source`. |
| `trip.completed` | `trip:<tripId>` | Everyone who joined the trip | A traveller finished the trip (`POST …/complete`) | `{ tripId, status: 'completed', completedAt, undoUntil, destinations }`. Show "Trip finished"; stop showing location and presence. |
| `trip.reopened` | `trip:<tripId>` | Everyone who joined the trip | The finish was undone (`DELETE …/complete`) | `{ tripId, status, completedAt: null, undoUntil: null, destinations: [] }` |
| `trip.deleted` | `trip:<tripId>` (id and slug rooms), and `user:<userId>` of each circle member | Everyone who joined the trip, and circle members off the trip screen | The owner deleted the trip (`DELETE /v1/trips/:id` or `DELETE /v1/trips/drafts`) | `{ tripId, title, by: { userId, name }, deletedAt }`. Drop the trip and show "<name> removed this trip". A circle member may get it twice (room and user); handle it idempotently. |
| `trip.restored` | `trip:<tripId>` | Sockets still in the trip room | The owner restored a deleted trip | `{ tripId }`. Refetch `GET /v1/trips`. |
| `circle.updated` | `trip:<tripId>` | Everyone who joined the trip | The circle changed: a member was invited, joined (`POST /v1/circle/join`) or was removed | `{ tripId }`. Refetch `GET /v1/trips/:id/circle`. |
| `presence.updated` | `trip:<tripId>` | Everyone who joined the trip (travellers and circle members) | A traveller's state changed (see *Presence*), and once when a traveller first joins the trip room | `{ tripId, userId, state, online, lastSeenAt }`. `state` is `online`, `away` or `offline`; `online` is `state === 'online'`, kept for older apps. `lastSeenAt` is an ISO time or `null`. The same `presence` is on `GET /v1/trips/:id/circle` (`travellers[]`) and `GET /v1/trips/:id/locations/last`. |
| `checkin.created` | `trip:<tripId>` | Everyone who joined the trip | A new check-in (repeats send nothing) | The check-in view `{ id, tripId, userId, clientId, kind, note, lat: null, lng: null, hasLocation, capturedAt, receivedAt, via, seenBy: [] }`. Coordinates are never in this event; viewers who may see them fetch `GET /v1/trips/:id/checkins`. |
| `checkin.seen` | `user:<userId>` of each traveller | Travellers | An accepted circle member marks a check-in seen for the first time | `{ checkinId, userId, name, seenAt }` |
| `message.created` | `trip:<tripId>` | Everyone who joined the trip | Each new message from `POST /v1/trips/:id/messages/batch` or `POST /v1/relay/messages` (duplicates send nothing) | `{ id, tripId, senderId, clientMessageId, body, sentAt, receivedAt, via, relayedBy, expiresAt, cursor }` |

## Not sent over sockets

- SMS alerts for `need_help` and `sos` check-ins go out through Twilio to circle members with `sms_alerts` consent. They are not socket events.
- Community trips (publish, follow, clone, report) send no socket events. A clone starts an agent run, which sends `agent.execution.updated` (and `journey.updated` once a journey is saved) for the new trip.
