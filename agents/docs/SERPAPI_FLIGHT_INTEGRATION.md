# JOURNEY AI ENGINE — SERPAPI GOOGLE FLIGHTS INTEGRATION DOCUMENTATION

**Date:** November 13, 2026  
**Status:** PRODUCTION READY  
**Provider:** SerpApi Google Flights API Engine (`google_flights`)  
**Endpoints:** `POST /api/v1/flights/search`, `POST /v1/flights/search`, `POST /flights/search`  
**Orchestration Agent:** Agent 3 — Booking Agent (`booking_agent`)  

---

## 1. Architecture Overview

The SerpApi Google Flights integration equips the **Journey AI Engine** with authentic, real-time flight discovery. Instead of simulating seat inventory or relying on closed GDS sandboxes, the engine queries genuine airline schedules, fares, layovers, and carbon footprints via SerpApi's Google Flights scraping engine.

```
+-----------------------------------------------------------------------------------------------------------+
|                                  SERPAPI GOOGLE FLIGHTS ARCHITECTURE                                      |
+-----------------------------------------------------------------------------------------------------------+
|                                                                                                           |
|  [Frontend: BookingCenterPage]  <--->  [API Gateway: Fastify]  <--->  [Agent 3: Booking Agent Graph]      |
|             |                                   |                                |                        |
|             | POST /api/v1/flights/search       |                                |                        |
|             v                                   v                                v                        |
|  [SerpApiFlightSearchProvider] (extends BaseProviderAdapter with Circuit Breaker, Retries, Caching)       |
|                                                 |                                                         |
|                                                 | HTTPS GET (engine=google_flights, api_key=***)          |
|                                                 v                                                         |
|                             [SerpApi Official Gateway: https://serpapi.com/search.json]                  |
|                                                 |                                                         |
|                                                 v                                                         |
|                                    [Google Flights Live Search]                                           |
+-----------------------------------------------------------------------------------------------------------+
```

### Core Architecture Components

1. **`SerpApiFlightSearchProvider` ([src/integrations/transport/serpapi-flight-search.provider.ts](../src/integrations/transport/serpapi-flight-search.provider.ts)):**  
   Encapsulates outbound HTTP calls to SerpApi, applying exponential backoff retries with jitter, circuit breaker state tracking, 15-minute in-memory caching, and request parameter validation.

2. **Booking Agent Provider Adapter ([src/agents/booking-agent/providers/live-booking-provider.ts](../src/agents/booking-agent/providers/live-booking-provider.ts)):**  
   Bridges SerpApi search results directly into the LangGraph state graph. Converts normalized flights into standard `ProviderOffer` objects for multi-agent synthesis.

3. **Dedicated API Route ([src/api/routes/flights.routes.ts](../src/api/routes/flights.routes.ts)):**  
   Provides a clean REST endpoint (`POST /api/v1/flights/search`) accepting standard travel query parameters and returning normalized flight offers.

4. **Tavira Frontend Booking Center ([frontend/src/pages/BookingCenterPage.tsx](../frontend/src/pages/BookingCenterPage.tsx)):**  
   Renders real flight cards with airline branding, duration, non-stop/layover indicators, emissions metrics, and direct "Book on Google Flights" handoff links.

---

## 2. Environment Configuration

The integration reads credentials strictly from the server environment:

```env
# Primary Flight Search Provider ('serpapi' | 'amadeus' | 'mock')
FLIGHT_SEARCH_PROVIDER=serpapi

# SerpApi Google Flights API Key (Obtain at: https://serpapi.com)
SERPAPI_API_KEY=your_serpapi_api_key_here

# SerpApi Base Endpoint (Default: https://serpapi.com/search.json)
SERPAPI_BASE_URL=https://serpapi.com/search.json
```

### Security Guarantees
- **Never Committed:** `.env` is ignored by Git. `.env.example` contains only placeholder instructions.
- **Never Exposed to Frontend:** The frontend Vite bundle does not include `SERPAPI_API_KEY`. All searches route through the Fastify backend.
- **Honest Fail-Closed:** When `SERPAPI_API_KEY` is absent, the backend reports `NOT_CONFIGURED` without crashing unrelated agents or fabricating fake flight data.

---

## 3. Supported Search Parameters

| Parameter | Type | Required | Description & Mapping |
|-----------|------|----------|-----------------------|
| `origin` | `string` | **Yes** | Departure airport code or city name (e.g. `"HYD"`, `"SFO"`). Mapped to `departure_id`. |
| `destination` | `string` | **Yes** | Arrival airport code or city name (e.g. `"DEL"`, `"HND"`). Mapped to `arrival_id`. |
| `departureDate`| `string` | **Yes** | Outbound date in `YYYY-MM-DD` format. Mapped to `outbound_date`. |
| `returnDate` | `string` | No | Return date in `YYYY-MM-DD` format (required for round trips). Mapped to `return_date`. |
| `tripType` | `enum` | No | `'ONE_WAY'` (default, `type: 2`) or `'ROUND_TRIP'` (`type: 1`). |
| `adults` | `number` | No | Number of adult passengers (1–9, default: 1). Mapped to `adults`. |
| `children` | `number` | No | Number of children (0–9). Mapped to `children`. |
| `infants` | `number` | No | Number of infants (0–9). Mapped to `infants_in_seat`. |
| `cabinClass` | `enum` | No | `'ECONOMY'` (`1`), `'PREMIUM_ECONOMY'` (`2`), `'BUSINESS'` (`3`), `'FIRST'` (`4`). |
| `currency` | `string` | No | 3-letter currency code (e.g. `"INR"`, `"USD"`, `"EUR"`, default: `"INR"`). |
| `language` | `string` | No | 2-letter language code (default: `"en"`). Mapped to `hl`. |
| `country` | `string` | No | 2-letter market/country code (default: derived from currency e.g. `"in"`, `"us"`). Mapped to `gl`. |
| `nonStop` | `boolean`| No | If `true`, restricts results to nonstop flights (`stops: 1`). |

---

## 4. Normalization & Safety Model

Google Flights is an informational discovery engine, not a ticketing GDS. To maintain strict financial and operational integrity, the engine enforces four status distinctions on all flight responses:

1. `SEARCH_RESULT`: Indicates flight options were retrieved through live discovery.
2. `PRICE_UNVERIFIED`: Explicitly flags that fares reflect search-time quotes and have not been locked through a reservation holding mechanism.
3. `BOOKING_NOT_SUPPORTED`: Prevents any claim that tickets have been issued or payment has been settled in-app.
4. `BOOKING_LINK_AVAILABLE`: Surfaces direct external booking handoffs (e.g. Google Flights or airline portals) allowing travelers to complete purchase safely.

### Normalized Flight Schema

```json
{
  "id": "serp_flt_srch_001_0",
  "offerId": "serp_flt_srch_001_0",
  "provider": "SERPAPI",
  "airline": {
    "name": "IndiGo",
    "code": "6E",
    "logo": "https://www.gstatic.com/flights/airline_logos/70px/6E.png"
  },
  "flightNumber": "6E 2145",
  "departure": {
    "airport": "Rajiv Gandhi International Airport",
    "airportCode": "HYD",
    "terminal": null,
    "time": "2026-12-15 06:15",
    "date": "2026-12-15"
  },
  "arrival": {
    "airport": "Indira Gandhi International Airport",
    "airportCode": "DEL",
    "terminal": null,
    "time": "2026-12-15 08:35",
    "date": "2026-12-15"
  },
  "duration": {
    "totalMinutes": 140,
    "formatted": "2h 20m"
  },
  "stops": 0,
  "layovers": [],
  "aircraft": "Airbus A320neo",
  "travelClass": "Economy",
  "price": {
    "amount": 5420,
    "currency": "INR",
    "formatted": "₹5,420"
  },
  "carbonEmissions": {
    "thisFlightGrams": 125000,
    "typicalForRouteGrams": 145000,
    "differencePercent": -14
  },
  "bookingUrl": "https://www.google.com/travel/flights/booking?token=...",
  "searchStatus": "SEARCH_RESULT",
  "priceStatus": "PRICE_UNVERIFIED",
  "bookingStatus": "NOT_SUPPORTED",
  "bookingLinkStatus": "BOOKING_LINK_AVAILABLE",
  "resultSource": "LIVE_API",
  "type": "best_flight"
}
```

---

## 5. Booking Agent (Agent 3) Integration

The Booking Agent natively supports natural language flight queries via the supervisor:
- **Supervisor Routing:** User queries such as *"Search flights from Hyderabad to Delhi"*, *"Find flights to Tokyo"*, or *"Flight options from SFO to HND"* are automatically routed to `booking_agent`.
- **Entity Extraction:** Dynamic regex extracts origin, destination, outbound dates, return dates, travelers, and cabin class from natural utterances.
- **Missing Information Prompting:** If mandatory fields (origin or destination) are absent, the agent prompts the traveler for specifics before executing provider queries.
- **Comparative Ranking & Explanation:** The agent orders flight proposals by lowest fare and shortest travel time, explaining the recommended pick.
- **Mandatory Safety Disclaimer:** All proposals include an explicit disclaimer reminding travelers that prices must be confirmed on the external booking site.

---

## 6. Resilience & Error Handling

| Scenario | System Behavior |
|----------|-----------------|
| **Missing `SERPAPI_API_KEY`** | Fails closed with `searchStatus: 'NOT_CONFIGURED'` and explicit guidance banner. Unrelated agents remain unaffected. |
| **Authentication Rejection (401/403)** | Logs safe internal warning; returns `searchStatus: 'ERROR'` with `"SerpApi authentication failed"` message without exposing keys. |
| **Quota Exhaustion** | Detects `"Your account has run out of searches"`; reports `"SerpApi monthly search quota exhausted"`. |
| **Rate Limiting (429)** | Provider pauses and applies exponential backoff with jitter before retrying. |
| **No Flights Found** | Returns `searchStatus: 'NO_FLIGHTS_FOUND'` with advice on adjusting dates or filters. |
| **Transient Network Failure / Timeout** | Bounded 12,000ms timeout with circuit breaker protection (opens after 5 failures; 30s cooldown). |

---

## 7. Testing Instructions

### Automated Unit & Integration Tests (Mocked)
Run the deterministic test suites:
```bash
# Backend SerpApi provider, Booking Agent graph, and API tests
npx vitest run tests/unit/serpapi-flight-search.test.ts tests/unit/booking-agent-flight-search.test.ts tests/integration/flights-api.test.ts

# Frontend component & API client tests
powershell -Command "cd frontend; npx vitest run"
```

### Live API Verification Test (Real Credentials)
To run a live query against SerpApi with your configured key:
1. Ensure `SERPAPI_API_KEY=your_actual_key` is set in `.env`.
2. Run the verification runner:
   ```bash
   npx tsx scratch/verify-serpapi-flights.ts
   ```
3. The runner executes a search for `HYD` &rarr; `DEL` and prints normalized airline names, flight numbers, duration, fares, and external booking links without logging the key.

