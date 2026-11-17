# JOURNEY REST API CONTRACTS & SPECIFICATION

> **Tavira — Intelligent Travel Companion & Planner** — Multi-Agent Travel Intelligence Platform

---

## Base URLs
- Local Fastify Server: `http://localhost:4000`
- Swagger Interactive UI: `http://localhost:4000/docs`
- OpenAPI JSON Spec: `http://localhost:4000/docs/json` (also at `docs/api/openapi.json`)

---

## 1. POST `/api/v1/journeys/plan`
Plans a multi-event journey covering multiple destinations from a natural-language request.

### Request Headers
- `Content-Type: application/json`
- `x-user-id: <string>` *(optional, defaults to usr_traveler_default)*

### Request Body
```json
{
  "request": "Trip from Hyderabad to Singapore for Fintech Summit on 15th Oct, then to Kuala Lumpur on 20th Oct, and return to Hyderabad.",
  "userId": "usr_traveler_default",
  "preferences": {
    "transportPreference": ["FLIGHT"],
    "budget": 90000,
    "currency": "INR",
    "dietaryRestrictions": ["vegetarian"]
  }
}
```

### Response (`200 OK`)
```json
{
  "success": true,
  "journey": {
    "journeyId": "jrn_1794637202236_btm93",
    "version": 1,
    "userId": "usr_traveler_default",
    "title": "Multi-Event Journey: Hyderabad → Singapore, Kuala Lumpur → Hyderabad",
    "origin": { "name": "Hyderabad", "code": "HYD", "coordinates": { "latitude": 17.385, "longitude": 78.4867 } },
    "finalDestination": { "name": "Hyderabad", "code": "HYD", "coordinates": { "latitude": 17.385, "longitude": 78.4867 } },
    "startDate": "2026-10-15",
    "endDate": "2026-10-21",
    "currency": "INR",
    "totalEstimatedCost": 32500,
    "extractedEvents": [ ... ],
    "stages": [
      {
        "stageId": "stg_tr_1_HYD_SIN",
        "sequence": 1,
        "stageType": "TRANSPORT",
        "title": "Transit: Hyderabad to Singapore",
        "transportMode": "FLIGHT",
        "selectedTransport": {
          "optionId": "hop_flt_SQ523_0",
          "carrier": "Singapore Airlines",
          "serviceNumber": "SQ 523",
          "departureTime": "2026-10-15T06:00:00Z",
          "arrivalTime": "2026-10-15T10:30:00Z",
          "amount": 14500,
          "currency": "INR",
          "stops": 0,
          "providerSource": "serpapi_google_flights"
        },
        "estimatedCost": { "amount": 14500, "currency": "INR" },
        "status": "PLANNED"
      },
      {
        "stageId": "stg_ev_2_evt_sin_1",
        "sequence": 2,
        "stageType": "EVENT",
        "title": "Fintech Summit",
        "extras": [
          {
            "extraId": "extra_dining_sin_01",
            "category": "DINING",
            "name": "Local Gourmet Dining near Singapore",
            "estimatedCost": { "amount": 800, "currency": "INR" },
            "source": "osm_overpass"
          }
        ]
      }
    ],
    "validationStatus": {
      "isValid": true,
      "checksPassed": ["CHRONOLOGICAL_SEQUENCE_VALID", "PER_HOP_TOOLS_EXECUTED"]
    }
  },
  "warnings": [],
  "timestamp": "2026-11-14T06:20:02.246Z"
}
```

---

## 2. POST `/api/v1/journeys/replan`
Replans a selected stage while strictly preserving all prior stages.

### Request Body
```json
{
  "journeyId": "jrn_1794637202236_btm93",
  "stageId": "stg_tr_3_SIN_KUL",
  "action": "ALTERNATIVE",
  "hint": "prefer train or cheaper flight"
}
```

### Response (`200 OK`)
```json
{
  "success": true,
  "journey": {
    "journeyId": "jrn_1794637202236_btm93",
    "version": 2,
    "stages": [ ... ]
  },
  "replanMetadata": {
    "journeyId": "jrn_1794637202236_btm93",
    "previousVersion": 1,
    "newVersion": 2,
    "targetStageId": "stg_tr_3_SIN_KUL",
    "action": "ALTERNATIVE",
    "hint": "prefer train or cheaper flight",
    "preservedStageIds": ["stg_tr_1_HYD_SIN", "stg_ev_2_evt_sin_1"],
    "modifiedStageIds": ["stg_tr_3_SIN_KUL"],
    "removedStageIds": [],
    "immutabilityVerified": true,
    "reason": "prefer train or cheaper flight",
    "timestamp": "2026-11-14T06:20:02.246Z"
  },
  "warnings": [],
  "timestamp": "2026-11-14T06:20:02.246Z"
}
```

---

## 3. GET `/api/v1/journeys/:journeyId`
Retrieves a journey by ID.

### Query Parameters
- `version` *(optional, integer)*: Retrieve specific historical version. If omitted, returns latest.

### Response (`200 OK`)
```json
{
  "success": true,
  "journey": { "journeyId": "...", "version": 2, ... },
  "timestamp": "2026-11-14T06:20:02.246Z"
}
```

---

## 4. GET `/api/v1/journeys/:journeyId/versions`
Retrieves the full audit log of all historical versions for a replanned journey.

### Response (`200 OK`)
```json
{
  "success": true,
  "journeyId": "jrn_1794637202236_btm93",
  "totalVersions": 2,
  "versions": [
    { "version": 1, "stages": [ ... ] },
    { "version": 2, "stages": [ ... ] }
  ],
  "timestamp": "2026-11-14T06:20:02.246Z"
}
```

