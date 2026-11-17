# TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — BACKEND-ONLY ARCHITECTURE SPECIFICATION

> **System Status:** 100% Backend-Only, API-First Multi-Agent Architecture.  
> **Runtime Environment:** Node.js 22+ | TypeScript 5.7+ (Strict Mode) | Fastify 5.2.1 | LangGraph.js 0.2.45 | Groq SDK 1.6.0  
> **Documentation Endpoint:** `http://localhost:4000/docs` (Interactive OpenAPI Swagger UI)

---

## 1. Executive Summary

Tavira — Intelligent Travel Companion & Planner operates strictly as a headless, API-first travel intelligence backend. All frontend directories (`frontend/`), UI components, client-side bundles, and Vite build pipelines have been removed. The system is accessible via REST APIs, WebSocket streaming endpoints, Postman collections, and automated command-line scripts.

The core travel intelligence graph is powered by **13 specialized, autonomous agents** orchestrated on a state graph runtime backed by **Groq Cloud LLM** (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`), **SerpApi Google Flights**, **OpenStreetMap Overpass/Nominatim**, **OSRM Routing Engine**, **Frankfurter / ECB FX**, and **Claude Tools Companion Services**.

---

## 2. System Architecture Diagram

```
+---------------------------------------------------------------------------------------------------+
|                                     CLIENTS & CONSUMERS                                           |
|   +-----------------------+   +----------------------+   +------------------+   +-------------+   |
|   | Postman / Insomnia    |   | curl / HTTP Scripts  |   | Claude Tool Host |   | Voice WS/App|   |
|   +-----------------------+   +----------------------+   +------------------+   +-------------+   |
+---------------------------------------------------------------------------------------------------+
                                            |
                                            v (HTTP / REST / WebSocket)
+---------------------------------------------------------------------------------------------------+
|                        FASTIFY API GATEWAY (Port 4000) & CLAUDE COMPANION (Port 3000)             |
|   - Security & Headers: Helmet, Rate Limiter (150 rpm), CORS ('*')                                |
|   - Documentation: Interactive OpenAPI Swagger UI (`/docs`, `/docs/json`)                         |
|   - Error Handling: Centralized JourneyError, Fail-Closed Structured Diagnostics                  |
|   - Routes: `/run`, `/api/v1/flights/*`, `/api/v1/layover/*`, `/api/v1/agents/*`, `/internal/*`   |
+---------------------------------------------------------------------------------------------------+
                                            |
                                            v
+---------------------------------------------------------------------------------------------------+
|                           LANGGRAPH.JS UNIFIED MULTI-AGENT STATE GRAPH                            |
|                                                                                                   |
|   [ Intent Classification & Supervisor Dispatch Node ] <---> [ Personalization Context Cache ]     |
|                                     |                                                             |
|   +---------------------------------+---------------------------------+                           |
|   |                                 |                                 |                           |
|   v                                 v                                 v                           |
| 1. Trip Planner (`trip_planner`)  6. Local Discovery (`discovery`) 10. Disruption (`disruption`)   |
| 2. Destination (`destination`)    7. Local Guide (`local_guide`)   11. Problem Solver (`problem`) |
| 3. Booking Agent (`booking`)      8. Safety Agent (`safety`)       12. Personalization (`persona`)|
| 4. Itinerary Agent (`itinerary`)  9. Translator (`translator`)     13. Voice Agent (`voice_agent`)|
| 5. Budget Agent (`budget`)                                                                        |
+---------------------------------------------------------------------------------------------------+
                                            |
                                            v
+---------------------------------------------------------------------------------------------------+
|                        AUTHENTIC DATA PROVIDERS & PERSISTENCE LAYER                               |
|   +--------------------+  +----------------------+  +---------------------+  +-----------------+  |
|   | Groq Cloud SDK     |  | SerpApi Flights      |  | Open-Meteo & OSRM   |  | DeepL API       |  |
|   | (LLM/Vision/STT)   |  | (Live Google Flights)|  | (Road/Walk Routing) |  | (Translation)   |  |
|   +--------------------+  +----------------------+  +---------------------+  +-----------------+  |
|   +--------------------+  +----------------------+  +---------------------+  +-----------------+  |
|   | MongoDB Database   |  | Redis LRU Cache      |  | Frankfurter ECB FX  |  | Consular Feeds  |  |
|   | (Sessions/Profiles)|  | (FX, Geocoding Cache)|  | (Live Reference FX) |  | (FCDO/MEA/State)|  |
|   +--------------------+  +----------------------+  +---------------------+  +-----------------+  |
+---------------------------------------------------------------------------------------------------+
```

---

## 3. Directory Layout (Backend-Only)

```
c:\Users\pulig\OneDrive\Desktop\Travel\
├── src/
│   ├── agents/                   # All 13 Dedicated Agent Implementations
│   │   ├── trip-planner/         # Agent 1: Multi-proposal budget & schedule synthesis
│   │   ├── destination-agent/    # Agent 2: Weather & climate feasibility
│   │   ├── booking-agent/        # Agent 3: Booking gates & SerpApi/Amadeus integration
│   │   ├── itinerary-agent/      # Agent 4: Chronological day-by-day scheduling
│   │   ├── budget-agent/         # Agent 5: ECB multi-currency conversions & ledger
│   │   ├── local-discovery-agent/# Agent 6: Overpass/Nominatim hidden gems & dining
│   │   ├── travel-companion-agent/# Agent 7: Local rules, etiquette, transit passes
│   │   ├── safety-agent/         # Agent 8: Diplomatic consular advisories (FCDO, MEA, US)
│   │   ├── translator-agent/     # Agent 9: Multilingual translation & Vision OCR
│   │   ├── disruption-agent/     # Agent 10: Delay tracking, METAR, & re-routing
│   │   ├── problem-solver-agent/ # Agent 11: Crisis triage, lost documents, escalation
│   │   ├── personalization-agent/# Agent 12: Traveler DNA profiles & preference learning
│   │   └── voice-agent/          # Agent 13: Whisper STT, Native TTS, & WebSocket turns
│   ├── api/                      # Fastify REST & WebSocket Routes
│   │   ├── routes/               # Modular route plugins (agents, flights, layover, voice, etc.)
│   │   └── schemas/              # Request & response validation schemas
│   ├── config/                   # Strongly typed environment configuration
│   ├── core/                     # Structured Pino logging, errors, and lifecycle hooks
│   ├── database/                 # MongoDB client & Redis distributed caching
│   ├── integrations/             # External client adapters (Groq, SerpApi, Claude Tools, OSRM)
│   ├── orchestration/            # LangGraph state machine, supervisor, & intent routing
│   ├── runtime/                  # Business services (Layover orchestrator, Personalization)
│   ├── shared/                   # Shared Zod contracts, schemas, & TypeScript interfaces
│   ├── voice/                    # Audio validation, WebSocket handlers, & streaming
│   ├── app.ts                    # Fastify application factory & Swagger registration
│   └── server.ts                 # Server startup, port listening, & lifecycle orchestration
├── docs/                         # OpenAPI specs, architecture, & testing documentation
│   └── api/
│       └── openapi.json          # Complete OpenAPI 3.1 schema specification
├── postman/                      # Ready-to-import Postman Collection & Local Environment
│   ├── Journey_AI_Engine.postman_collection.json
│   └── Journey_AI_Engine.local.postman_environment.json
├── scripts/                      # Automated command-line verification scripts
│   ├── api-smoke-test.ts         # Fast-path verification of all 13 core capabilities
│   ├── cross-service-test.ts     # Verification with Claude Tools on Port 3000
│   └── verify-live-apis.ts       # Network check for all external travel APIs
├── tests/                        # Vitest Unit and Integration Test Suites
│   ├── fixtures/                 # Audio fixtures & offline test responses
│   ├── integration/              # 27 end-to-end integration test suites
│   └── unit/                     # Focused domain logic tests
├── docker-compose.yml            # Backend, MongoDB, & Redis production stack
├── Dockerfile                    # Multi-stage production container build
├── package.json                  # Root npm configuration (zero frontend dependencies)
└── tsconfig.json                 # Strict TypeScript configuration
```

---

## 4. Key Architectural Standards

1. **Zero UI Runtime Overhead:** Zero React dependencies, zero Vite development processes, zero CSS bundlers.
2. **Honest Fail-Closed Data Policy:** If external providers lack credentials (e.g. Amadeus), the engine fails closed with structured `NOT_CONFIGURED` or `UNAVAILABLE` errors. It guarantees **zero simulated PNRs, fake flight numbers, or hallucinated hotel rooms**.
3. **Dual-Port Orchestration:**
   - Fastify Multi-Agent Engine: Port `4000` (configurable via `APP_PORT`).
   - Claude Tools Companion Service: Port `3000` (configurable via `CLAUDE_TOOL_PORT`).
4. **Interactive Documentation:** Fastify serves live Swagger UI at `http://localhost:4000/docs` backed by `docs/api/openapi.json`.

