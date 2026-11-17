# TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — AGENT INTEGRATION MATRIX
## COMPLETE 13 DEDICATED AGENTS DIRECTORY & RUNTIME ARCHITECTURE

> **Architecture Overview:** Tavira — Intelligent Travel Companion & Planner operates 13 specialized autonomous travel agents orchestrated via **LangGraph.js**, backed by **Node.js 22+**, **TypeScript strict mode**, **Groq SDK** (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`), and authentic real-world travel APIs.

---

## 1. System Agent Master Directory

| # | Agent Name | Identifier | Primary Role | External APIs / Providers | Runtime Path | Test Suite |
|---|---|---|---|---|---|---|
| 1 | **Trip Planner Agent** | `trip_planner_agent` | Multi-day trip proposals & budget optimization | Open-Meteo, OSRM, Nominatim, Groq LLM | `src/agents/trip-planner/` | `tests/unit/trip-planner.test.ts` |
| 2 | **Destination Discovery Agent** | `destination_agent` | Climate, seasonality & destination exploration | Open-Meteo Live, Nominatim Geocoding | `src/agents/destination-agent/` | `tests/unit/destination.test.ts` |
| 3 | **Booking Agent** | `booking_agent` | Flight & hotel reservation gates, flight searches | SerpApi Google Flights, Amadeus GDS (OAuth) | `src/agents/booking-agent/` | `tests/unit/booking-agent-flight-search.test.ts` |
| 4 | **Itinerary Management Agent** | `itinerary_agent` | Chronological scheduling & transit routing | OSRM Routing Engine, Overpass POI | `src/agents/itinerary-agent/` | `tests/unit/itinerary.test.ts` |
| 5 | **Budget & Expense Agent** | `budget_agent` | Multi-currency conversions & ledger tracking | Frankfurter / ECB Live FX Rates | `src/agents/budget-agent/` | `tests/unit/budget.test.ts` |
| 6 | **Local Discovery Agent** | `local_discovery_agent` | Authentic hidden gems & neighborhood dining | OpenStreetMap Overpass, Nominatim | `src/agents/local-discovery-agent/` | `tests/unit/discovery-rsi.test.ts` |
| 7 | **Travel Companion / Local Guide** | `travel_companion_agent` | On-the-ground etiquette & transit pass rules | OSRM Transit, Consular Cultural DB | `src/agents/travel-companion-agent/` | `tests/unit/local-guide.test.ts` |
| 8 | **Safety Agent** | `safety_agent` | Multi-authority security & travel advisories | UK FCDO, MEA India, US State Dept, Australia | `src/agents/safety-agent/` | `tests/unit/safety-service.test.ts` |
| 9 | **Translator Agent** | `translator_agent` | Multilingual translation, menu/sign OCR | DeepL API, Groq Vision (`qwen/qwen3.8-27b`) | `src/agents/translator-agent/` | `tests/unit/translator.test.ts` |
| 10 | **Travel Disruption Agent** | `disruption_agent` | Delay, cancellation & weather alert monitoring | NOAA METAR Weather, Open-Meteo Alerts | `src/agents/disruption-agent/` | `tests/unit/disruption.test.ts` |
| 11 | **Travel Problem Solver Agent** | `problem_solver_agent` | Crisis triage, lost documents & specialist escalation | Global Emergency & Consular Mission Registry | `src/agents/problem-solver-agent/` | `tests/unit/problem-solver.test.ts` |
| 12 | **Personalization Agent** | `personalization_agent` | Travel DNA, preference learning & recursive refinement | MongoDB Traveler Profile, Groq LLM | `src/agents/personalization-agent/` | `tests/unit/personalization.test.ts` |
| 13 | **Voice Agent** | `voice_agent` | Conversational audio turns & speech synthesis | Groq Whisper Large v3, Native Speech TTS | `src/agents/voice-agent/` | `tests/unit/voice-agent.test.ts` |

---

## 2. Multi-Agent Orchestration & Communication

All 13 agents interact through the **LangGraph.js State Graph runtime**:
- **Shared State (`AgentState`):** Ingests traveler intent, trip context, messages, active constraints, and trace identifiers.
- **Supervisor Routing (`supervisor.graph.ts`):** Employs Groq LLM reasoning to classify incoming requests and route them to the optimal specialist agent.
- **Contract Enforcement:** All inter-agent inputs and outputs are validated via Zod schemas (`src/shared/contracts/agent-contracts.schema.ts`).
- **Audit Trails & Provenance:** Every response includes `AgentResponse.trace.agentName`, `traceId`, `durationMs`, and source data citations.

---

## 3. Multimodal Layover Orchestration Role Mapping

The **Intelligent Multimodal Layover Experience** uses the existing agents without introducing any new agents:

```mermaid
flowchart TD
    UserReq["User Journey Request / Flight Selection"] --> Booking["Booking Agent (Segment & Connection Detection)"]
    Booking --> Persona["Personalization Agent (Dietary & Walking DNA)"]
    Persona --> Safety["Safety Agent (Visa & Feasibility Gate)"]
    Safety --> Discovery["Local Discovery Agent (OSM Dining, Medical & Hub Amenities)"]
    Discovery --> Itinerary["Itinerary Agent (Chronological Timeline & Return Buffers)"]
    Itinerary --> Disruption["Disruption Agent (Delay & Weather Monitoring)"]
    Disruption --> Companion["Travel Companion (Concourse Etiquette & Passes)"]
    Companion --> FinalResp["LayoverExperienceResponse"]
```

1. **`booking_agent`:** Deconstructs multi-segment journeys, detects connection hubs, terminal changes, and self-transfers. Computes operational buffers (transfer, security, immigration, baggage, boarding).
2. **`personalization_agent`:** Injects traveler dietary requirements (e.g. Vegetarian, Halal), walking tolerance, and pace.
3. **`safety_agent`:** Determines feasibility status (`SAFE_TO_EXPLORE`, `CAUTION`, `STAY_NEAR_HUB`, `DO_NOT_LEAVE_HUB`) and sets the `returnToHubBy` deadline.
4. **`local_discovery_agent`:** Queries live OpenStreetMap for dining, emergency medical facilities, and sights within transit range.
5. **`itinerary_agent`:** Constructs the step-by-step layover schedule with arrival procedures, excursions, meal times, return transit, and boarding clearance.
6. **`disruption_agent`:** Flags flight delays or airport ground stops that jeopardize onward connections.
7. **`travel_companion_agent`:** Recommends transit tickets, local payment norms, and concourse navigation tips.

