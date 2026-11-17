# Tavira app: context for AI coding agents

Read this whole file before changing anything. Then read `README.md`, `src/api/types.ts`, `src/api/client.ts`, `src/api/socket.ts`, `src/store/journey.ts` and `src/theme.ts`. The backend's own docs are the contract: `../backend/docs/API.md` (read "For the app team") and `../backend/docs/EVENTS.md`.

## What this is

Tavira is an agentic, door-to-door travel planner mobile app built for a 3-day hackathon by an 8-person team. The user speaks or types a whole trip once ("Visa interview in Chennai Thursday 10 AM, travelling alone"). An AI agent on the backend plans one journey covering every stage from the front door to the destination: cabs, trains, flights, stays, sightseeing stops and the trip's fixed events. The traveller can change or remove stages, book trains, flights and stays, mark stages on board, and the backend re-plans by itself around delays (auto-heal). Family members follow the trip read-only.

This repo is the **mobile app only**. Other teammates build the backend and the AI agents. People working in this repo do frontend work only: never write, plan or change backend code, and never ask for backend changes in code. If the app needs data the contract doesn't have, stop and say so, because the backend team has to agree first.

**No mock travel data.** Every trip, journey, booking, person and price on screen comes from the backend. The only static content is the Explore directory (`app/explore.tsx`, `DestinationDetailModal`, `src/data/destinations.ts`), which is left exactly as it is on purpose, and the destination recommendations on Home that reuse it.

## Stack (exact versions matter)

- Expo **SDK 58** (`expo ~58.0.23`), React Native **0.88.1**, React **19.3.0**, react-dom 19.3.0, TypeScript ~5.9 in strict mode
- expo-router ~58.0.30 (file-based routing in `app/`)
- zustand 5 for state, socket.io-client 4.8 for realtime updates
- react-native-svg for every icon and illustration (inline SVG strings through `SvgXml`)
- Fonts: Bricolage Grotesque (display) and Manrope (body), from `@expo-google-fonts`
- Runs in **Expo Go** (latest version, SDK 58). No development build, so no custom native modules.
- No UI kit. Don't add one.

SDK 58 gotchas:
- Tabs come from `expo-router/js-tabs`, not `expo-router` (that export is deprecated). A custom `tabBar` receives `{ state, descriptors, emitter, navigateToTab, insets }`. There is no `navigation` prop. To change tabs, call `emitter.emit({ type: 'tabPress', target, canPreventDefault: true })` and then `navigateToTab(route.key)`. `@react-navigation/*` is not a dependency.
- `react`, `react-dom`, `react-native` and `react-native-svg` are pinned to exact versions. Add Expo packages with `npx expo install <pkg>` so versions match SDK 58. Never use `npm install --force`.
- New Architecture and edge-to-edge are always on, so `app.json` doesn't set them.

## Commands

```
npm install
npx expo start          # scan the QR code with Expo Go; phone and laptop on the same Wi-Fi
npx expo start --tunnel # if the phone can't reach the laptop
npx expo start -c       # clear the cache after dependency or env changes
npm run typecheck       # must pass after every change
```

## Environment

`.env` (copy `.env.example`):

| Variable | Effect |
|---|---|
| `EXPO_PUBLIC_API_URL=http://<laptop LAN IP>:3000` | Required. Use the LAN IP, never `localhost`, on a phone. Without it, sign-in and planning show that the server isn't set up. |

There is no demo mode. A failed call shows its error with Try again. The one saved-data fallback is the journey's offline bundle (see "Offline journey").


## Backend contract (fixed; do not change)

- Types the app reads are in `src/api/types.ts`, copied from the backend's zod contracts (`backend/src/shared/contracts/`). Don't invent fields.
- **All money is integer rupees.** Format it only with `formatINR` from `src/theme.ts` (Indian grouping: ₹1,23,456; `null` shows `₹ —`).
- Every response is wrapped (`{ requestId, status, data | code, message, details }`); `src/api/client.ts` unwraps it and throws `ApiError(code, message, status, details)`.
- Event `tripId`s are the trip's slug when it has one, else its id. `src/store/journey.ts` keeps aliases per trip so both match.

Endpoints the app uses (all in `api.*`):

| Area | Calls |
|---|---|
| Auth, profile | `signup`, `login`, `me`, preferences, onboarding complete |
| Trips | `GET /v1/trips` (own and followed, `role`) |
| Journey | `GET …/journey`; `POST …/stages/:stageId/alternative { hint? }` (202, executionId); `DELETE …/stages/:stageId` (202); `DELETE …/stages/:stageId/extras/:extraId` (new Journey); `POST …/journey/undo` (new Journey); `POST …/stages/:stageId/status { on_board \| done \| took_other }`; `POST …/journey/simulate-disruption` (DEMO_TOOLS=1 only); `GET …/stages/:stageId/options` (picker) |
| Offline | `GET /v1/trips/:id/offline-bundle` (journey + `bookingsByStage`), saved per trip on the phone |
| Bookings | `POST …/stages/:stageId/booking` (Idempotency-Key, kept until a non-network answer) → open `handoffUrl`; `POST …/booking/reference { reference }`; `GET /v1/trips/:id/bookings` (circle members get `{ stageId, kind, title, status }`) |
| Agent | `POST /v1/agent/messages`, `GET /v1/agent/executions/:id`, `POST /v1/voice/transcribe` |
| Circle, live | `GET/POST /v1/trips/:id/circle`, `POST /v1/circle/join`, `DELETE …/circle/:memberId`, `PUT /v1/consents/location_tracking`, `POST …/locations/batch`, `GET …/locations/last`, check-ins (SOS) |
| Home city | `PATCH /v1/me/preferences { homeCity }` → `HomeCity { name, city, label, resolvedFrom? }`; failure `details.suggestions` |
| Community | `GET /v1/community/search`, `GET /v1/community/:cid`, follow/unfollow, `GET /v1/me/follows`, `POST …/clone` (Idempotency-Key), `POST /v1/trips/:id/publish-draft`, `PATCH /v1/community/:cid`, `POST …/publish` |

Never call the deprecated routes (`/v1/approvals…`, `POST /v1/bookings`, `/v1/trips/:id/plans`, `GET /v1/trips/:id/options/:mode`).

Socket.IO (`src/api/socket.ts`, listeners in `src/hooks/useJourneyEvents.ts`, mounted once in `app/_layout.tsx`): `agent.execution.updated`, `journey.updated` (refetch), `journey.healed` (heal banner with Undo), `journey.alert` (user room: `delay_minor`, `healed`, `heal_failed`), `stage.status.updated`, `booking.updated` (refetch bookings), plus the live events in `useLiveSync`. Screens call `joinTrip(tripId)` through `useTripJourney`.


## Code map

```
app/
  _layout.tsx                fonts, stack, OfflineBanner, SosAlert, useLiveSync + useJourneyEvents
  (tabs)/index.tsx           Home: Ask AI, trip card (HomeTripCard), destination search and recommendations
  (tabs)/trips.tsx           Trips tab: own and followed trips (TripList)
  (tabs)/live.tsx            Live: trip picker, current stage status, real circle (travellers' last location, members' invite status), join by code, invite, SOS
  (tabs)/community.tsx       Shared trips (search + filters) and Discussions (empty state)
  journey/[tripId].tsx       The journey: timeline, stage actions, heal banner, bookings, undo, share, read aloud
  family-journey.tsx         Read-only circle view of a followed trip (also the traveller's "what your circle sees")
  pick/[mode].tsx            Change train/flight: GET …/stages/:stageId/options, then an alternative naming the pick
  community/[cid].tsx        Shared trip detail, Follow/Unfollow, Use this trip (clone form)
  publish/[tripId].tsx       Publish a trip: draft → edit title and tips → publish
  speak.tsx                  voice/text request → live progress → journey; also follows a clone run (?executionId)
  plans.tsx                  The same trip list as the Trips tab (Explore links here)
  explore.tsx                Static destination directory (leave its look as is; Plan buttons open Speak prefilled)
  profile.tsx, wallet.tsx    Profile (real travel map, circle, preferences, dev toggle) and the local document wallet
src/
  api/                       client (api.*), socket, response types
  store/journey.ts           per-trip journey, bookings by stage, heal/alert notice, pending run, changed stages
  store/family.ts            trips list, selected trip, circle
  store/devTools.ts          "Simulate delay" toggle (long-press App Settings on Profile)
  store/healLocation.ts      Profile toggle for trip-day location (persisted, default on)
  store/liveSync.ts          consents, queued location points and check-ins, last locations, SOS
  hooks/useTripJourney.ts    join the trip room, load journey + bookings + offline bundle; switches to the saved bundle when offline
  hooks/useOnline.ts         NetInfo offline check (also used by OfflineBanner)
  hooks/useHealLocationSignals.ts  trip-day location points while the journey screen is open
  hooks/useStageHandlers.ts  stage callbacks for the timeline
  lib/journeyActions.ts      every journey/booking call with store updates and friendly errors
  lib/journeyStages.ts       bookable / changeable / boardable rules
  lib/runFailure.ts          user-facing failure text (runs, replans, STAGE_LOCKED reasons, JOURNEY_BUSY)
  lib/offlineBundle.ts       fetch + save + read the offline bundle (AsyncStorage, one per account and trip; cleared on sign-out)
  lib/healLocation.ts        trip-day check, permission explanation, consent, one location point
  lib/homeCity.ts            save a home city, "Delhi → New Delhi" text, suggestion parsing
  lib/stageNow.ts            the on-board / current / next stage for the Live tab
  components/journey/        JourneyTimeline, StageRow, StageBooking, StageChips, HealBanner, AlternativeSheet, CircleJourneyLink, OfflineLabel
  components/live/           TripStatusCard, CircleList
  components/HomeCity*       HomeCityStatus (resolved line or suggestion chips), HomeCityEditor (Profile)
  components/community/      TripSummaryCard
  components/TravelMapCard   points from each own trip's journey stages
```

## Journey rules the UI follows

- Book (↗) only on train/flight transport stages and stays with an `amount`. Never on buses, commutes or events.
- Find alternative and Remove only when `canChange`: not a fixed event (`event.kind !== 'sightseeing'`), not booked, not `on_board`/`done`, and not locked (sightseeing stops are never locked).
- Booked stages show a lock; the circle view shows booking status only (no PNR, no links) and no Undo.
- "I'm on this train/flight" shows on the next planned train/flight; "I took a different …" sets `took_other` and opens Find alternative.
- A replan shows "Finding an alternative…" until its run completes (then `journey.updated`) or fails (friendly reason; the journey is unchanged). A 120 s silence clears it.
- Changed stages glow for a few seconds after any new version.



## Offline journey

- The offline bundle is fetched when a journey (or the family view) opens and on every `journey.updated` / `booking.updated`, and replaces the saved copy for that trip.
- When NetInfo says offline, or a journey load fails with `NETWORK`, the screen shows the saved bundle with "Offline, last updated hh:mm". Find alternative, Remove, Book, reference Save, Undo, status buttons, Share and Change this trip are dimmed and toast "Needs internet". Coming back online reloads and drops the label.
- The family view works the same way and shows booking status only. The traveller sees their own PNRs (travellers' bundles carry `reference`).
- The trip list itself is not saved: after a cold start with no network, the Trips tab can't list trips.

## Live location sharing

The trip owner's "Share my live location with my circle" switch (Live tab and Profile, `components/LiveSharingToggle`) is the trip's server setting (`GET/PUT /v1/trips/:id/location-sharing`, `store/sharing.ts`); there is no local flag. Turning it on explains "Your circle sees where you are during this trip" and asks for foreground location; denied keeps it off with an Open Settings button. While on, `hooks/useTripLocation` posts the latest point (`POST …/location-sharing/point`) every 90 s while the Live or Journey screen is focused and the app is active; it stops in the background and off-screen. Turning it off clears the point on the server. The same watcher feeds auto-heal (`/locations/batch`) on trip days, so there is one GPS reading, never two intervals. Family see the point on the Live map ("updated N min ago", "last seen hh:mm" after 30 min) and update from `location.updated` (`source: 'sharing'`; `enabled: false` removes the marker). The circle list refetches on focus and on `circle.updated`.

## Location for auto-heal

- Only on the traveller's journey screen, only when the journey has a stage today, only while the app is in the foreground. Never in the background.
- First an Alert explains "So Tavira can fix your plan if you miss a connection", then the OS foreground prompt. Granted: `PUT /v1/consents/location_tracking { granted: true }`, then one point on open and one every 4 minutes through the live store queue (`POST …/locations/batch`). The backend's heal watcher turns points into `location` signals.
- Denied (or "Not now"): the Profile toggle turns off and nothing is sent. Turning it on in Profile asks again (or points to Settings). Turning it off revokes the consent.
- The Live tab map shows your own dot only if permission is already granted; it never prompts.

## Home city

Onboarding, Profile (Change) and Speak's inline field all save through `lib/homeCity.ts`. After saving they show "Home city: Delhi → New Delhi" when `resolvedFrom` is set. A `VALIDATION_FAILED` with `details.suggestions` shows the suggestions as chips; tapping one saves it.

## Which trip, and its name

`useFamilyStore.load` also fetches each trip's journey into `plans` (`lib/tripPick.ts`): dates, whether a stage is today, the destination, or `{ ready: false }` for a draft with no journey (`JOURNEY_NOT_READY`, e.g. left by a failed run). Live and Home pick the trip with a stage today, else the next upcoming journey, never a draft. Drafts are hidden on Live and Home and listed last on Trips as "Draft, not planned". A trip with no real title ("New trip") is shown as "<destination> · <start date>", e.g. "Bengaluru · 16 Nov". Avatar initials use letters only (fallback: the email's first letter). Tab screens pad their bottom with `tabBarSpace(insets.bottom)` from `TabBar`. The Live map waits 5 s for a location (no wait when permission is off), then shows the journey's stage points and route, else "No location shared yet".

## Answering Tavira's question (needs_input)

A run that ends `awaiting_input` has a `question`. The backend keeps no conversation: the answer goes as a new `POST /v1/agent/messages` on the same `tripId`, and the agent sees only that message. So Speak sends the original request plus every question and answer so far (`lib/agentReply.ts`: "Tavira asked: … / My answer: …", within 2000 chars, oldest answers dropped first). "You asked" keeps the original request, with each "Tavira asked" / "You answered" below it. Try again resends the same composed message.

## Rules for writing code here

- TypeScript strict. `npm run typecheck` must pass after every change.
- No code comments. Small files, one job each. Prefer full-file rewrites to scattered edits.
- Use the existing components and theme tokens. No hard-coded new colours unless they match Figma; no new fonts; no UI kit.
- Money: integer rupees everywhere; display only through `formatINR`.
- Don't invent fields on contract types, and never add mock trips, people, prices or text. Empty data gets an empty state.
- A backend call must never leave a screen stuck: show a spinner while loading, and the error with Try again on failure.
- If a screen can have null data, render through a small wrapper and put the real view in a child component, so hooks never run conditionally (see `journey/[tripId].tsx`).
- Accessibility: buttons get `accessibilityRole` and labels; tabs and chips set `accessibilityState.selected`.
- Before finishing, also check that the Android bundle builds: `npx expo export --platform android`.

## Design

Figma: https://www.figma.com/design/qqy44t6Ordm2gYeHY91rRb/Tavira-App-Screens. Match it when building or changing screens. Frames: Tab bar, Home, Speak your trip, Plans · Recommended / Budget / Comfort, Pick a train, Pick a flight, Last-minute bus, Approve booking, Itinerary, Offline tracking, Community. All frames are 390 × 844 (the Plans frames are taller, for scrolling).

The design is dark teal with cream cards and marigold accents:
- `bg #0E2A2F`, `surface #16393F`, `surface2 #1D4A50`, `line #2A5A60`
- `cream #F6EFE3` (light cards and sheets), `sand #EADFCB`, `ink #10282C` (text on cream and dark inner cards)
- `marigold #F4B23E` (primary action), `coral #FF8B72` (urgent, errors, SOS), `mint #7ED8B9` (confirmed, OK)
- Text through `<T w="d7|d8|b4…" size color upper>`. `d*` is Bricolage Grotesque for display, `b*` is Manrope for body.
- Radii: 12 / 18 / 22 / 28, plus pills. The tab bar is a floating cream pill 16 px from the edges.
- Leg state tags: Estimate, Quote, Optional, Confirmed, Not booked, Pay at gate (`StateTag`).

Screens that aren't in Figma and were designed in the same style: Speak's progress list (`AgentProgress`), the journey timeline and its banners, the find-alternative sheet, the community trip detail and the publish screen.

## Open contract questions (frontend can't decide these)

1. `GET /v1/trips` has no end date or journey summary, so the Trips list shows only title and start date; Home loads one journey for its card.
2. There is no per-stage delay value in the journey; delays reach the app only as `journey.alert` text and warnings.


## Known gaps and next tasks

- Circle members (family, friends) have no location: `GET /locations/last` covers travellers only, and there is no route for a member to share theirs. The Live tab shows members with their invite status only.
- The wallet is a local document list on the phone; it starts empty.
- Profile's packing checklist is local and starts with fixed example items.
- The trip list isn't saved for offline use (see "Offline journey").
