# Tavira backend · Live travel data (replaces all mock trip data)

**Give this file to Claude Code together with `BUILD-SHARED-CONTRACTS.md` and your own build doc. Where this file disagrees with any other doc, this file wins.**

## The rule

- **Mocked:** users only (Aarav, Ravi, Kiran, Priya and demo login).
- **Real:** every place, train, flight, hotel, route, price and time comes from a live API or from a cache of a live API answer.
- **Calculated:** cab and auto fares are the real road distance from OpenStreetMap routing × published per-km rates, marked `estimate`. No public API gives Indian cab prices.
- **Never invented:** no fake train numbers, flights, hotels or prices. If a source fails and there's no cached answer, that option is left out and a warning says why.
- **No AI in this doc.** Trips are created with `POST /v1/trips`, and the planner is the ranking engine (`aiMode = 'mock'`). The AI service plugs in later through the tool routes, which use these same providers.

## What this replaces

| Doc and step | Now |
| --- | --- |
| Samith Step 2 (fixtures) | **Removed.** No `src/seed/fixtures`. Ranking tests build their own candidate objects inside the test file. |
| Samith Step 3 (seed) | Seeds the 4 users, plus the trips `chennai` (with the Thursday 10 AM visa-interview deadline) and `araku` (4 travellers, budget ₹8,000 per person), **with no plans**. Plans are built live. |
| Samith Step 5 (mock provider) | **Replaced** by the live providers below. |
| Samith Part 2, Steps 8–10 (city list, estimator, chain) | **Replaced** by Steps L1–L6 below. |
| Samith Part 2, Step 11 (candidate generator) | Kept, but built from live provider results (Step L7). |
| Sanjeev Part 2, Step 11 (sentence extraction) | **Skipped** for now. No AI. |
| Sanjeev Part 2, Step 12 (AI fallback) | **Skipped** for now. |
| Sanjeev Part 2, Steps 10, 13, 14 | Kept. Step 14's rehearsal uses `POST /v1/trips` bodies, and the providers in L6. |

**Ownership:** Sanjeev owns Steps L1–L6 (all outside API calls). Samith owns L7 and the ranking engine. If Samith is blocked, Sanjeev's Claude Code may do L7 too, but only in Samith's files listed there, and it must say so in the commit message.

## Sources and keys

| Data | Source | Free tier, at last check | Key |
| --- | --- | --- | --- |
| Geocoding | OpenStreetMap Nominatim `https://nominatim.openstreetmap.org/search` | Free, **at most 1 request per second**. Needs a real `User-Agent` naming the app and a contact email. No bulk use. | none (`OSM_CONTACT_EMAIL`) |
| Distance and drive time | OSRM public server `https://router.project-osrm.org/route/v1/driving/...` | Free, fair use, demo server, no guarantees. Always cached. | none |
| Trains: between stations, fares, availability | RailRadar `https://api.railradar.in/v1/...` | 100 requests a month (`Authorization` header) | `RAILRADAR_API_KEY` |
| Flights | SerpApi, `engine=google_flights` | 250 searches a month, 50 an hour (shared with hotels) | `SERPAPI_KEY` |
| Hotels | SerpApi, `engine=google_hotels` | same pool | `SERPAPI_KEY` |
| Weather | Open-Meteo forecast API | free, no key | none |
| Buses | **No public API.** The bus picker shows no cards and says so. | none | none |
| Airports | `src/providers/live/airports.ts`: a static reference list of Indian commercial airports (IATA, name, lat/lng). This is reference data, not mock data; check it against a real list. | none | none |

**Quota warning:** these free tiers are small. One plan build can use 2 geocodes and about 4 route calls (free OSM, but rate-limited), 1–4 RailRadar calls, 1 flight search and 1–2 hotel searches. That's why every call goes through the cache, the quota guard and the pre-warm script below. For demo week, think about one month of SerpApi's and RailRadar's cheapest paid plans.

**Before writing each adapter, Claude Code must read that API's current docs and use the exact paths and parameter names from them. Do not guess endpoints.** If the docs can't be reached, stop and ask Sanjeev to paste the relevant page.

## Config additions (Sanjeev's `config.ts`)

| Var | Rule |
| --- | --- |
| `OSM_CONTACT_EMAIL` | required. Goes in the Nominatim `User-Agent` as `Tavira/0.1 (<email>)` |
| `SERPAPI_KEY` | required |
| `RAILRADAR_API_KEY` | required |
| `PROVIDER_TIMEOUT_MS` | default 6000 |
| `PROVIDER_CACHE_TTL_SEC` | default 21600 (6 h) |
| `PROVIDER_MONTHLY_LIMITS` | default `serpapi=240,railradar=95` (OSM has no monthly quota, only the rate limit) |
| `DEMO_SAFE` | default false. When true, the **cache only** is used: no live calls, so a pre-warmed demo can't break on stage |

Add every key to `.env.example` with an empty value. Never commit real keys.

---

## Step L1 · HTTP, cache and quota (Sanjeev)

```
src/providers/live/http.ts
src/providers/live/cache.ts
src/providers/live/cache.model.ts
src/providers/live/quota.ts
src/providers/live/quota.model.ts
```

- `http.ts`: `getJson<T>(provider, url, { headers, query, timeoutMs })`.
  - Uses `fetch` with an `AbortController`, and retries once on a 5xx or a network error.
  - Any failure → `AppError('PROVIDER_UNAVAILABLE', '<provider> failed', { provider, status })`.
  - Never logs API keys or full URLs that contain keys.
- `cache.model.ts`: `ProviderCache { key (unique), provider, value: Mixed, createdAt }`, with a TTL index of `PROVIDER_CACHE_TTL_SEC` on `createdAt`.
- `cache.ts`: `cached<T>(provider, keyParts, fn): Promise<{ value: T; retrievedAt: string; fromCache: boolean }>`.
  - The key is sha256 of the provider name and the stable-stringified `keyParts`.
  - Concurrent identical calls share one in-flight promise.
  - With `DEMO_SAFE`, a cache miss → `PROVIDER_UNAVAILABLE` with `{ reason: 'demo_safe_cache_miss' }`.
- `quota.model.ts`: `ProviderQuota { provider, month: 'YYYY-MM', used }` with a unique index on provider + month.
- `quota.ts`: `takeQuota(provider)` atomically increments `used` and throws `PROVIDER_UNAVAILABLE { reason: 'quota' }` if it would pass the limit. It is called inside `cached`, only on a cache miss.

**Check:** a unit test with a fake `fn` shows that the second call is served from the cache without touching the quota, and that `DEMO_SAFE` plus a miss throws.

## Step L2 · Places and routes, from OpenStreetMap (Sanjeev)

`src/providers/live/geo.ts` keeps the same interface, so Google can replace it later without changing any caller:

```ts
geocode(text: string): Promise<Place | null>
driveRoute(from: LatLng, to: LatLng): Promise<{ km: number; minutes: number }>
```

- **`geocode`:** Nominatim `/search` with `format=jsonv2`, `countrycodes=in`, `addressdetails=1`, `limit=1`, `accept-language=en`.
  - `Place = { name, formatted, lat, lng, city, state, placeId }`. Take `city` from `address.city`, then `town`, then `village`, then `county`, and set `placeId = 'osm:' + osm_type + osm_id`.
  - Nothing found → `null`.
- **`driveRoute`:** OSRM `/route/v1/driving/{lng},{lat};{lng},{lat}?overview=false`. Use `km = distance / 1000` and `minutes = duration / 60 × 1.3`. OSRM assumes free-flowing traffic, and Indian city traffic is slower.
- **Nominatim rules (its usage policy, follow it strictly):**
  - A process-wide queue keeps calls at 1 per second or slower.
  - Send the `User-Agent` from config on every request.
  - Never geocode in a loop or in tests.
- Both go through `cached` with a **30-day** TTL, overriding the default. Places and roads don't change.
- `OSRM_URL` and `NOMINATIM_URL` live in config, with the public URLs as defaults, so you can switch to a self-hosted or paid instance.

`src/providers/live/local-fares.ts` holds the city cab and auto rates in one config object (base fare plus per-km, in rupees; round each amount to a whole rupee). Use the city's published rates where you know them, and say which ones are approximate in the object. `localOptions(km, minutes)` returns Cab and Auto (auto only up to 15 km), `valueState: 'estimate'`.

`src/providers/live/airports.ts`: `nearestAirport(lat, lng): { iata, name, km } | null`, within 150 km.

**Check:** `geocode('Nizampet, Hyderabad')` and `geocode('Araku Valley')` resolve. `geocode('asdfgh')` is `null`. Nizampet → Hyderabad airport (HYD) returns a sensible km and minutes.

## Step L3 · Trains, from RailRadar (Sanjeev)

`src/providers/live/railradar.ts`:

```ts
findStations(place: Place): Promise<{ code: string; name: string; km: number }[]>
trainsBetween(fromCode: string, toCode: string, date: string): Promise<LiveTrain[]>
fare(trainNo: string, fromCode: string, toCode: string, cls: '1A' | '2A' | '3A' | 'SL', date: string): Promise<number | null>
```

- Use the station search, trains-between-stations and fare calculator endpoints, with paths from the docs. If trains-between already includes fares or classes, use them and skip `fare` calls.
- Return the 2 nearest major stations for each place: use the station search, then rank by straight-line distance from the place.
- `LiveTrain = { number, name, departAt, arriveAt, durationMin, classes: string[] }` as ISO times in `+05:30`.
- Spend quota carefully. Only call `fare` for at most 3 trains (those whose arrival fits the deadline, or else the shortest) × at most 3 classes.
- Map each result into the `TransportOption` contract:
  - `name: '<number> <name>'`, the real train.
  - `valueState: 'quote'`, `tag: 'Live fare'`, `tone: 'ok'`.
  - If availability was fetched, `note` says it. Otherwise `note: 'Seats not checked'` with `tone: 'wait'`.

**Cache TTLs for RailRadar.** Every RailRadar call sets its own TTL, so `PROVIDER_CACHE_TTL_SEC` (6 h) never applies to it. The free plan allows about 100 calls a month, and timetables rarely change, so schedules are kept for longer:

| Call | Cache key | TTL | Why |
| --- | --- | --- | --- |
| Station search | `stations`, query | 30 days | Stations and their coordinates don't change |
| Trains between stations | `between`, from, to, date | 7 days | Timetables change rarely; this is the call a repeat search would spend most quota on |
| Train schedule (classes, route km) | `schedule`, train number | 30 days | A train's classes and route distances are fixed |
| Live fare (paid plan only) | `fare`, train, from, to, class, date | 24 h | Fares can change day to day |

Each train option carries two times, so the app can be honest about freshness:
- `retrievedAt`: when the trains-between answer was fetched (up to 7 days old).
- `fareComputedAt`: when the fare was worked out. For a fare from the IR table this is the time of the search. For a live fare it is when RailRadar returned it (up to 24 h old).

**Check:** Hyderabad → Chennai for next Wednesday returns real overnight trains with real numbers and at least one class fare.

### Map coordinates

Transport options carry optional `fromPoint` and `toPoint` (`{ name, lat, lng }`), and stays carry optional `lat` and `lng`, so the app can draw legs on a map. They come only from data we already fetch, and are left out when unknown:
- Stations: RailRadar station-search coordinates. If the train's station isn't in that list, geocode `<station name> railway station` once with Nominatim (30-day cache) and keep it only within 60 km of the trip place.
- Airports: geocode the airport name SerpApi returned (30-day cache), kept only within 150 km of the trip place.
- Hotels: SerpApi's `gps_coordinates`, if present.

Coordinates are never invented. A failed or far-off geocode means the field is absent, not a guess. The agent copies them onto plan legs as `from` and `to`.

## Step L4 · Flights and hotels, from SerpApi (Sanjeev)

`src/providers/live/serpapi.ts`:

```ts
flights(fromIata: string, toIata: string, date: string, adults: number): Promise<TransportOption[]>
hotels(place: Place, checkIn: string, checkOut: string, adults: number): Promise<StayOption[]>
```

- Flights: `engine=google_flights`, one-way, `currency=INR`, `gl=in`, `hl=en`. Check the exact parameter names in the SerpApi docs. Keep the 5 best by price and duration. The name is `<airline> <flight number>`, the amount is the per-person rupee price rounded to the nearest rupee (no ×100), and `valueState: 'quote'`.
- Hotels: `engine=google_hotels`, query `"hotels in <place.city>"` (or "near <place.name>" for small places), `currency=INR`. Keep 3 tiers: the cheapest rated ≥3.5, the median, and the best rated ≥4.3. Use the real name and price per night rounded to the nearest rupee, and `valueState: 'quote'`.
- One search each per call. Both go through `cached`.

**Check:** HYD → MAA next Wednesday returns real flights with INR prices. Hotels in Chennai return 3 real hotels.

## Step L5 · Weather (Sanjeev)

`src/providers/live/weather.ts`: an Open-Meteo daily forecast for the place's coordinates and date. The result is `{ place, date, summary: 'Max 31°C, rain 20%', source: 'open-meteo' }`. Past the forecast range → `summary: 'Forecast not available yet'`.

## Step L6 · Provider facade, tools, picker and pre-warm (Sanjeev)

`src/providers/index.ts` is the **only** thing the rest of the app imports:

```ts
resolvePlace(text): Promise<Place>
searchTransport(trip, mode): Promise<TransportSearchResult & { warnings: string[] }>
localLegs(from: LatLng, to: LatLng): Promise<{ km; minutes; options: LegOption[] }>
searchStays(trip, place, nights): Promise<StayOption[]>
weather(place, date)
providerStatus(): { live: string[]; demoSafe: boolean; quota: Record<string, { used: number; limit: number }> }
```

- `resolvePlace` throws `VALIDATION_FAILED { field }` when the place isn't found.
- `searchTransport`, for each mode:
  - `train` → RailRadar.
  - `flight` → SerpApi. Only when both ends have an airport within 150 km, and the straight-line distance is ≥ 300 km.
  - `bus` → `{ cards: [], note: 'Live bus fares aren't available yet. Check redBus or the state RTC.' }`.
  - A provider failure becomes a warning, and the result is empty cards. It never throws.

Rewire `src/providers/tools.ts` (`search_transport`, `get_route`, `search_stays`, `get_weather`) and `GET /v1/trips/:id/options/:mode` to use this facade.

`src/scripts/prewarm.ts` (`npm run prewarm`) takes a list of `TripDraft` bodies from `src/scripts/prewarm.routes.json`. For each one it runs `buildPlans` so every API answer lands in the cache, then prints the quota used. Run it the morning of the demo, then start the server with `DEMO_SAFE=true`. The demo is then real data served from cache, with zero live calls.

**Check:** `/health/deep` shows quota use. A second `prewarm` run uses 0 quota.

## Step L7 · Candidates from live data (Samith, or Sanjeev if blocked)

These are Samith's files: `src/modules/ranking/candidates.ts`, `ranking.service.ts` and `trips.service.ts`.

- `createTrip(draft, ownerId)`:
  - Calls `resolvePlace` for the origin and the destination, and stores both `Place`s on the trip (`origin`, plus `destinations[0]`).
  - Sets `kind` and `criticalEvents` from the deadline.
  - `slug` is null. `tripId` is the Mongo id.
- `generateCandidates(trip)` builds one `Candidate` per transport option from `searchTransport`, for `train` and `flight`:
  - **First mile:** origin → the departure station or airport, from `localLegs`.
  - **Main leg:** the live option, with `change: { label: 'Change', picker: mode }`.
  - **Last mile:** arrival station or airport → destination.
  - **Stay:** from `searchStays`, when needed. Leisure trips stay for `nights`. Deadline trips stay only when arriving the night before. Pick the tier to match the candidate.
  - **`facts`:**
    - `doorToDoorMin`, `daytimeLostMin` and `arrivesAt`, from the real times plus the local legs, plus 30 min at stations or 120 min at airports.
    - `comfort`: 1A .85, flight .8, 2A .75, 3A .6, SL .35.
    - `risk`: train .3 (+.2 if departing within 48 h), flight .15.
    - `confirmationChance`: from availability when fetched, otherwise .7.
    - `bookable`: true.
  - **`header`:** title `${origin.city} → ${destination.city}`, the date and travellers subtitle, `ctaNote: 'Live prices, checked <time>. Final price is confirmed when you book.'`
- `buildPlans(idOrSlug)` uses the same path for every trip, demo trips included. Pass the provider warnings through; Sanjeev's agent run saves them on the execution.
- Fewer than 3 feasible candidates:
  - First, add more class variants of the same trains (1A, 2A and 3A are separate candidates).
  - Then relax the budget rule, then the buffer to 30 min.
  - Still under 3 → `NOT_ENOUGH_FEASIBLE_PLANS`, with the warnings in `details` so the app can say why ("no flights, trains sold out").

**Check:** after `POST /v1/trips` Hyderabad → Chennai with the Thursday 10 AM deadline, `buildPlans` returns three plans with real train and flight names and live prices. Every local leg is marked Estimate.

## Done means

- [ ] There are no fixture files, no hard-coded trains, flights, hotels or prices anywhere in `src/`. A grep for `₹` or `00000` in `src/` finds only config rates and tests.
- [ ] Chennai, Araku and 3 other rehearsed routes give three plans from live data.
- [ ] After `npm run prewarm`, the same routes work with `DEMO_SAFE=true` and the network to the APIs blocked.
- [ ] A failed provider gives fewer options with a clear warning, never a crash and never a made-up option.
- [ ] Quota use is visible in `/health/deep`.
