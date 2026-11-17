# Tavira — Intelligent Travel Companion & Planner

[![Node Version](https://img.shields.io/badge/Node.js-22%2B-green.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7+-blue.svg)](https://www.typescriptlang.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5.2+-black.svg)](https://fastify.dev/)
[![LangGraph.js](https://img.shields.io/badge/LangGraph.js-0.2.45-orange.svg)](https://langchain-ai.github.io/langgraphjs/)
[![Groq SDK](https://img.shields.io/badge/Groq%20SDK-1.6.0-red.svg)](https://console.groq.com/)
[![Vitest](https://img.shields.io/badge/Tests-Passing-brightgreen.svg)](https://vitest.dev/)
[![ESLint](https://img.shields.io/badge/ESLint-Clean-blueviolet.svg)](https://eslint.org/)

> **Tavira — Intelligent Travel Companion & Planner**: Production-grade, API-first travel intelligence platform orchestrating **13 specialized travel agents** with **LangGraph.js**, **Groq SDK** (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`), **SerpApi Google Flights**, and **Fastify** in **100% strict TypeScript**. Fully decoupled from any frontend.

---

## 1. Registered 13 Specialized Travel Agents

The engine implements and orchestrates 13 autonomous travel intelligence agents:

| # | Agent Name | System Identifier | Functional Domain | Primary External Data Sources |
|---|------------|-------------------|-------------------|--------------------------------|
| 1 | **Trip Planner Agent** | `trip_planner_agent` | Multi-day trip proposals & budget optimization | Open-Meteo, OSRM, Nominatim, Groq LLM |
| 2 | **Destination Discovery Agent** | `destination_agent` | Climate, seasonality & destination exploration | Open-Meteo, OSM Nominatim, SafetyAgent |
| 3 | **Booking Agent** | `booking_agent` | Flight & hotel reservation gates | SerpApi Google Flights, Amadeus GDS |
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

## 2. Technology Stack & External Integrations

- **Runtime**: Node.js 22+ (TypeScript Strict Mode)
- **Web Framework**: Fastify 5.2.1, `@fastify/cors`, `@fastify/websocket`, `@fastify/multipart`
- **Documentation**: Fastify Swagger & Swagger UI (`http://localhost:4000/docs`)
- **Orchestration**: LangGraph.js 0.2.45 (`@langchain/langgraph`, `@langchain/core`)
- **Primary AI Provider**: Groq Cloud SDK 1.6.0 (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`)
- **Flight Discovery**: SerpApi Google Flights Engine
- **Companion Tools**: Claude Internal Tools Service (`http://localhost:3000`)
- **Databases**: MongoDB (persistence), Redis (caching & rate-limiting)
- **Zero-Key Open APIs**: Open-Meteo, OSRM Routing, OpenStreetMap Nominatim, Frankfurter ECB FX

---

## 3. Quickstart & Verification Commands

### 3.1 Install Dependencies
```bash
npm install
```

### 3.2 Build Backend
```bash
npm run build
```

### 3.3 Run Tests & Verification
```bash
# 1. Fast-Path Backend API Smoke Test (13 automated checks)
npm run smoke:api

# 2. Live Network Verification of all External Travel APIs
npm run verify:apis

# 3. Cross-Service Test with Claude Tools Server (Port 3000 -> 4000)
npx tsx scripts/cross-service-test.ts

# 4. Complete Vitest Integration Test Suite
npx vitest run tests/integration/

# 5. Lint & Formatting Checks
npm run lint
npm run format:check
```

### 3.4 Start Server
```bash
# Development Mode (auto-reloading with tsx)
npm run dev

# Production Mode
node dist/server.js
```
The server listens on **Port 4000** (`http://localhost:4000`).  
Interactive Swagger documentation is live at **`http://localhost:4000/docs`**.

---

## 4. Postman Collection

Ready-to-import Postman collection and environment files are provided in `postman/`:
- Collection: `postman/Journey_AI_Engine.postman_collection.json`
- Environment: `postman/Journey_AI_Engine.local.postman_environment.json`

Run with Newman:
```bash
npx newman run postman/Journey_AI_Engine.postman_collection.json -e postman/Journey_AI_Engine.local.postman_environment.json
```

---

## 5. Docker Deployment

```bash
# Start backend, MongoDB, and Redis
docker compose up -d --build

# View logs
docker compose logs -f backend
```
