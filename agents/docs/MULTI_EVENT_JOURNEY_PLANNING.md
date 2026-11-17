# MULTI-EVENT JOURNEY PLANNING ARCHITECTURE

> **Tavira — Intelligent Travel Companion & Planner** — Multi-Agent Travel Intelligence Platform

---

## 1. Executive Summary

The Multi-Event Journey Planning engine enables users to input a single natural-language travel request describing multiple appointments, conferences, meetings, or leisure destinations across different dates and cities. Coordinated directly by the existing **Trip Planner Agent** (`trip_planner_agent`) without introducing an extra 14th agent, the system:

1. **Extracts** origin, multiple destinations, time windows, and event categories using a hybrid Groq LLM + deterministic natural language entity parsing engine.
2. **Sequences** each stage chronologically, guaranteeing spatial and temporal continuity.
3. **Executes per-hop travel tools** for every leg (SerpApi Google Flights, Claude Tools trains/stays, OSRM road routing).
4. **Embeds grounded contextual extras** (OpenStreetMap Overpass/Nominatim dining, cultural attractions, medical facilities, lounges) inside stages.
5. **Persists and versions** full journey records in MongoDB with optimistic concurrency and full audit trails.

---

## 2. Event Extraction Pipeline (`event-extractor.service.ts`)

The Event Extractor processes unconstrained natural language queries such as:
> *"Plan a trip from Hyderabad to Singapore for Fintech Summit from 15th to 18th Oct, then to Kuala Lumpur for Tech In Asia on 20th Oct, and back."*

```mermaid
flowchart TD
    A[Natural Language Travel Request] --> B[Hybrid Event Extractor]
    B --> C{Groq LLM Available?}
    C -->|Yes| D[Structured LLM JSON Extraction]
    C -->|Rate Limited / Timeout| E[Deterministic Regex & Grammar Fallback]
    D --> F[Global Geography & IATA Registry]
    E --> F
    F --> G[Chronological Ordering & Continuity Validation]
    G --> H[Validated ExtractedEvents Array]
```

### Key Extraction Capabilities:
- **Built-in Global Geography Registry**: Accurate coordinates and IATA airport codes for major international hubs (Hyderabad `HYD`, Singapore `SIN`, Kuala Lumpur `KUL`, Tokyo `TYO`/`HND`, Bangkok `BKK`, Mumbai `BOM`, Delhi `DEL`, Chennai `MAA`, Bengaluru `BLR`, etc.).
- **Relative Date Normalization**: Converts phrases such as `"tomorrow"`, `"next Monday"`, `"15th to 18th Oct"` into standard ISO `YYYY-MM-DD` strings.
- **Event Priority & Constraints**: Distinguishes fixed appointments (`isHardConstraint: true`) from flexible sightseeing.
- **Fail-Safe Ambiguity Handling**: If the user's input is vague (e.g. *"I want to travel somewhere next week"*), the extractor immediately returns `clarificationNeeded: true` and an interactive question rather than guessing.

---

## 3. Journey Synthesis & Orchestration (`journey-orchestrator.service.ts`)

The Journey Orchestrator links the extracted events into a cohesive, multi-stage Journey:

```
[Origin: HYD] 
    ↓ (Hop 0: Flight via SerpApi)
[Stage 1: Transit HYD -> SIN]
    ↓
[Stage 2: EVENT - Fintech Summit @ Singapore + Grounded Dining & Sights Extras]
    ↓ (Hop 1: Flight / Regional Rail)
[Stage 3: Transit SIN -> KUL]
    ↓
[Stage 4: EVENT - Tech In Asia @ Kuala Lumpur + Grounded Extras]
    ↓ (Hop 2: Return Flight via SerpApi)
[Stage 5: Return Transit KUL -> HYD]
```

### Stage Types Supported:
- `TRANSPORT`: Intercity flights, high-speed rail, or road transit between nodes.
- `EVENT`: Business meeting, summit, cultural event, or appointment at destination.
- `OVERNIGHT`: Hotel lodging when layover or inter-event gap spans overnight (> 10 hours).
- `LAYOVER`: Transit hub connection buffer with safety gates and visa feasibility.

