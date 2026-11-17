# Integration report (branch `integration`)

What runs end to end today across `backend/` (port 3000), `agents/` (port 4000) and `frontend/` (Expo Go), what is still demo data, the open issues, and how to test it on a phone.

## How it was checked

There was no phone in this session, so the screens themselves were not tapped through. Every flow below was run against the real, running services. Each check went through the app's own code (API client, stores, the mapping and family/live helpers), run under Node with three phone-only modules swapped out (uuid generation, secure storage and disk storage), plus a typecheck and an Android bundle build for each module. Throwaway accounts were deleted after each check.

## Works end to end

| Flow | Status |
| --- | --- |
| Sign up (name, age, email, phone, password) → home city + 7 questions → home | Each answer is saved with `PATCH /v1/me/preferences`, then `POST /v1/me/onboarding/complete`. Nothing is pre-selected. |
| Log out / log in | The token is kept in `expo-secure-store`. Logging back in goes straight to home with your answers loaded. A 401 signs you out. |
| Aarav login (`aarav@tavira.demo`) | Works. Onboarding is already complete, so it goes to home. |
| Profile | Name, email, phone and age from `/v1/me`. The 7 answers and home city from `/v1/me/preferences`. Retake re-runs the questions with your answers pre-filled. |
| Money | `formatINR` takes integer rupees. |
| Family circle | Invite from a contact (8-character code, SMS text). Join with a code. List, remove and leave. The traveller sees pending codes, from `GET …/circle`. |
| Location sharing | Two consent switches. GPS readings are queued (saved on the phone, kept per account) and sent in batches of up to 500. "Last shared X min ago". |
| Family view | "Last seen X min ago" (amber when stale), "hasn't turned on location sharing", real map pins and the trail. |
| Check-ins | I'm OK / Delayed / Check In, queued offline. "Seen by <name>". Family taps mark them seen. |
| SOS | A `sos` check-in (queued offline, and sent when that same account signs in again), plus Call 112. When offline, the SMS composer opens with a location link. Family members get a full-screen alert. |
| Sockets | `location.updated`, `checkin.created`, `checkin.seen` and `message.created`, for your own and followed trips. |
| Planning, backend → agents | `POST /v1/agent/messages` → agents `/v1/run` → our tools → saved journey. One live run, in module 1, with the sample's message: `completed` in 19 s, 8 stages, ₹24,300 per person. That journey is still saved on Aarav's trip `6af826ef04f8d6234714e0a6` and was reused in the final run. |

Paid API quota used across all modules: SerpApi 3 calls (52 → 55 of 240) and RailRadar 4 calls (52 → 56 of 95), all from that single planning run.

## Still on demo data

- **Planning screens** (`speak.tsx`, `plans.tsx`, `pick/[mode].tsx`, `approve.tsx`):
  - They call `GET /trips/:id/plans` and `POST …/plans/:id/select`, which the backend no longer has, and fall back to the demo Chennai and Araku trips.
  - They don't read the saved journey (`GET /v1/trips/:id/journey`).
  - The socket listens for `trip.plan.ready`, not `journey.updated`.
  - `speak.tsx` has a canned "Rajesh … Konkan Kanya Express … 68 km/h … battery 82%" reply.
- **Home:** the "Upcoming Trip · Goa Coastal & Heritage" card header and destination suggestions are demo data. The trip row now shows your real trip title.
- **Live tab, journey half:** the Goa legs, ticket card, directions and itinerary schedule are demo data. Sharing, check-ins and SOS are real.
- **Community** (`store/community.ts`), **wallet** (`store/wallet.ts`, tickets for "Arjun Sharma"), **explore**, **travel map**, and the local reminders (`lib/notifications.ts`).

## Open issues

1. **The agents planner is hard-coded to the sample route**: the 14 Nov train date, train and flight regexes, station coordinates, `to: 'Mumbai'`, a 2-event limit, and a 3.5 s Groq timeout. Other messages fail the run, now with a clear reason instead of made-up data. The list for the AI team is in `agents/INTEGRATION-CHANGES.md`.
2. The planning screens aren't wired to the journey API (see above).
3. Location is only recorded while the app is open. There is no background task.
4. Twilio isn't configured, so the backend's SOS and need-help SMS to the circle are skipped (`sms_not_configured`). The phone's own SMS composer, used when offline, still works.
5. The agents `Dockerfile` can't build since the shared contracts are imported from `backend/`; see `agents/INTEGRATION-CHANGES.md`.
6. The agents test suite has 10 failures that existed before this work. The full run crashes a vitest worker on Node 26.
7. **Rotate the Google Maps API key** that was hard-coded in the agents tests. It was replaced with a fake one before the first commit.
8. Messages are received over the socket, but the only UI is a "Latest message" line. There is no compose screen.
9. Queued points and check-ins are kept per account on one phone. They don't move to another phone.
10. `EXPO_PUBLIC_API_URL` is built into the bundle. When the laptop's address changes, update `frontend/.env` and restart Expo with `--clear`. This happened during this run: 10.250.1.16 → 192.168.29.131.

## Test it on your phone

**Before you start**
- The phone and the laptop are on the same Wi-Fi.
- The phone has Expo Go for SDK 58.
- The macOS firewall allows incoming connections for `node`.

1. Find the laptop's address: `ipconfig getifaddr en0`. Today it is `192.168.29.131`.
2. Set these values. Only the URLs and ports are shown; keep your existing secrets.
   - `backend/.env`:
     - `PORT=3000`
     - `PUBLIC_BASE_URL=http://localhost:3000`
     - `AI_SERVICE_URL=http://127.0.0.1:4000/v1`
     - plus the existing `MONGODB_URL`, `JWT_SECRET`, `AI_TOOL_SECRET`, `SERPAPI_KEY`, `RAILRADAR_API_KEY`, `OSM_CONTACT_EMAIL` and `SEED_DEMO_PASSWORD`
   - `agents/.env`:
     - `APP_PORT=4000`
     - `CLAUDE_AUTH_TOKEN` empty
     - `ENABLE_LOCAL_TOOL_SERVER` unset or `0`
     - plus the existing `GROQ_API_KEY`
   - `frontend/.env`:
     - `EXPO_PUBLIC_API_URL=http://<laptop IP>:3000`
     - `EXPO_PUBLIC_NO_FALLBACK=0`
3. Start the services, one terminal each:
   ```bash
   cd backend  && npm ci && npm run dev                 # 3000
   cd agents   && npm ci && npm run dev                 # 4000 (needs backend/node_modules first)
   cd frontend && npm ci && npx expo start --lan --clear
   ```
   Then scan the QR code with Expo Go. The address is `exp://<laptop IP>:8081`.
4. **Accounts**
   - **New account:** sign up on the phone with your own email and a real mobile number.
   - **Aarav:** `aarav@tavira.demo`, with the password in `SEED_DEMO_PASSWORD` in `backend/.env`. Phone `+919900000001`.
   - **Second person for the circle:** `ravi@tavira.demo` (phone `+919900000002`), same password. `kiran@tavira.demo` (`+919900000003`) and `priya@tavira.demo` (`+919900000004`) also work.
5. **Walkthrough**
   1. Sign up → type a home city → answer or skip the questions → home. Log out from the profile, log in again → straight to home.
   2. You need a trip before you can invite family. Send one planning message as Aarav, or use Aarav's existing trips. A planning message spends paid quota, and only the sample message plans correctly (open issue 1).
   3. As Aarav: Live tab → Your Group → "+ Add Member" → pick a contact with Ravi's number (`+919900000002`) → note the code.
   4. Log out → log in as Ravi → Live tab → "Join with a code" → enter the code. Ravi now sees "Following <trip>".
   5. As Aarav: turn on "Share my location" and "Family can see it" → move around a little → "Last shared … ago".
   6. As Ravi: "Last seen … ago", a pin on the map, and "Show on map" draws the trail.
   7. As Aarav: "I'm OK". As Ravi: tap it. As Aarav: "Seen by Ravi".
   8. As Aarav: Emergency SOS → "Send SOS & call 112". As Ravi, with the app open: a full-screen "SOS from Aarav". This needs two phones, or Ravi on a second device.

   The seed accounts are shared demo data. Invites, consents and points you create on them stay in the database.
