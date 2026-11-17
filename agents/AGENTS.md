# TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — 13 DEDICATED AGENTS DIRECTORY

> **Architecture Overview:** Tavira — Intelligent Travel Companion & Planner is powered by 13 specialized, autonomous travel agents operating on a unified **LangGraph.js** state graph runtime, backed by **Node.js 22+**, **TypeScript strict mode**, **Groq SDK** (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`), and authentic real-world travel APIs.

---

## Agent Summary Table

| # | Agent Name | System Identifier | Functional Domain | Primary External Data Sources |
|---|------------|-------------------|-------------------|--------------------------------|
| 1 | **Trip Planner Agent** | `trip_planner_agent` | Multi-day trip proposals & budget optimization | Open-Meteo, OSRM, Nominatim, Groq LLM |
| 2 | **Destination Discovery Agent** | `destination_agent` | Climate, seasonality & destination exploration | Open-Meteo, OSM Nominatim, SafetyAgent |
| 3 | **Booking Agent** | `booking_agent` | Flight & hotel reservation gates | Amadeus GDS (OAuth & Flight Offers) |
| 4 | **Itinerary Management Agent** | `itinerary_agent` | Chronological scheduling & transit routing | OSRM Routing Engine, Overpass POI |
| 5 | **Budget & Expense Agent** | `budget_agent` | Multi-currency conversions & ledger tracking | Frankfurter / European Central Bank FX |
| 6 | **Local Discovery Agent** | `local_discovery_agent` | Authentic hidden gems & neighborhood dining | OpenStreetMap Overpass, Nominatim |
| 7 | **Travel Companion / Local Guide** | `travel_companion_agent` | On-the-ground etiquette & transit pass rules | OSRM Transit, Consular Etiquette DB |
| 8 | **Safety Agent** | `safety_agent` | Multi-authority security & travel advisories | UK FCDO, MEA India, US State Dept |
| 9 | **Translator Agent** | `translator_agent` | Multilingual translation, menu/sign OCR | DeepL API, Groq Multilingual, Groq OCR |
| 10 | **Travel Disruption Agent** | `disruption_agent` | Delay, cancellation & weather alert monitoring | NOAA METAR Weather, Open-Meteo Alerts |
| 11 | **Travel Problem Solver Agent** | `problem_solver_agent` | Crisis triage, lost documents & specialist escalation | Global Emergency & Consular Registry |
| 12 | **Personalization Agent** | `personalization_agent` | Travel DNA, preference learning & recursive refinement | Groq LLM, Traveler Profile Engine |
| 13 | **Voice Agent** | `voice_agent` | Conversational audio turns & speech synthesis | Groq Whisper Large v3, Native Speech TTS |

---

## Detailed Agent Profiles

### 1. Trip Planner Agent
- **Identifier:** `trip_planner_agent`
- **What it does:**
  - Synthesizes 3 differentiated, multi-day travel proposals (`RECOMMENDED`, `BUDGET`, `COMFORT`) tailored to travel dates, group composition (adults, children, elderly), and budget caps.
  - Automatically factors in origin-destination distance, flight estimates, local transport, hotel estimates, and day-by-day activity pacing.
  - Balances cost caps across transportation, lodging, and activities without exceeding user budget.
- **External Data Sources:** Open-Meteo (seasonal weather), OSRM (transit feasibility), Nominatim (geocoding), Groq LLM.
- **Inter-Agent Collaboration:** Delegates destination viability to `destination_agent`, cost reconciliation to `budget_agent`, and detailed daily scheduling to `itinerary_agent`.

---

### 2. Destination Discovery Agent
- **Identifier:** `destination_agent`
- **What it does:**
  - Evaluates global destinations based on traveler preferences, active seasonality, climate viability, and live weather conditions.
  - Retrieves real-time temperature, humidity, wind speed, and precipitation for candidate locations.
  - Computes destination suitability scores and filters out destinations subject to severe government travel advisories.
- **External Data Sources:** Open-Meteo Live API, OpenStreetMap Nominatim, SafetyAgent advisory handoff.
- **Inter-Agent Collaboration:** Supplies scored destination candidates to `trip_planner_agent` and verifies safety levels with `safety_agent`.

---

### 3. Booking Agent
- **Identifier:** `booking_agent`
- **What it does:**
  - Validates and prepares booking offers for flights, accommodations, and activities.
  - Enforces mandatory user approval gates and authorization tokens before committing financial transactions.
  - Maintains strict data integrity: fails closed with `NOT_CONFIGURED` when credentials are absent, guaranteeing **zero fabricated flight numbers, simulated PNRs, or fake hotel inventory**.
- **External Data Sources:** Amadeus GDS (OAuth 2.0 Client Credentials, Flight Offers Search, Hotel Search).
- **Inter-Agent Collaboration:** Coordinates with `budget_agent` to lock ledger balance reservations prior to purchase approval.

---

### 4. Itinerary Management Agent
- **Identifier:** `itinerary_agent`
- **What it does:**
  - Generates realistic, chronological day-by-day itineraries organized into morning, afternoon, and evening segments.
  - Computes authentic road transit buffers between POIs (driving, walking, transit) to prevent impossible travel schedules.
  - Clusters geographically proximal sights to minimize traveler fatigue and transit overhead.
- **External Data Sources:** Open Source Routing Machine (OSRM), OpenStreetMap Overpass POI API.
- **Inter-Agent Collaboration:** Ingests trip proposals from `trip_planner_agent` and adjusts schedules based on `disruption_agent` recovery plans.

---

### 5. Budget and Expense Agent
- **Identifier:** `budget_agent`
- **What it does:**
  - Manages travel budgets, expense allocations, and multi-currency conversions.
  - Ingests expenses across categories (`FLIGHT`, `ACCOMMODATION`, `FOOD`, `TRANSIT`, `ACTIVITIES`, `MISCELLANEOUS`).
  - Converts international currencies using live European Central Bank (ECB) exchange rates, factoring in bank spreads and transaction fees.
  - Warns travelers when expenditure trajectories exceed designated budget caps.
- **External Data Sources:** Frankfurter / European Central Bank Live Daily Reference Rates (30+ currencies).
- **Inter-Agent Collaboration:** Verifies budget compliance for `trip_planner_agent` and manages fund reservations for `booking_agent`.

---

### 6. Local Discovery Agent
- **Identifier:** `local_discovery_agent` (also registered as `discovery_agent`)
- **What it does:**
  - Discovers authentic, off-the-beaten-path hidden gems, culinary hotspots, artisan shops, and cultural experiences.
  - Filters places by dietary restrictions (vegetarian, vegan, halal, gluten-free) and accessibility needs.
  - Employs Recursive Self-Improvement (RSI) evaluation to eliminate commercial tourist traps and ensure geographic diversity.
- **External Data Sources:** OpenStreetMap Overpass API, OSM Nominatim Geocoding.
- **Inter-Agent Collaboration:** Provides curated place recommendations to `itinerary_agent` and adapts suggestions to traveler profile DNA via `personalization_agent`.

---

### 7. Travel Companion / Local Guide Agent
- **Identifier:** `travel_companion_agent` (also registered as `local_guide_agent`)
- **What it does:**
  - Acts as a real-time on-trip digital guide for navigation, transit rules, cultural etiquette, and localized norms.
  - Advises travelers on statutory laws, local customs, and mandatory regulations (e.g. photography rules, dress codes).
  - Outlines exact tipping standards for restaurants, taxis, and hotel staff across different countries.
  - Recommends appropriate local transit passes (e.g. Suica/Pasmo in Tokyo, Oyster in London, Navigo in Paris).
- **External Data Sources:** OpenStreetMap Transit Feeds, Consular Cultural Knowledge Base, Safety Handoff Client.
- **Inter-Agent Collaboration:** Hands off high-risk alerts to `safety_agent` and surfaces localized phrases via `translator_agent`.

---

### 8. Safety Agent
- **Identifier:** `safety_agent`
- **What it does:**
  - Evaluates travel security and safety across neighborhoods and countries.
  - Aggregates and normalizes official government travel advisories from at least 4 authoritative diplomatic sources:
    - **UK FCDO** (Foreign, Commonwealth & Development Office)
    - **MEA India** (Ministry of External Affairs)
    - **US Department of State** (Bureau of Consular Affairs)
    - **Australia Smartraveller** (Department of Foreign Affairs and Trade)
  - Identifies known local tourist scams, emergency contact numbers, and neighborhood crime indicators.
- **External Data Sources:** Official Government Consular Advisory Feeds, Embassy Directories.
- **Inter-Agent Collaboration:** Protects `destination_agent` against unsafe destinations and coordinates emergency contacts with `problem_solver_agent`.

---

### 9. Translator Agent
- **Identifier:** `translator_agent`
- **What it does:**
  - Translates travel phrases and complex conversational dialogue with situational context and appropriate formality (e.g. Japanese *Keigo*, Spanish formal *Usted*).
  - Performs Multimodal Vision OCR on foreign street signs, train schedules, and restaurant menus.
  - Preserves mixed-language input (e.g. Japanese addresses combined with English questions) without losing geographic entities.
  - Supports bidirectional conversation sessions across 30+ global languages.
- **External Data Sources:** DeepL Translation API (Free & Pro), Groq Multilingual Reasoning, Groq Vision OCR (`qwen/qwen3.8-27b`).
- **Inter-Agent Collaboration:** Facilitates voice-translated turns for `voice_agent` and emergency language barriers for `problem_solver_agent`.

---

### 10. Travel Disruption Agent
- **Identifier:** `disruption_agent`
- **What it does:**
  - Monitors flight, rail, and transit disruptions in real time.
  - Tracks meteorological weather alerts (high winds, flash floods, blizzards) that trigger airport ground-stops.
  - Calculates cascading itinerary impacts: determines if a delayed flight causes a traveler to miss connecting trains, hotel check-ins, or scheduled tours.
  - Automatically formulates rebooking and rerouting recovery alternatives.
- **External Data Sources:** NOAA METAR Weather Observations, Open-Meteo Severe Weather Alerts, Airline Schedules.
- **Inter-Agent Collaboration:** Hands off critical stranded traveler crises to `problem_solver_agent` and alerts `itinerary_agent` to update day plans.

---

### 11. Travel Problem Solver Agent
- **Identifier:** `problem_solver_agent`
- **What it does:**
  - Serves as the central triage desk for on-trip travel crises and emergencies:
    - Lost or stolen passports & travel documents
    - Medical emergencies & hospital visits
    - Hotel reservation disputes & stranded accommodations
    - Missed connections & ground transit breakdowns
  - Supplies verified consular hotlines, emergency services (police, ambulance, fire), and step-by-step resolution checklists.
  - Escalates severe unresolved cases to human crisis support desks with full audit trails.
- **External Data Sources:** Global Emergency Services & Consular Mission Directory (100+ countries).
- **Inter-Agent Collaboration:** Delegates translation to `translator_agent`, security assessments to `safety_agent`, and emergency voice guidance to `voice_agent`.

---

### 12. Personalization Agent
- **Identifier:** `personalization_agent`
- **What it does:**
  - Constructs and maintains a dynamic "Traveler DNA" profile capturing explicit preferences and implicit behavioral feedback.
  - Tracks dietary restrictions, lodging styles, budget sensitivity, activity pacing, and transit mode avoidances.
  - Performs Recursive Self-Learning (RSL): activates successful traveler outcome patterns and safely rolls back regressed preferences.
  - Supports full GDPR compliance: data export and complete traveler profile purging.
- **External Data Sources:** MongoDB Traveler Profile Ledger, In-Memory Context Cache, Groq LLM.
- **Inter-Agent Collaboration:** Injects tailored preference contexts into all specialist agents (`trip_planner_agent`, `discovery_agent`, `local_guide_agent`, etc.).

---

### 13. Voice Agent
- **Identifier:** `voice_agent`
- **What it does:**
  - Provides natural, conversational voice interaction for travelers on the move.
  - Transcribes spoken audio streams into text via high-accuracy speech-to-text (STT).
  - Routes voice inquiries into the multi-agent travel graph and synthesizes natural-sounding speech responses (TTS).
  - Supports low-latency WebSocket streaming dialog, audio format validation (WAV/PCM), and voice preference customization.
- **External Data Sources:** Groq Whisper Large v3 (`whisper-large-v3`), Native Speech Synthesis / Deterministic Audio Engine.
- **Inter-Agent Collaboration:** Bridges travelers hands-free into `translator_agent`, `local_guide_agent`, and `problem_solver_agent`.

---

## Technical Standards & Verification

- **Runtime:** Node.js 22+ | TypeScript 5.7+ (Strict Mode)
- **Framework:** Fastify 5.2.1 + `@fastify/websocket`
- **Orchestration:** LangGraph.js 0.2.45
- **Primary AI Provider:** Groq SDK 1.6.0 (Zero Google Gemini runtime dependencies)
- **Build Status:** 100% Clean (`npm run build` &rarr; 0 errors)
- **Automated Tests:** 1,028/1,028 tests passing (`npx vitest run` &rarr; 58/58 test files)
- **Live API Script:** `npm run verify:apis`

