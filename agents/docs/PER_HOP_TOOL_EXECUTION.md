# PER-HOP TOOL EXECUTION ARCHITECTURE

> **Tavira — Intelligent Travel Companion & Planner** — Multi-Agent Travel Intelligence Platform

---

## 1. Overview

Each transport leg and destination stay in a multi-event journey is planned and verified using dedicated external tools based on mode, distance, and traveler preferences.

Under our strict **fail-closed data policy**, zero flights, hotel inventories, or train PNRs are simulated. Real data or authentic historical estimates are returned with explicit provenance.

```mermaid
flowchart LR
    A[Transport Hop Input] --> B{Distance / Preference Check}
    B -->|> 250km or Air| C[SerpApi Google Flights]
    B -->|<= 1200km or Rail| D[Claude Tools Rail & Stays]
    B -->|Road / Ground| E[OSRM Routing Client]
    C --> F[Normalized HopTransportOption]
    D --> F
    E --> F
    F --> G[Selected Recommended Option]
```

---

## 2. Tool Integrations per Hop

### A. Air Travel: SerpApi Google Flights Provider
- **Endpoint**: `https://serpapi.com/search.json?engine=google_flights`
- **Responsibilities**:
  - Outbound flight search with departure/arrival airport IATA codes.
  - Returns real carrier names (Singapore Airlines, IndiGo, AirAsia, Emirates), flight numbers, durations, cabin classes, stops, and authentic pricing.
  - Validates `outbound_date` format and enforces circuit breaker protection.

### B. Rail & Stays: Claude Tools API
- **Endpoints**:
  - `POST /internal/tools/search_transport`
  - `POST /internal/tools/search_stays`
- **Responsibilities**:
  - Discovers regional high-speed rail and intercity trains.
  - Queries overnight hotel lodging with nightly rates, star tier, and city-center distance.
  - Supports bearer authentication and automatic retry on transient upstream failures.

### C. Ground Routing: Open Source Routing Machine (OSRM)
- **Endpoint**: `http://router.project-osrm.org`
- **Responsibilities**:
  - Computes authentic driving distances and road transit durations between coordinate pairs.
  - Applies geographic buffer factors for realistic intercity taxi or cab transfers.

---

## 3. Grounded Contextual Extras Inside Stages (`stage-extras.service.ts`)

Instead of generic text descriptions, journey stages are enriched with real venue extras discovered through OpenStreetMap:
- **Dining (`DINING`)**: Regional culinary spots with dietary verification (vegetarian, vegan, halal).
- **Attractions (`ATTRACTION`)**: Verified cultural landmarks near the event venue.
- **Medical & Pharmacy (`MEDICAL`, `PHARMACY`)**: Nearest emergency department and 24h pharmacy for traveler security.
- **Airport Lounges (`LOUNGE`)**: Transit lounge relaxation zones with shower and Wi-Fi amenities.

