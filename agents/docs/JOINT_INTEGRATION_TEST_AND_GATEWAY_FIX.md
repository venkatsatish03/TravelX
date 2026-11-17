# TAVIRA JOURNEY AI — TOOL GATEWAY INTEGRATION & JOINT INTEGRATION SPECIFICATION

> **Status:** 100% Implemented & Verified  
> **Joint Integration Test Suite:** `tests/integration/tool-gateway-joint.test.ts` (5/5 Passing)  
> **Target Contract:** `BUILD-SHARED-CONTRACTS.md` (Sections 2, 5, 8, 9)  
> **Target Output:** `docs/reference/SAMPLE-JOURNEY.json`

---

## 1. Response to Integration Feedback

### Item 1: Tool Gateway Usage (No Direct SerpApi / OSRM Calls in Journey Planning)
- **Requirement:** For every hop, call:
  - `POST {toolBaseUrl}/internal/tools/search_transport` (`from`, `to`, `date`, `mode`, `departAfter`/`arriveBy`)
  - `POST {toolBaseUrl}/internal/tools/search_stays` (`near`, `checkIn`, `checkOut`)
  - `POST {toolBaseUrl}/internal/tools/estimate_commute` (`from`, `to`, `mode`, `departAt`)
  - Forward the `Bearer` token sent in `/run` or `/v1/run`.
  - Maintain same-run tool provenance (`source.name` and card match).
- **Implementation Status:** **Fully Implemented**.
  - All transport, stay, and commute hops inside `GatewayJourneyPlannerService` (`src/runtime/journey/gateway-journey-planner.service.ts`) execute via the external tool gateway (`POST {toolBaseUrl}/internal/tools/*`).
  - The incoming `Authorization: Bearer <token>` from the client request is extracted and forwarded to every gateway tool call.
  - The exact cards returned by the gateway tools are embedded directly into the stages (`transport`, `stay`, `commute`), preserving `source.name` and identifiers so that downstream validation succeeds with genuine same-run provenance.
  - No direct SerpApi or direct OSRM calls are made during journey planning or replanning.

---

### Item 2: Natural Language Event Extraction (No City Dictionary)
- **Requirement:** Return events as `{ label, at, placeText }` (e.g., `placeText: "Navi Mumbai"`), leaving geocoding to the destination backend. Use LLM semantic understanding rather than static city dictionaries so any Indian city or locale works.
- **Implementation Status:** **Fully Implemented**.
  - Event extraction is powered by the Groq LLM using structured extraction prompts.
  - Output contract adheres strictly to Section 5:
    ```typescript
    export interface TripEventInput {
      label: string;
      at: IST_ISO;        // e.g. "2026-11-15T10:00:00+05:30"
      placeText: string; // e.g. "Navi Mumbai", "Whitefield, Bangalore", "Pune"
    }
    ```
  - No hardcoded city lookups: all geographical text is preserved verbatim in `placeText` for the backend's geocoding pipeline.
  - Robust deterministic fallback handles transient LLM cooldowns without losing event structure.

---

### Item 3: Target Format & Shared Contract Compliance
- **Requirement:** Format target is `docs/reference/SAMPLE-JOURNEY.json` and contract is Section 9 of `BUILD-SHARED-CONTRACTS.md`.
- **Implementation Status:** **Fully Implemented & Verified**.
  - In **Plan Mode** (`mode: 'plan'`):
    ```json
    {
      "success": true,
      "data": {
        "trip": {
          "title": "...",
          "travellers": 1,
          "events": [
            {
              "label": "Interview",
              "at": "2026-11-15T10:00:00+05:30",
              "placeText": "Bangalore"
            }
          ]
        },
        "journey": {
          "id": "j-...",
          "version": 1,
          "generatedAt": "2026-11-14T...",
          "timezone": "Asia/Kolkata",
          "stages": [ ... ],
          "totals": {
            "money": { "amount": ..., "currency": "INR" },
            "durationMinutes": ...,
            "distanceKm": ...,
            "carbonKg": ...
          }
        }
      }
    }
    ```
  - In **Replan Mode** (`mode: 'replan'`):
    - Preserves all stages prior to `stageId`.
    - Replans downstream stages using the tool gateway.
    - Increments journey `version`.
    - Returns `{ "success": true, "data": { "journey": ... } }`.
  - All totals are computed using the pure `computeTotals()` function defined in Section 8.
  - All generated journeys pass `validateJourney()` verifying continuity, chronological monotonicity, and non-empty cards.

---

## 2. API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/v1/run` | Canonical agent runner endpoint |
| `POST` | `/run` | Root alias for backend compatibility |

### Request Headers
```http
Content-Type: application/json
Authorization: Bearer <session-or-api-token>
```

### Plan Mode Request Payload
```json
{
  "mode": "plan",
  "text": "I have an interview in Bangalore on 15 Nov at 10 AM, coming from Mumbai. Book flights, stay near Whitefield and cabs.",
  "travellers": 1,
  "toolBaseUrl": "http://localhost:3000"
}
```

### Replan Mode Request Payload
```json
{
  "mode": "replan",
  "stageId": "s-flight-bom-blr",
  "reason": "Flight delayed, pick another option",
  "journey": { ... currentJourney ... },
  "toolBaseUrl": "http://localhost:3000"
}
```

---

## 3. Tool Gateway Interaction Specification

When `toolBaseUrl` is provided, Tavira makes the following HTTP calls:

1. **Outbound Transport Search:**
   `POST {toolBaseUrl}/internal/tools/search_transport`
   ```json
   {
     "from": "Mumbai",
     "to": "Bangalore",
     "date": "2026-11-15",
     "mode": "FLIGHT",
     "arriveBy": "2026-11-15T09:00:00+05:30"
   }
   ```

2. **Accommodation Search:**
   `POST {toolBaseUrl}/internal/tools/search_stays`
   ```json
   {
     "near": "Bangalore",
     "checkIn": "2026-11-15",
     "checkOut": "2026-11-16"
   }
   ```

3. **Local Commute Estimates:**
   `POST {toolBaseUrl}/internal/tools/estimate_commute`
   ```json
   {
     "from": "BLR Airport",
     "to": "Bangalore",
     "mode": "CAB",
     "departAt": "2026-11-15T08:30:00+05:30"
   }
   ```

---

## 4. Joint Integration Test Verification

The joint test suite (`tests/integration/tool-gateway-joint.test.ts`) validates the entire cross-backend communication loop:

```
[Simulated Partner Backend]
       │
       │ 1. POST /v1/run (Authorization: Bearer test-token-123, toolBaseUrl)
       ▼
[Tavira Engine Server (Port 4000)]
       │
       │ 2. Extracts event { label: "Interview", at: "2026-11-15T10:00:00+05:30", placeText: "Bangalore" }
       │ 3. POST {toolBaseUrl}/internal/tools/search_transport (Bearer test-token-123 forwarded)
       │ 4. POST {toolBaseUrl}/internal/tools/search_stays (Bearer test-token-123 forwarded)
       │ 5. POST {toolBaseUrl}/internal/tools/estimate_commute (Bearer test-token-123 forwarded)
       │
       ▼
[Simulated Partner Tool Gateway (Port 3000)]
       │ (Logs received requests, validates Bearer tokens, returns transport/stay/commute options)
       ▼
[Tavira Engine Server]
       │
       │ 6. Assembles 8-stage journey with same-run cards and computes totals
       │ 7. validateJourney() passes with 0 violations
       │ 8. Returns data: { trip, journey } in SAMPLE-JOURNEY.json format
       ▼
[Simulated Partner Backend]
```

### Test Results
- `Test 1: Plan Mode (/v1/run)` &rarr; **PASS** (Bearer token verified, exact tool parameters verified, 8 stages generated conforming to SAMPLE-JOURNEY.json).
- `Test 2: Replan Mode (/v1/run)` &rarr; **PASS** (Prior stages preserved, target stage replaced, version bumped).
- `Test 3: POST /run matching /v1/run` &rarr; **PASS** (Dual endpoint equivalence).
- `Test 4: Error Handling - Missing toolBaseUrl` &rarr; **PASS** (503 NOT_CONFIGURED).
- `Test 5: Error Handling - Unreachable tool gateway` &rarr; **PASS** (502 UNAVAILABLE).

