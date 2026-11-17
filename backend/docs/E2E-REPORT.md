# Tavira backend · end-to-end report

Run on 2026-11-14T19:58:45.956Z with `npm run e2e` (mode `replay`), against a real API process, the fake AI service and MongoDB database `Tavira_e2e` (copied quota from `Tavira`). Provider answers came from `src/scripts/e2e/fixtures/`. Provider HTTP requests: {}.

**Result: all cases pass** · 332 cases · total time 94.5 s

## Routes

One row per route in `docs/API.md`. Access sweeps (401, 403, 404) count towards each route.

| Route | Cases | Pass/fail | Notes |
| --- | --- | --- | --- |
| `GET /` | 1: GET / names the API | pass | 1 requests |
| `GET /health` | 1: GET /health reports the database connected | pass | 1 requests |
| `GET /health/deep` | 1: GET /health/deep: mongo ok, AI reachable, redis off, quota listed | pass | 1 requests |
| `POST /v1/auth/signup` | 4: signup: 201 with a token, the user and onboardingComplete false; signup: the same email in another case is 409 EMAIL_TAKEN; signup: the same phone written as "98111 12222" is 409 PHONE_TAKEN; signup: 400 for a short password, a password without a digit, age 12, a bad email or phone | pass | 12 requests |
| `POST /v1/auth/login` | 7: login as Aarav with the seeded email and password; login as Ravi with the seeded email and password; login as Kiran with the seeded email and password; login as Priya with the seeded email and password; login: success with the email in another case and with spaces; login: a wrong password and an unknown email give the same 401 INVALID_CREDENTIALS; login: 5 failures lock the email (429 TOO_MANY_ATTEMPTS even with the right password); other emails are unaffected | pass | 15 requests |
| `POST /v1/auth/demo-login` | 3: demo login by phone still works for an existing user, in any phone format; demo login with a bad phone is 400; demo login no longer creates an unknown phone: 404 USER_NOT_FOUND | pass | 6 requests |
| `GET /v1/me` | 5: GET /v1/me returns the profile with email, age, home city and the onboarding flag; GET /v1/me without a token is 401; GET /v1/me for a deleted user is 404 USER_NOT_FOUND; x-correlation-id is echoed, and a bad one is replaced; 401 without a token or with a bad token | pass | 10 requests |
| `GET /v1/me/preferences` | 3: onboarding: GET before any answer is empty and not complete; circle members can't read another user's preferences: 404 for any other path, own answers only; 401 without a token or with a bad token | pass | 9 requests |
| `PATCH /v1/me/preferences` | 9: onboarding: PATCH screen 1 home city, earlier answers kept; onboarding: PATCH screen 2 interests, earlier answers kept; onboarding: PATCH screen 3 getting around, earlier answers kept; onboarding: PATCH screen 4 budget, earlier answers kept; onboarding: PATCH screen 5 pace, earlier answers kept; onboarding: PATCH screen 6 travels with, earlier answers kept; onboarding: PATCH screen 7 food and stay, earlier answers kept; onboarding: invalid values, unknown keys, an unknown city and a preferred/avoid conflict are 400 and change nothing; 401 without a token or with a bad token | pass | 17 requests |
| `PUT /v1/me/preferences` | 2: onboarding: PUT replaces every answer, and PUT back restores them; 401 without a token or with a bad token | pass | 4 requests |
| `POST /v1/me/onboarding/complete` | 3: onboarding: complete sets the flag, a repeat keeps the first time; /me and the next login say true; onboarding: complete with every question skipped; 401 without a token or with a bad token | pass | 5 requests |
| `POST /v1/trips` | 6: trips: no origin starts from the home city; no home city is 400 on origin; create trip: 400 for a bad body; create trip: 401 without a token; create trip: unknown place is 400 with details.field; create trip Nizampet → Chennai as Aarav; 401 without a token or with a bad token | pass | 8 requests |
| `GET /v1/trips` | 2: GET /v1/trips lists it with role traveller; 401 without a token or with a bad token | pass | 3 requests |
| `GET /v1/trips/:id` | 6: seeded trip "chennai" is readable by slug; GET /v1/trips/:id has points, deadline and kind; GET /v1/trips/:id: 404 for unknown id and slug; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 19 requests |
| `GET /v1/trips/:id/journey` | 9: journey before any is saved is 409 JOURNEY_NOT_READY; the planner saved journey v1: the interview is a locked event at its time, totals are recomputed, and every train, flight and hotel traces to a tool result; the run geocodes both events onto the trip and saves a two-event journey that traces to tool results; the two-event journey from the voice flow is version 1 with a snack break on a long ride; every stage on GET /journey has a status, planned by default; circle: Priya reads the journey with the same totals and no handoff links; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 34 requests |
| `GET /v1/trips/:id/journey/versions` | 4: the versions list is newest first with each reason and changed stage; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 8 requests |
| `POST /v1/trips/:id/journey/stages/:stageId/status` | 5: on_board: 200 on the current version (no new version), stage.status.updated, and the stage is STAGE_LOCKED for replans; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `POST /v1/trips/:id/journey/simulate-disruption` | 8: dedupe: the same stage and kind within 30 minutes counts once, whatever the source; a simulated big delay on the first train or flight heals: version + 1 (reason auto_heal) with a healSummary and journey.healed; a heal that finds no way keeps the version, adds a warning and sends journey.alert heal_failed; a big delay on the booked train heals from the stage after it, and the booked stage comes back unchanged; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `POST /v1/trips/:id/journey/stages/:stageId/alternative` | 6: alternative on a transport stage: 202, everything up to the previous event stays, and every new stage traces to a tool result; an alternative the agent cannot find fails with the reason over the socket and leaves the version as it was; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `DELETE /v1/trips/:id/journey/stages/:stageId` | 6: locked and unknown stages: 409 STAGE_LOCKED for an event, 404 STAGE_NOT_FOUND for an unknown id; remove the sightseeing stop: 202, the replan drops it and keeps the booked stage and fixed events; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | 5: remove a snack break: the extra goes, totals are recomputed, and no agent runs; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 8 requests |
| `POST /v1/trips/:id/journey/undo` | 6: undo gives v4 = v2, undo again gives v5 = v1, then NOTHING_TO_UNDO; undo after a heal restores the journey from before it; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `GET /v1/trips/:id/journey/stages/:stageId/options` | 5: the stage picker lists options for the train stage’s own route and date; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 8 requests |
| `GET /v1/trips/:id/options/:mode` | 8: picker: options/train; picker: options/flight; picker: options/bus; picker: unknown mode is 400; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `POST /v1/agent/messages` | 9: agent message: 400 bad body, 403 stranger, 404 unknown trip; agent message is queued (202) and a repeat returns the same execution; another user reusing the correlation id is 400; seeded "chennai" trip is planned too (for later cases); a message without a tripId makes a draft trip from Aarav’s home city (Hyderabad); plan: a journey with both events, a train or flight per hop, and an unlocked sightseeing stop after the conference; 401 without a token or with a bad token; 403 for a circle member on agent messages and approvals; 403 for a stranger on agent messages | pass | 16 requests |
| `GET /v1/agent/executions/:id` | 2: GET execution: completed with both steps; 404 for others and unknown ids; 401 without a token or with a bad token | pass | 40 requests |
| `POST /v1/trips/:id/journey/stages/:stageId/booking` | 5: book the train stage: 201 handoff with the provider link; a retry with the same key is 200 and the same booking; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | 5: add the PNR: confirmed, the stage shows locked, and alternative and remove are 409 STAGE_LOCKED (booked); 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 7 requests |
| `GET /v1/trips/:id/bookings` | 5: GET bookings as the traveller has the reference and link; bookings as family: no reference and no link; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 8 requests |
| `POST /v1/approvals` | 3: approval: 400 bad body, 404 unknown trip, 409 no plans, 400 unknown plan / unbookable leg; approval created (201), repeat with the same key is 200 and the same id; 401 without a token or with a bad token | pass | 13 requests |
| `POST /v1/approvals/:id/confirm` | 3: confirm: 404 for another user, then confirmed with approval.confirmed; an expired approval cannot be confirmed (409 APPROVAL_EXPIRED); 401 without a token or with a bad token | pass | 10 requests |
| `GET /v1/approvals/:id` | 2: GET approval as owner; 404 for others and unknown ids; 401 without a token or with a bad token | pass | 6 requests |
| `POST /v1/bookings` | 6: booking before confirm is 409 APPROVAL_NOT_CONFIRMED; booking: key required, key format, unknown approval, leg not in approval; booking with key: 201 handoff, no reference, booking.updated to the traveller; booking retry: same key → 200 same id; same key other leg → 422; new key same leg → same id; 401 without a token or with a bad token; a circle member gets 404 on the traveller's approval and booking ids (documented) | pass | 14 requests |
| `POST /v1/bookings/:id/reference` | 3: reference: 400 bad format, 404 unknown or not owner; reference sets confirmed and sends booking.updated with the reference; 401 without a token or with a bad token | pass | 10 requests |
| `GET /v1/consents` | 2: consents: eight purposes, none granted yet; 401 without a token or with a bad token | pass | 4 requests |
| `PUT /v1/consents/:purpose` | 3: consents: 400 for an unknown purpose or a bad body; grant consents (Aarav: tracking + family sharing, Priya: SMS); a repeat keeps grantedAt; 401 without a token or with a bad token | pass | 14 requests |
| `POST /v1/devices` | 2: device key: 400 for a bad key; Ed25519 key registered (upsert); 401 without a token or with a bad token | pass | 6 requests |
| `POST /v1/trips/:id/circle` | 6: invite: Priya (family, can see location) 201, repeat 200 with the same code; invite: Kiran (friend, location not allowed); 400 bad phone; 403 non-owner; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 14 requests |
| `POST /v1/circle/join` | 4: join: wrong phone (Ravi with Priya’s code) is 404; bad format 400; unknown code 404; join: Priya and Kiran accept; a repeat join is idempotent; circle join: an invite saved as "98480 12345" matches a member who signed up as +919848012345; 401 without a token or with a bad token | pass | 10 requests |
| `GET /v1/trips/:id/circle` | 5: circle list as the owner: every member with phone, plus the travellers section; circle list as family and friend: travellers' phones, own entry, only name and role for others; stranger 403; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 9 requests |
| `DELETE /v1/trips/:id/circle/:memberId` | 5: remove: self-removal, owner removing a pending invite, 403 and 404 cases; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `POST /v1/trips/:id/locations/batch` | 8: location batch without location_tracking consent is 403 CONSENT_REQUIRED; batch #1: 3 accepted, too_old / in_future / invalid rejected; location.updated to Aarav and Priya only; batch #2 (same points): all duplicates, no events; batch: 403 for a circle member, 400 for an empty batch; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 15 requests |
| `GET /v1/trips/:id/locations/last` | 7: last: owner and allowed family see the point, not stale; last: not-allowed family gets no coordinates; stranger is 403; stale: a 30-minute-old point shows stale with its age (araku, Ravi); after family_sharing is revoked: last hidden (not_shared), trail 403, no location.updated to family; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 13 requests |
| `GET /v1/trips/:id/locations/trail` | 5: trail: owner and allowed family get 3 points oldest first; trail: 403 not_allowed, 404 non-traveller, 400 from after to; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 12 requests |
| `POST /v1/trips/:id/checkins` | 9: a delayed check-in with 10 minutes is a running_late signal on the next stage; it is minor: a note on the journey, an alert, no replan; check-in: 400 bad body, too_old, in_future; 403 for family; check-in ok: 201, checkin.created to the whole room without coordinates; check-in retry: same clientId 200 same id no event; changed content 422; SOS: SMS queued for Priya (sms_alerts) and marked skipped; none for Kiran; no body text in SMS; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 17 requests |
| `GET /v1/trips/:id/checkins` | 4: check-ins list: coordinates for owner and allowed family only; limit validated; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `POST /v1/trips/:id/checkins/:checkinId/seen` | 5: seen: Priya recorded once with her circle name; checkin.seen to travellers only; seen: a traveller is not recorded; 404 unknown check-in; 403 stranger; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `POST /v1/trips/:id/messages/batch` | 4: messages: traveller and family post; acks for duplicates, in_future, expired and invalid; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `POST /v1/relay/messages` | 2: relay: good signature accepted once (via relay); bad signature, no key, outsiders rejected; 401 without a token or with a bad token | pass | 8 requests |
| `GET /v1/trips/:id/messages` | 4: messages list: oldest first, cursor paging, bad cursor 400, stranger 403; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 10 requests |
| `GET /v1/trips/:id/offline-bundle` | 6: the offline bundle has the journey and the booking by stageId; offline bundle as owner: ETag, then 304 with If-None-Match; offline bundle as family: travellers' phones, no other member's phone, no PNRs, no links, own ETag and 304; 401 without a token or with a bad token; 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 11 requests |
| `POST /v1/trips/:id/publish-draft` | 7: publish-draft builds the itinerary from the journey, without the PNR, home area or event venues; publish-draft: 403 family / stranger, 404 unknown, 409 no journey and no plans; publish-draft builds a redacted draft: no home area, phones, PNRs or names; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya); 403 for a stranger (Ravi); 404 TRIP_NOT_FOUND for unknown trip ids | pass | 14 requests |
| `GET /v1/community/search` | 3: search filters: destination, budget, days, transport, group, style, interest, season, experience, q; search validation: bad cursor and minDays > maxDays are 400; 401 without a token or with a bad token | pass | 29 requests |
| `GET /v1/community/:cid` | 3: draft is hidden from others (404), visible to the author; detail as another user: public view without heldForReview; 401 without a token or with a bad token | pass | 12 requests |
| `PATCH /v1/community/:cid` | 4: patch draft: 404 non-author, 400 visibility on a draft / empty / unknown field; patch published: 403 non-author, 422 blocked text, title change bumps version; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya) | pass | 14 requests |
| `POST /v1/community/:cid/publish` | 6: publish the draft; publish with a phone, an email and a link in tips is 422 CONTENT_REJECTED; publish after clean tips: published, authorDisplay, experience, publishedAt; second community trip from "chennai" (author name hidden); search paging with cursor; 401 without a token or with a bad token; 403 NOT_TRIP_OWNER for a circle member (Priya) | pass | 11 requests |
| `POST /v1/community/:cid/follow` | 2: follow twice gives one follower; unfollow twice is idempotent; 404 unknown; 401 without a token or with a bad token | pass | 7 requests |
| `DELETE /v1/community/:cid/follow` | 2: unfollow twice is idempotent; 404 unknown; 401 without a token or with a bad token | pass | 5 requests |
| `GET /v1/me/follows` | 2: me/follows lists the followed trip with followedAt; 401 without a token or with a bad token | pass | 5 requests |
| `POST /v1/community/:cid/clone` | 4: clone: key required, 404 unknown, 400 bad body and unknown origin; clone with retry: 202, same trip and execution on repeat, one clone counted, key reuse 422; cloned trip: owned by the cloner, attributed, given an arrival anchor, and planned with the source itinerary; 401 without a token or with a bad token | pass | 9 requests |
| `POST /v1/community/:cid/report` | 3: report: 400 own trip and short reason; one report per user; third reporter hides it: gone from search and detail, author sees held, publish 409; 401 without a token or with a bad token | pass | 9 requests |
| `POST /v1/voice/transcribe` | 1: 401 without a token or with a bad token | pass | 2 requests |
| `POST /internal/tools/:name` | 20: get_traveller_preferences: the token's user only; another trip is 403 TOOL_SCOPE_DENIED; search_transport: valid token; search_transport: wrong-trip token is 403, bad tokens are 401; search_stays: valid token; search_stays: wrong-trip token is 403, bad tokens are 401; estimate_commute: valid token; estimate_commute: wrong-trip token is 403, bad tokens are 401; get_booking_status: valid token; get_booking_status: wrong-trip token is 403, bad tokens are 401; get_trip: valid token; get_trip: wrong-trip token is 403, bad tokens are 401; get_bookings: valid token; get_bookings: wrong-trip token is 403, bad tokens are 401; get_last_locations: valid token; get_last_locations: wrong-trip token is 403, bad tokens are 401; get_community_trip: valid token; get_community_trip: wrong-trip token is 403, bad tokens are 401; unknown tool 404, bad input 400, slug and id of the same trip both match; get_community_trip: a held trip is 404; 401 without a token or with a bad token | pass | 62 requests |
| `POST /internal/agent-events` | 3: agent-events: progress step recorded and broadcast to the trip room; agent-events: 403 other request, 404 unknown request, 401 bad token, 400 bad body; 401 without a token or with a bad token | pass | 7 requests |

## Health and auth

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| GET / names the API | `GET /` | pass | 3 ms |
| GET /health reports the database connected | `GET /health` | pass | 1 ms |
| GET /health/deep: mongo ok, AI reachable, redis off, quota listed | `GET /health/deep` | pass | 344 ms |
| login as Aarav with the seeded email and password | `POST /v1/auth/login` | pass | 239 ms |
| login as Ravi with the seeded email and password | `POST /v1/auth/login` | pass | 96 ms |
| login as Kiran with the seeded email and password | `POST /v1/auth/login` | pass | 54 ms |
| login as Priya with the seeded email and password | `POST /v1/auth/login` | pass | 58 ms |
| demo login by phone still works for an existing user, in any phone format | `POST /v1/auth/demo-login` | pass | 192 ms |
| demo login with a bad phone is 400 | `POST /v1/auth/demo-login` | pass | 2 ms |
| demo login no longer creates an unknown phone: 404 USER_NOT_FOUND | `POST /v1/auth/demo-login` | pass | 64 ms |
| GET /v1/me returns the profile with email, age, home city and the onboarding flag | `GET /v1/me` | pass | 161 ms |
| GET /v1/me without a token is 401 | `GET /v1/me` | pass | 1 ms |
| GET /v1/me for a deleted user is 404 USER_NOT_FOUND | `GET /v1/me` | pass | 26 ms |
| x-correlation-id is echoed, and a bad one is replaced | `GET /v1/me` | pass | 289 ms |
| unknown route is 404 NOT_FOUND in the failure envelope | - | pass | 1 ms |

## Accounts and onboarding

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| signup: 201 with a token, the user and onboardingComplete false | `POST /v1/auth/signup` | pass | 89 ms |
| signup: the same email in another case is 409 EMAIL_TAKEN | `POST /v1/auth/signup` | pass | 30 ms |
| signup: the same phone written as "98111 12222" is 409 PHONE_TAKEN | `POST /v1/auth/signup` | pass | 93 ms |
| signup: 400 for a short password, a password without a digit, age 12, a bad email or phone | `POST /v1/auth/signup` | pass | 5 ms |
| login: success with the email in another case and with spaces | `POST /v1/auth/login` | pass | 65 ms |
| login: a wrong password and an unknown email give the same 401 INVALID_CREDENTIALS | `POST /v1/auth/login` | pass | 119 ms |
| login: 5 failures lock the email (429 TOO_MANY_ATTEMPTS even with the right password); other emails are unaffected | `POST /v1/auth/login` | pass | 411 ms |
| onboarding: GET before any answer is empty and not complete | `GET /v1/me/preferences` | pass | 60 ms |
| onboarding: PATCH screen 1 home city, earlier answers kept | `PATCH /v1/me/preferences` | pass | 87 ms |
| onboarding: PATCH screen 2 interests, earlier answers kept | `PATCH /v1/me/preferences` | pass | 65 ms |
| onboarding: PATCH screen 3 getting around, earlier answers kept | `PATCH /v1/me/preferences` | pass | 65 ms |
| onboarding: PATCH screen 4 budget, earlier answers kept | `PATCH /v1/me/preferences` | pass | 69 ms |
| onboarding: PATCH screen 5 pace, earlier answers kept | `PATCH /v1/me/preferences` | pass | 57 ms |
| onboarding: PATCH screen 6 travels with, earlier answers kept | `PATCH /v1/me/preferences` | pass | 62 ms |
| onboarding: PATCH screen 7 food and stay, earlier answers kept | `PATCH /v1/me/preferences` | pass | 57 ms |
| onboarding: invalid values, unknown keys, an unknown city and a preferred/avoid conflict are 400 and change nothing | `PATCH /v1/me/preferences` | pass | 151 ms |
| onboarding: PUT replaces every answer, and PUT back restores them | `PUT /v1/me/preferences` | pass | 195 ms |
| onboarding: complete sets the flag, a repeat keeps the first time; /me and the next login say true | `POST /v1/me/onboarding/complete` | pass | 323 ms |
| onboarding: complete with every question skipped | `POST /v1/me/onboarding/complete` | pass | 151 ms |
| trips: no origin starts from the home city; no home city is 400 on origin | `POST /v1/trips` | pass | 149 ms |
| agent context: every planning run on Aarav's trip carries his preferences and age | - | pass | 1 ms |
| agent context: a clone run carries the cloner's (Kiran's) preferences and age | - | pass | 1 ms |
| get_traveller_preferences: the token's user only; another trip is 403 TOOL_SCOPE_DENIED | `POST /internal/tools/:name` | pass | 234 ms |
| circle members can't read another user's preferences: 404 for any other path, own answers only | `GET /v1/me/preferences` | pass | 102 ms |
| circle join: an invite saved as "98480 12345" matches a member who signed up as +919848012345 | `POST /v1/circle/join` | pass | 400 ms |

## Flow 1 · Plan

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| seeded trip "chennai" is readable by slug | `GET /v1/trips/:id` | pass | 62 ms |
| sockets: Aarav and Priya connect; no token and a bad token are refused | - | pass | 22 ms |
| create trip: 400 for a bad body | `POST /v1/trips` | pass | 1 ms |
| create trip: 401 without a token | `POST /v1/trips` | pass | 1 ms |
| create trip: unknown place is 400 with details.field | `POST /v1/trips` | pass | 3 ms |
| create trip Nizampet → Chennai as Aarav | `POST /v1/trips` | pass | 38 ms |
| GET /v1/trips lists it with role traveller | `GET /v1/trips` | pass | 55 ms |
| GET /v1/trips/:id has points, deadline and kind | `GET /v1/trips/:id` | pass | 29 ms |
| GET /v1/trips/:id: 404 for unknown id and slug | `GET /v1/trips/:id` | pass | 98 ms |
| journey before any is saved is 409 JOURNEY_NOT_READY | `GET /v1/trips/:id/journey` | pass | 28 ms |
| the removed plans and select routes are 404 | - | pass | 3 ms |
| trip:join: owner ok; stranger, unknown trip and bad payload refused | - | pass | 222 ms |
| agent message: 400 bad body, 403 stranger, 404 unknown trip | `POST /v1/agent/messages` | pass | 88 ms |
| agent message is queued (202) and a repeat returns the same execution | `POST /v1/agent/messages` | pass | 138 ms |
| another user reusing the correlation id is 400 | `POST /v1/agent/messages` | pass | 70 ms |
| progress events: running, the build_journey step, completed, then journey.updated and trip.plan.ready | - | pass | 707 ms |
| GET execution: completed with both steps; 404 for others and unknown ids | `GET /v1/agent/executions/:id` | pass | 108 ms |
| the run stored three valid TripPlans (deprecated; read from the database) | - | pass | 62 ms |
| every train, flight and stay in the plans traces back to a tool result | - | pass | 55 ms |
| picker: options/train | `GET /v1/trips/:id/options/:mode` | pass | 86 ms |
| picker: options/flight | `GET /v1/trips/:id/options/:mode` | pass | 149 ms |
| picker: options/bus | `GET /v1/trips/:id/options/:mode` | pass | 26 ms |
| picker: unknown mode is 400 | `GET /v1/trips/:id/options/:mode` | pass | 2 ms |
| the recommended plan is marked selected for the deprecated approval flow (in the database) | - | pass | 74 ms |
| the planner saved journey v1: the interview is a locked event at its time, totals are recomputed, and every train, flight and hotel traces to a tool result | `GET /v1/trips/:id/journey` | pass | 101 ms |
| seeded "chennai" trip is planned too (for later cases) | `POST /v1/agent/messages` | pass | 1308 ms |

## Flow 1b · Voice to trip

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| a message without a tripId makes a draft trip from Aarav’s home city (Hyderabad) | `POST /v1/agent/messages` | pass | 220 ms |
| the run geocodes both events onto the trip and saves a two-event journey that traces to tool results | `GET /v1/trips/:id/journey` | pass | 1874 ms |

## Flow 1c · Change the journey

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| the two-event journey from the voice flow is version 1 with a snack break on a long ride | `GET /v1/trips/:id/journey` | pass | 82 ms |
| alternative on a transport stage: 202, everything up to the previous event stays, and every new stage traces to a tool result | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 1433 ms |
| remove a snack break: the extra goes, totals are recomputed, and no agent runs | `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | pass | 387 ms |
| undo gives v4 = v2, undo again gives v5 = v1, then NOTHING_TO_UNDO | `POST /v1/trips/:id/journey/undo` | pass | 926 ms |
| the versions list is newest first with each reason and changed stage | `GET /v1/trips/:id/journey/versions` | pass | 65 ms |
| locked and unknown stages: 409 STAGE_LOCKED for an event, 404 STAGE_NOT_FOUND for an unknown id | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 339 ms |
| an alternative the agent cannot find fails with the reason over the socket and leaves the version as it was | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 2269 ms |

## Flow 1d · Auto-heal

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| every stage on GET /journey has a status, planned by default | `GET /v1/trips/:id/journey` | pass | 82 ms |
| on_board: 200 on the current version (no new version), stage.status.updated, and the stage is STAGE_LOCKED for replans | `POST /v1/trips/:id/journey/stages/:stageId/status` | pass | 730 ms |
| a delayed check-in with 10 minutes is a running_late signal on the next stage; it is minor: a note on the journey, an alert, no replan | `POST /v1/trips/:id/checkins` | pass | 545 ms |
| dedupe: the same stage and kind within 30 minutes counts once, whatever the source | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 169 ms |
| a simulated big delay on the first train or flight heals: version + 1 (reason auto_heal) with a healSummary and journey.healed | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 2210 ms |
| undo after a heal restores the journey from before it | `POST /v1/trips/:id/journey/undo` | pass | 373 ms |
| a heal that finds no way keeps the version, adds a warning and sends journey.alert heal_failed | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 1959 ms |

## Flow 2 · Book

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| approval: 400 bad body, 404 unknown trip, 409 no plans, 400 unknown plan / unbookable leg | `POST /v1/approvals` | pass | 286 ms |
| approval created (201), repeat with the same key is 200 and the same id | `POST /v1/approvals` | pass | 230 ms |
| GET approval as owner; 404 for others and unknown ids | `GET /v1/approvals/:id` | pass | 131 ms |
| booking before confirm is 409 APPROVAL_NOT_CONFIRMED | `POST /v1/bookings` | pass | 178 ms |
| confirm: 404 for another user, then confirmed with approval.confirmed | `POST /v1/approvals/:id/confirm` | pass | 242 ms |
| an expired approval cannot be confirmed (409 APPROVAL_EXPIRED) | `POST /v1/approvals/:id/confirm` | pass | 251 ms |
| booking: key required, key format, unknown approval, leg not in approval | `POST /v1/bookings` | pass | 210 ms |
| booking with key: 201 handoff, no reference, booking.updated to the traveller | `POST /v1/bookings` | pass | 279 ms |
| booking retry: same key → 200 same id; same key other leg → 422; new key same leg → same id | `POST /v1/bookings` | pass | 921 ms |
| reference: 400 bad format, 404 unknown or not owner | `POST /v1/bookings/:id/reference` | pass | 71 ms |
| reference sets confirmed and sends booking.updated with the reference | `POST /v1/bookings/:id/reference` | pass | 220 ms |
| GET bookings as the traveller has the reference and link | `GET /v1/trips/:id/bookings` | pass | 58 ms |

## Flow 2b · Book journey stages

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| plan: a journey with both events, a train or flight per hop, and an unlocked sightseeing stop after the conference | `POST /v1/agent/messages` | pass | 2704 ms |
| the stage picker lists options for the train stage’s own route and date | `GET /v1/trips/:id/journey/stages/:stageId/options` | pass | 245 ms |
| book the train stage: 201 handoff with the provider link; a retry with the same key is 200 and the same booking | `POST /v1/trips/:id/journey/stages/:stageId/booking` | pass | 647 ms |
| add the PNR: confirmed, the stage shows locked, and alternative and remove are 409 STAGE_LOCKED (booked) | `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | pass | 533 ms |
| a big delay on the booked train heals from the stage after it, and the booked stage comes back unchanged | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 1769 ms |
| remove the sightseeing stop: 202, the replan drops it and keeps the booked stage and fixed events | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 1947 ms |
| the offline bundle has the journey and the booking by stageId | `GET /v1/trips/:id/offline-bundle` | pass | 153 ms |
| publish-draft builds the itinerary from the journey, without the PNR, home area or event venues | `POST /v1/trips/:id/publish-draft` | pass | 276 ms |
| publish the draft | `POST /v1/community/:cid/publish` | pass | 116 ms |

## Flow 3 · Family

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| consents: eight purposes, none granted yet | `GET /v1/consents` | pass | 30 ms |
| consents: 400 for an unknown purpose or a bad body | `PUT /v1/consents/:purpose` | pass | 2 ms |
| location batch without location_tracking consent is 403 CONSENT_REQUIRED | `POST /v1/trips/:id/locations/batch` | pass | 81 ms |
| grant consents (Aarav: tracking + family sharing, Priya: SMS); a repeat keeps grantedAt | `PUT /v1/consents/:purpose` | pass | 427 ms |
| invite: Priya (family, can see location) 201, repeat 200 with the same code | `POST /v1/trips/:id/circle` | pass | 1131 ms |
| invite: Kiran (friend, location not allowed); 400 bad phone; 403 non-owner | `POST /v1/trips/:id/circle` | pass | 167 ms |
| join: wrong phone (Ravi with Priya’s code) is 404; bad format 400; unknown code 404 | `POST /v1/circle/join` | pass | 90 ms |
| join: Priya and Kiran accept; a repeat join is idempotent | `POST /v1/circle/join` | pass | 291 ms |
| circle: Priya reads the journey with the same totals and no handoff links | `GET /v1/trips/:id/journey` | pass | 156 ms |
| remove: self-removal, owner removing a pending invite, 403 and 404 cases | `DELETE /v1/trips/:id/circle/:memberId` | pass | 863 ms |
| circle list as the owner: every member with phone, plus the travellers section | `GET /v1/trips/:id/circle` | pass | 65 ms |
| circle list as family and friend: travellers' phones, own entry, only name and role for others; stranger 403 | `GET /v1/trips/:id/circle` | pass | 249 ms |
| trip:join now works for Priya and Kiran | - | pass | 129 ms |
| batch #1: 3 accepted, too_old / in_future / invalid rejected; location.updated to Aarav and Priya only | `POST /v1/trips/:id/locations/batch` | pass | 882 ms |
| batch #2 (same points): all duplicates, no events | `POST /v1/trips/:id/locations/batch` | pass | 788 ms |
| batch: 403 for a circle member, 400 for an empty batch | `POST /v1/trips/:id/locations/batch` | pass | 158 ms |
| last: owner and allowed family see the point, not stale | `GET /v1/trips/:id/locations/last` | pass | 221 ms |
| last: not-allowed family gets no coordinates; stranger is 403 | `GET /v1/trips/:id/locations/last` | pass | 184 ms |
| trail: owner and allowed family get 3 points oldest first | `GET /v1/trips/:id/locations/trail` | pass | 224 ms |
| trail: 403 not_allowed, 404 non-traveller, 400 from after to | `GET /v1/trips/:id/locations/trail` | pass | 198 ms |
| stale: a 30-minute-old point shows stale with its age (araku, Ravi) | `GET /v1/trips/:id/locations/last` | pass | 283 ms |
| after family_sharing is revoked: last hidden (not_shared), trail 403, no location.updated to family | `GET /v1/trips/:id/locations/last` | pass | 1557 ms |
| bookings as family: no reference and no link | `GET /v1/trips/:id/bookings` | pass | 137 ms |
| offline bundle as owner: ETag, then 304 with If-None-Match | `GET /v1/trips/:id/offline-bundle` | pass | 181 ms |
| offline bundle as family: travellers' phones, no other member's phone, no PNRs, no links, own ETag and 304 | `GET /v1/trips/:id/offline-bundle` | pass | 718 ms |

## Flow 4 · Check-ins, SOS and messages

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| check-in: 400 bad body, too_old, in_future; 403 for family | `POST /v1/trips/:id/checkins` | pass | 356 ms |
| check-in ok: 201, checkin.created to the whole room without coordinates | `POST /v1/trips/:id/checkins` | pass | 805 ms |
| check-in retry: same clientId 200 same id no event; changed content 422 | `POST /v1/trips/:id/checkins` | pass | 855 ms |
| check-ins list: coordinates for owner and allowed family only; limit validated | `GET /v1/trips/:id/checkins` | pass | 425 ms |
| seen: Priya recorded once with her circle name; checkin.seen to travellers only | `POST /v1/trips/:id/checkins/:checkinId/seen` | pass | 1280 ms |
| seen: a traveller is not recorded; 404 unknown check-in; 403 stranger | `POST /v1/trips/:id/checkins/:checkinId/seen` | pass | 393 ms |
| SOS: SMS queued for Priya (sms_alerts) and marked skipped; none for Kiran; no body text in SMS | `POST /v1/trips/:id/checkins` | pass | 566 ms |
| device key: 400 for a bad key; Ed25519 key registered (upsert) | `POST /v1/devices` | pass | 226 ms |
| messages: traveller and family post; acks for duplicates, in_future, expired and invalid | `POST /v1/trips/:id/messages/batch` | pass | 1038 ms |
| relay: good signature accepted once (via relay); bad signature, no key, outsiders rejected | `POST /v1/relay/messages` | pass | 727 ms |
| messages list: oldest first, cursor paging, bad cursor 400, stranger 403 | `GET /v1/trips/:id/messages` | pass | 459 ms |

## Flow 5 · Community

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| publish-draft: 403 family / stranger, 404 unknown, 409 no journey and no plans | `POST /v1/trips/:id/publish-draft` | pass | 238 ms |
| publish-draft builds a redacted draft: no home area, phones, PNRs or names | `POST /v1/trips/:id/publish-draft` | pass | 565 ms |
| draft is hidden from others (404), visible to the author | `GET /v1/community/:cid` | pass | 120 ms |
| patch draft: 404 non-author, 400 visibility on a draft / empty / unknown field | `PATCH /v1/community/:cid` | pass | 63 ms |
| publish with a phone, an email and a link in tips is 422 CONTENT_REJECTED | `POST /v1/community/:cid/publish` | pass | 134 ms |
| publish after clean tips: published, authorDisplay, experience, publishedAt | `POST /v1/community/:cid/publish` | pass | 173 ms |
| patch published: 403 non-author, 422 blocked text, title change bumps version | `PATCH /v1/community/:cid` | pass | 309 ms |
| detail as another user: public view without heldForReview | `GET /v1/community/:cid` | pass | 32 ms |
| search filters: destination, budget, days, transport, group, style, interest, season, experience, q | `GET /v1/community/search` | pass | 701 ms |
| search validation: bad cursor and minDays > maxDays are 400 | `GET /v1/community/search` | pass | 5 ms |
| second community trip from "chennai" (author name hidden); search paging with cursor | `POST /v1/community/:cid/publish` | pass | 463 ms |
| follow twice gives one follower; unfollow twice is idempotent; 404 unknown | `POST /v1/community/:cid/follow` | pass | 309 ms |
| unfollow twice is idempotent; 404 unknown | `DELETE /v1/community/:cid/follow` | pass | 210 ms |
| me/follows lists the followed trip with followedAt | `GET /v1/me/follows` | pass | 162 ms |
| clone: key required, 404 unknown, 400 bad body and unknown origin | `POST /v1/community/:cid/clone` | pass | 106 ms |
| clone with retry: 202, same trip and execution on repeat, one clone counted, key reuse 422 | `POST /v1/community/:cid/clone` | pass | 644 ms |
| cloned trip: owned by the cloner, attributed, given an arrival anchor, and planned with the source itinerary | `POST /v1/community/:cid/clone` | pass | 864 ms |
| report: 400 own trip and short reason; one report per user | `POST /v1/community/:cid/report` | pass | 382 ms |
| third reporter hides it: gone from search and detail, author sees held, publish 409 | `POST /v1/community/:cid/report` | pass | 347 ms |

## Agent tools

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| search_transport: valid token | `POST /internal/tools/:name` | pass | 70 ms |
| search_transport: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 216 ms |
| search_stays: valid token | `POST /internal/tools/:name` | pass | 66 ms |
| search_stays: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 202 ms |
| estimate_commute: valid token | `POST /internal/tools/:name` | pass | 63 ms |
| estimate_commute: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 295 ms |
| get_booking_status: valid token | `POST /internal/tools/:name` | pass | 113 ms |
| get_booking_status: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 534 ms |
| get_trip: valid token | `POST /internal/tools/:name` | pass | 94 ms |
| get_trip: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 231 ms |
| get_bookings: valid token | `POST /internal/tools/:name` | pass | 105 ms |
| get_bookings: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 197 ms |
| get_last_locations: valid token | `POST /internal/tools/:name` | pass | 137 ms |
| get_last_locations: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 171 ms |
| get_community_trip: valid token | `POST /internal/tools/:name` | pass | 55 ms |
| get_community_trip: wrong-trip token is 403, bad tokens are 401 | `POST /internal/tools/:name` | pass | 278 ms |
| unknown tool 404, bad input 400, slug and id of the same trip both match | `POST /internal/tools/:name` | pass | 343 ms |
| get_community_trip: a held trip is 404 | `POST /internal/tools/:name` | pass | 59 ms |
| tool calls are audited without phones or tokens | - | pass | 42 ms |
| agent-events: progress step recorded and broadcast to the trip room | `POST /internal/agent-events` | pass | 756 ms |
| agent-events: 403 other request, 404 unknown request, 401 bad token, 400 bad body | `POST /internal/agent-events` | pass | 34 ms |

## Sockets

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| trip:join: owner, family and friend joined; stranger refused | - | pass | 214 ms |
| agent.execution.updated and trip.plan.ready reach the whole room only | - | pass | 2761 ms |
| approval.confirmed reaches the whole room only | - | pass | 1002 ms |
| booking.updated (handoff): travellers get reference null, circle members get no reference field | - | pass | 933 ms |
| booking.updated (confirmed): reference only to travellers | - | pass | 1044 ms |
| location.updated: owner + allowed family with consent; not the friend without canSeeLocation; not after revoke | - | pass | 1863 ms |
| checkin.created reaches the whole room, never with coordinates | - | pass | 1397 ms |
| checkin.seen goes to travellers only | - | pass | 952 ms |
| message.created reaches the whole room for direct and relayed messages | - | pass | 1732 ms |
| no event about this trip reached the stranger during the whole run | - | pass | 0 ms |

## Access sweeps

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| 401 without a token or with a bad token | `GET /v1/me` | pass | 3 ms |
| 401 without a token or with a bad token | `GET /v1/me/preferences` | pass | 4 ms |
| 401 without a token or with a bad token | `PATCH /v1/me/preferences` | pass | 3 ms |
| 401 without a token or with a bad token | `PUT /v1/me/preferences` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/me/onboarding/complete` | pass | 3 ms |
| 401 without a token or with a bad token | `POST /v1/trips` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips` | pass | 4 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/journey` | pass | 3 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/journey/versions` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/stages/:stageId/status` | pass | 4 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 4 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 2 ms |
| 401 without a token or with a bad token | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 3 ms |
| 401 without a token or with a bad token | `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | pass | 3 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/undo` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/journey/stages/:stageId/options` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/options/:mode` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/agent/messages` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/agent/executions/:id` | pass | 1 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/stages/:stageId/booking` | pass | 1 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | pass | 1 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/bookings` | pass | 1 ms |
| 401 without a token or with a bad token | `POST /v1/approvals` | pass | 1 ms |
| 401 without a token or with a bad token | `POST /v1/approvals/:id/confirm` | pass | 1 ms |
| 401 without a token or with a bad token | `GET /v1/approvals/:id` | pass | 1 ms |
| 401 without a token or with a bad token | `POST /v1/bookings` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/bookings/:id/reference` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/consents` | pass | 3 ms |
| 401 without a token or with a bad token | `PUT /v1/consents/:purpose` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/devices` | pass | 3 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/circle` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/circle/join` | pass | 3 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/circle` | pass | 3 ms |
| 401 without a token or with a bad token | `DELETE /v1/trips/:id/circle/:memberId` | pass | 3 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/locations/batch` | pass | 3 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/locations/last` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/locations/trail` | pass | 5 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/checkins` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/checkins` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/checkins/:checkinId/seen` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/messages/batch` | pass | 3 ms |
| 401 without a token or with a bad token | `POST /v1/relay/messages` | pass | 4 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/messages` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/trips/:id/offline-bundle` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/trips/:id/publish-draft` | pass | 4 ms |
| 401 without a token or with a bad token | `GET /v1/community/search` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/community/:cid` | pass | 4 ms |
| 401 without a token or with a bad token | `PATCH /v1/community/:cid` | pass | 4 ms |
| 401 without a token or with a bad token | `POST /v1/community/:cid/publish` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/community/:cid/follow` | pass | 1 ms |
| 401 without a token or with a bad token | `DELETE /v1/community/:cid/follow` | pass | 2 ms |
| 401 without a token or with a bad token | `GET /v1/me/follows` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /v1/community/:cid/clone` | pass | 5 ms |
| 401 without a token or with a bad token | `POST /v1/community/:cid/report` | pass | 4 ms |
| 401 without a token or with a bad token | `POST /v1/voice/transcribe` | pass | 2 ms |
| 401 without a token or with a bad token | `POST /internal/tools/:name` | pass | 110 ms |
| 401 without a token or with a bad token | `POST /internal/agent-events` | pass | 3 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `GET /v1/trips/:id/options/:mode` | pass | 58 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 74 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 66 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | pass | 62 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/undo` | pass | 73 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/stages/:stageId/status` | pass | 70 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 62 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/stages/:stageId/booking` | pass | 99 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | pass | 67 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `GET /v1/trips/:id/journey/stages/:stageId/options` | pass | 65 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/circle` | pass | 37 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `DELETE /v1/trips/:id/circle/:memberId` | pass | 58 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/locations/batch` | pass | 67 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/checkins` | pass | 60 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/trips/:id/publish-draft` | pass | 61 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `PATCH /v1/community/:cid` | pass | 55 ms |
| 403 NOT_TRIP_OWNER for a circle member (Priya) | `POST /v1/community/:cid/publish` | pass | 28 ms |
| 403 for a circle member on agent messages and approvals | `POST /v1/agent/messages` | pass | 124 ms |
| a circle member gets 404 on the traveller's approval and booking ids (documented) | `POST /v1/bookings` | pass | 123 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id` | pass | 68 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id` | pass | 113 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/journey` | pass | 69 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/journey` | pass | 63 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/journey/versions` | pass | 66 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/journey/versions` | pass | 67 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/stages/:stageId/status` | pass | 102 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/stages/:stageId/status` | pass | 113 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 62 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/simulate-disruption` | pass | 80 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 61 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/stages/:stageId/alternative` | pass | 135 ms |
| 403 for a stranger (Ravi) | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 53 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `DELETE /v1/trips/:id/journey/stages/:stageId` | pass | 73 ms |
| 403 for a stranger (Ravi) | `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | pass | 57 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `DELETE /v1/trips/:id/journey/stages/:stageId/extras/:extraId` | pass | 54 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/undo` | pass | 72 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/undo` | pass | 59 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/journey/stages/:stageId/options` | pass | 79 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/journey/stages/:stageId/options` | pass | 62 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/options/:mode` | pass | 56 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/options/:mode` | pass | 57 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/stages/:stageId/booking` | pass | 89 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/stages/:stageId/booking` | pass | 67 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | pass | 64 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/journey/stages/:stageId/booking/reference` | pass | 68 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/bookings` | pass | 63 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/bookings` | pass | 62 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/circle` | pass | 44 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/circle` | pass | 61 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/circle` | pass | 62 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/circle` | pass | 77 ms |
| 403 for a stranger (Ravi) | `DELETE /v1/trips/:id/circle/:memberId` | pass | 58 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `DELETE /v1/trips/:id/circle/:memberId` | pass | 80 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/locations/batch` | pass | 53 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/locations/batch` | pass | 78 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/locations/last` | pass | 59 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/locations/last` | pass | 57 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/locations/trail` | pass | 54 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/locations/trail` | pass | 67 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/checkins` | pass | 63 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/checkins` | pass | 54 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/checkins` | pass | 64 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/checkins` | pass | 63 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/checkins/:checkinId/seen` | pass | 70 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/checkins/:checkinId/seen` | pass | 158 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/messages/batch` | pass | 101 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/messages/batch` | pass | 111 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/messages` | pass | 69 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/messages` | pass | 63 ms |
| 403 for a stranger (Ravi) | `GET /v1/trips/:id/offline-bundle` | pass | 63 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `GET /v1/trips/:id/offline-bundle` | pass | 81 ms |
| 403 for a stranger (Ravi) | `POST /v1/trips/:id/publish-draft` | pass | 60 ms |
| 404 TRIP_NOT_FOUND for unknown trip ids | `POST /v1/trips/:id/publish-draft` | pass | 68 ms |
| 403 for a stranger on agent messages | `POST /v1/agent/messages` | pass | 66 ms |

## Requirements

| Case | Route | Result | Notes |
| --- | --- | --- | --- |
| every response uses the success or failure envelope (744 responses) | - | pass | 0 ms |
| money is whole rupees everywhere (484 amounts checked) | - | pass | 0 ms |
| no PNRs to family, friends or strangers; travellers' phones only in the circle list and offline bundle; no circle member sees another member's phone | - | pass | 0 ms |
| no password, hash, email, age or preferences outside the user's own /v1/me and auth responses (744 responses) | - | pass | 0 ms |
| passwords are stored only as salted scrypt hashes, and the API log never carries a password, hash or email | - | pass | 40 ms |
| no invented travel data: every train, flight and stay leg traces to a tool result (24 legs) | - | pass | 0 ms |
| no booking is confirmed without a user-entered reference | - | pass | 21 ms |
| SMS is never claimed as sent without Twilio | - | pass | 38 ms |
| live API calls stay within budget | - | pass | 0 ms |
| the provider fixtures hold no API keys and no contact email | - | pass | 8 ms |
| replay makes no provider HTTP requests at all (Nominatim, OSRM, RailRadar, SerpApi) | - | pass | 0 ms |

## Live API calls

| Provider | Used | Budget | Tavira quota before | Tavira quota after |
| --- | --- | --- | --- | --- |
| serpapi | 0 | 0 | 59 | 59 |
| railradar | 0 | 0 | 63 | 63 |

0 live cache entries were copied in. New cache entries written during the run (live fetches, including free providers): none.

## Needs a decision

- The e2e run raises AUTH_IP_LIMIT_PER_MIN to 1000 so its own logins are not throttled; the 20 per IP per minute limit and the 15-minute reset are covered by unit tests (signup-login.test.ts).
- An alternative for 90031 Test Mail Express was found in this mode, so the failed-replan check was not exercised end to end.
- A 90 min delay on 90030 Test Superfast Express still fit this journey's buffer, so the case used 345 min.
- The picker for 90031 Test Mail Express came back empty in this mode (Options for this stage can't be looked up right now: Could not find a town at Hyderabad Central).
- No heal around the booked 90031 Test Mail Express was found in this mode (AI_SERVICE_FAILED: AI service reported the run as failed: No train or flight still gets you to Bangalore in time for Interview.); the booked stage was kept and the failed-heal note added.

Logs from the API, fake AI and seed are in `logs/e2e/` (not committed).
