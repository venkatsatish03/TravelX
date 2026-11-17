# TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — API DOCUMENTATION

> **Base URL:** `http://localhost:4000`  
> **Interactive Swagger UI:** `http://localhost:4000/docs`  
> **OpenAPI Specification:** `http://localhost:4000/docs/json`  
> **Claude Tools Base URL:** `http://localhost:3000`

---

## 1. Authentication & Security

- **Public Endpoints:** Health checks (`/health`, `/ready`), documentation (`/docs`, `/docs/json`), and Claude Tools endpoints.
- **Bearer Token Authentication:** For agent execution endpoints (e.g. `POST /run`), clients must include:
  ```http
  Authorization: Bearer <token>
  ```
- **Tenant Context (`x-user-id`):** Personalization and Voice endpoints require traveler identification:
  ```http
  x-user-id: usr_traveler_101
  ```
- **Rate Limiting:** Enabled via `@fastify/rate-limit` capped at 150 requests per minute with automatic burst protection.
- **CORS:** Configured with `*` wildcard origin to allow headless API calls from Postman, curl, and automated scripts.

---

## 2. API Endpoints Directory

### 2.1 System Health & Diagnostics

#### `GET /health`
Returns process liveness and uptime status.
```json
{
  "status": "ok",
  "appName": "journey-ai-engine",
  "environment": "development",
  "timestamp": "2026-11-14T05:30:00.000Z"
}
```

#### `GET /health/providers`
Returns external provider connectivity and credential status.
```json
{
  "status": "ok",
  "timestamp": "2026-11-14T05:30:00.000Z",
  "providers": {
    "groq": { "status": "ready" },
    "serpapi": { "status": "ready" },
    "amadeus": { "status": "not_configured" },
    "open_meteo": { "status": "ready" },
    "nominatim": { "status": "ready" },
    "osrm": { "status": "ready" },
    "frankfurter": { "status": "ready" },
    "deepl": { "status": "ready" }
  }
}
```

---

### 2.2 Primary Agent Runner (`/run`)

#### `POST /run`
Main entry point for multi-day trip proposals and specialist agent workflows.

**Request Body:**
```json
{
  "requestId": "req_hyd_chennai_001",
  "userId": "usr_traveler_101",
  "tripId": "chennai",
  "agent": "trip_planner_agent",
  "message": "Plan my journey from Nizampet, Hyderabad to Chennai for a visa interview on Thursday at 10 AM for 1 traveller. Compare economical, recommended and comfortable options.",
  "context": {
    "toolBaseUrl": "http://localhost:3000",
    "authToken": "test_bearer_token",
    "origin": { "address": "Nizampet, Hyderabad" },
    "destination": { "name": "Chennai, Tamil Nadu" },
    "dateRange": { "startDate": "2026-11-19", "endDate": "2026-11-20" },
    "travellers": 1,
    "budgetCap": 15000,
    "currency": "INR"
  },
  "approval": null
}
```

**Response (HTTP 200 OK):**
```json
{
  "requestId": "req_hyd_chennai_001",
  "status": "success",
  "data": {
    "plans": {
      "tripId": "chennai",
      "title": "Appointment Journey: Nizampet, Hyderabad to U.S. Consulate General Chennai",
      "subtitle": "From Nizampet, Hyderabad • 2026-11-19",
      "perLabel": "per traveller",
      "travellers": 1,
      "plans": [
        {
          "id": "plan_recommended",
          "tab": "recommended",
          "tabLabel": "Recommended",
          "badge": "Feasible Morning Arrival",
          "badgeTone": "ink",
          "title": "IndiGo Flight Connection",
          "subtitle": "IndiGo 6E-512 Morning flight with direct transfer",
          "totalAmount": 4490,
          "legs": [...]
        },
        {
          "id": "plan_budget",
          "tab": "budget",
          "tabLabel": "Budget",
          "badge": "Overnight Rail",
          "badgeTone": "green",
          "title": "Charminar SF Express",
          "totalAmount": 1460,
          "legs": [...]
        },
        {
          "id": "plan_comfort",
          "tab": "comfort",
          "tabLabel": "Comfort",
          "badge": "Prior-Day Stay",
          "badgeTone": "coral",
          "title": "Prior-Evening Transit + The Residency Towers",
          "totalAmount": 5780,
          "legs": [...]
        }
      ]
    }
  },
  "warnings": ["Event 'VISA_INTERVIEW' identified. Minimum mandatory arrival buffer of 90 minutes enforced."],
  "sources": [
    { "name": "claude_tools_client", "retrievedAt": "2026-11-14T05:30:00.000Z" }
  ],
  "schemaVersion": "2.0"
}
```

---

### 2.3 Flight Search (SerpApi Google Flights)

#### `POST /api/v1/flights/search`
Searches real-time flight offers via SerpApi Google Flights engine.

**Request Body:**
```json
{
  "origin": "HYD",
  "destination": "DEL",
  "departureDate": "2026-12-15",
  "tripType": "ONE_WAY",
  "adults": 1,
  "children": 0,
  "infants": 0,
  "cabinClass": "ECONOMY",
  "currency": "INR",
  "nonStop": false
}
```

**Response (HTTP 200 OK):**
```json
{
  "success": true,
  "provider": "SERPAPI",
  "searchStatus": "AUTHENTIC",
  "bookingStatus": "EXTERNAL_ONLY",
  "searchTimestamp": "2026-11-14T05:30:00.000Z",
  "currency": "INR",
  "totalResults": 15,
  "flights": [
    {
      "flightId": "flt_serp_6E512",
      "airline": "IndiGo",
      "flightNumber": "6E-512",
      "departureAirport": "HYD",
      "departureTime": "2026-12-15T06:20:00",
      "arrivalAirport": "DEL",
      "arrivalTime": "2026-12-15T08:35:00",
      "durationMinutes": 135,
      "stops": 0,
      "price": 4250,
      "bookingLink": "https://www.google.com/travel/flights?...",
      "carbonEmissionsKg": 112
    }
  ],
  "warnings": []
}
```

---

### 2.4 Intelligent Multimodal Layover Experience

#### `POST /api/v1/layover/detect`
Evaluates two or more journey segments and detects connection hubs, usable free time, and risk tier.

**Request Body:**
```json
{
  "journeySegments": [
    {
      "segmentId": "seg-1",
      "transportMode": "FLIGHT",
      "operator": "IndiGo",
      "serviceNumber": "6E-512",
      "origin": { "name": "Hyderabad Airport", "code": "HYD" },
      "destination": { "name": "Delhi Airport", "code": "DEL" },
      "departureTime": "2026-12-15T06:00:00.000Z",
      "arrivalTime": "2026-12-15T08:15:00.000Z",
      "durationMinutes": 135
    },
    {
      "segmentId": "seg-2",
      "transportMode": "FLIGHT",
      "operator": "Air India",
      "serviceNumber": "AI-101",
      "origin": { "name": "Delhi Airport", "code": "DEL" },
      "destination": { "name": "JFK Airport", "code": "JFK" },
      "departureTime": "2026-12-15T14:30:00.000Z",
      "arrivalTime": "2026-12-15T20:00:00.000Z",
      "durationMinutes": 330
    }
  ]
}
```

**Response (HTTP 200 OK):**
```json
{
  "success": true,
  "totalConnections": 1,
  "connections": [
    {
      "connectionId": "conn_seg-1_to_seg-2_0",
      "incomingSegmentId": "seg-1",
      "outgoingSegmentId": "seg-2",
      "hub": { "name": "Delhi Airport", "code": "DEL" },
      "totalBufferMinutes": 375,
      "usableFreeTimeMinutes": 195,
      "riskAssessment": {
        "status": "CAUTION",
        "canLeaveHub": true,
        "recommendedAction": "EXCURSION_FEASIBLE"
      }
    }
  ]
}
```

#### `POST /api/v1/layover/plan`
Generates a complete, return-safe layover itinerary with grounded restaurants, sights, and medical centers.

---

### 2.5 Claude Tools Companion (Port 3000 & Port 4000)

#### `POST /internal/tools/search_transport`
```json
{ "tripId": "chennai", "mode": "train" }
```

#### `POST /internal/tools/search_stays`
```json
{ "tripId": "chennai", "near": "U.S. Consulate General Chennai" }
```

---

### 2.6 Safety, Translation, Disruption & Voice

- **Destination Safety:** `POST /api/v1/safety/assess`
- **Translation:** `POST /api/v1/translator/translate`
- **Vision OCR:** `POST /api/v1/translator/ocr` (multipart file upload `image`)
- **Flight Disruption:** `POST /api/v1/disruptions/flights/lookup`
- **Problem Solver:** `POST /api/v1/problems/resolve`
- **Voice Turn:** `POST /api/v1/voice/turn`
- **Voice Synthesize:** `POST /api/v1/voice/synthesize`
- **Voice WebSocket:** `ws://localhost:4000/api/v1/voice/ws/:sessionId?userId=usr_1`

---

## 3. Centralized Error Response Format

All error responses return structured JSON:
```json
{
  "error": "Explanation of the error condition.",
  "code": "VALIDATION_ERROR | UNAVAILABLE | NOT_CONFIGURED | UNAUTHORIZED",
  "details": {},
  "timestamp": "2026-11-14T05:30:00.000Z"
}
```

