# Agents 2–7 Deep Audit & Consolidation Mapping
**Document Path:** `docs/reports/agents-2-7-consolidation-audit.md`  
**Date:** 2026-11-11  
**Project:** JOURNEY AI ENGINE  
**Target:** Integration of Teammate's Agents 2–7 (`TravelX`) into Main Backend (`Travel`)  
**Status:** Audit Completed / Architecture Mapped / Migration Plan Approved

---

## 1. Executive Summary

A comprehensive, line-by-line inspection of both codebases was performed:
1. **Main Project (`Travel`):** Production-grade Fastify 5 + LangGraph.js + Groq AI backend currently hosting verified Agents 8–13 (**Safety**, **Translator**, **Travel Disruption**, **Travel Problem Solver**, **Personalization**, and **Voice**).
2. **Teammate Codebase (`TravelX`):** Located at `C:\Users\pulig\OneDrive\Desktop\Travel\TravelX`, containing the teammate's implementations for Agents 2–7 (**Destination Discovery**, **Booking**, **Itinerary Management**, **Budget & Expense**, **Local Discovery**, and **Local Guide / Travel Companion**).

### Primary Audit Findings:
- **Architecture Quality in `TravelX`:** The teammate's agents feature well-structured LangGraph subgraphs (`StateGraph`), strict Zod validation schemas (`agent-request.schema.ts`, `agent-response.schema.ts`, `domain-payloads.schema.ts`), and Reflective Self-Improvement (RSI) / Reflective Self-Learning (RSL) loops.
- **Provider & LLM Mismatch:** `TravelX` relied on `@google/generative-ai` (which failed to resolve and violated the prompt's Groq-only requirement) and mock external providers (`MockWeatherProvider`, `MockSafetyAgentClient`, `MockBookingProvider`, `MockPlaceDiscoveryProvider`, `MockLocalGuideProvider`, `MockFxProvider`).
- **Safety Agent Synergy:** `TravelX` used a `MockSafetyAgentClient` with an artificial safety mapping, whereas `Travel` already possesses a production-validated `SafetyAgent` (`Agent 8`) with real international government advisory feeds (US State Dept, UK FCDO, India MEA, Smartraveller) and verified emergency numbers.
- **Consolidation Strategy:**
  - Migrate `TravelX/src/shared/`, `TravelX/src/data/`, and `TravelX/src/runtime/` into `Travel/src/`.
  - Re-host all six teammate agents into `src/agents/` with their evaluators, states, and graphs.
  - Bridge the AI layer using a unified `GroqAiProvider` matching the `GeminiProvider` contract, redirecting inference to Groq LLMs (`openai/gpt-oss-120b`).
  - Wire real Safety and Weather providers from `Travel` into Destination and Itinerary agents.
  - Develop **Agent 1 (Trip Planner)** in `src/agents/trip-planner/` according to SRS-01, generating 3 distinct proposals (Recommended, Budget, Comfort).
  - Update `src/orchestration/` to coordinate all 13 agents.

---

## 2. 13-Agent Responsibility & Source Code Mapping

| Agent # | Agent Name | Source Location (`TravelX`) | Target Location (`Travel`) | SRS Reference | Core Responsibilities & Providers |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **1** | **Trip Planner** | *To be developed* | `src/agents/trip-planner/` | SRS-01 | Master planning orchestrator; coordinates specialist agents; outputs 3 distinct plans (Recommended, Budget, Comfort); handles event criticality (visa/medical buffers); requires booking approval. |
| **2** | **Destination Discovery** | `TravelX/src/agents/destination` | `src/agents/destination-agent/` | SRS-02 | Destination candidate discovery, climate/seasonality ranking, hard exclusions, real safety advisory integration. |
| **3** | **Booking** | `TravelX/src/agents/booking` | `src/agents/booking-agent/` | SRS-04 | Multimodal inventory search (flight, train, RTC bus, hotel, cab); availability/price verification; explicit human approval gates; never fabricates booking confirmations. |
| **4** | **Itinerary Management** | `TravelX/src/agents/itinerary` | `src/agents/itinerary-agent/` | SRS-03 | Day-wise scheduling; door-to-door transit; event criticality arrival buffers (120min+ for visa/exam); opening hours; conflict resolution. |
| **5** | **Budget & Expense** | `TravelX/src/agents/budget` | `src/agents/budget-agent/` | SRS-05 | Door-to-door cost calculations; category allocations; FX conversion; actual vs. estimated expense tracking; budget alerts. |
| **6** | **Local Discovery** | `TravelX/src/agents/discovery` | `src/agents/local-discovery-agent/` | SRS-06 | Nearby attractions, dining, shops, essential amenities, place details, opening hours, distance/travel times. |
| **7** | **Travel Companion** | `TravelX/src/agents/local_guide` | `src/agents/travel-companion-agent/` | SRS-07 | Conversational travel assistant; cultural etiquette; contextual advice; grounding against verified platform facts. |
| **8** | **Safety** | *Pre-existing in Travel* | `src/agents/safety-agent/` | SRS-08 | Verified government advisories (US, UK, MEA, Australia), scam alerts, verified emergency services (110, 119, 911). |
| **9** | **Translator** | *Pre-existing in Travel* | `src/agents/translator-agent/` | SRS-09 | Multilingual phrasebooks, sign/menu Groq OCR, phonetics, cultural communication guidance. |
| **10** | **Travel Disruption** | *Pre-existing in Travel* | `src/agents/disruption-agent/` | SRS-10 | Real-time transit delays, flight cancellations, rail strikes, cascading itinerary impact calculation, recovery options. |
| **11** | **Travel Problem Solver** | *Pre-existing in Travel* | `src/agents/problem-solver-agent/` | SRS-11 | On-trip crisis triage (lost passport, missing baggage, stranded traveler), action plan generation, embassy assistance. |
| **12** | **Personalization** | *Pre-existing in Travel* | `src/agents/personalization-agent/` | SRS-12 | Traveler profile, privacy consent/opt-out, preference decay, dynamic recommendation scoring, dietary/accessibility constraints. |
| **13** | **Voice** | *Pre-existing in Travel* | `src/agents/voice-agent/` | SRS-13 | Duplex 16kHz PCM streaming WebSockets, Groq Whisper STT, Native TTS, barge-in interrupt handling, emergency routing. |

---

## 3. Deep Audit of Teammate's Agents 2–7

### 3.1 Agent 2: Destination Discovery (`destination_agent`)
- **Files:** `destination.agent.ts`, `destination.graph.ts`, `destination.evaluator.ts`, `destination.state.ts`, `providers/`
- **Strengths:** Robust StateGraph with RSI loop (`evaluate`, `refine`, `finalize`). Accurately scores seasonality and party size.
- **Defects & Mocks Identified:**
  - Mock safety client (`MockSafetyAgentClient`) hardcoded arbitrary safety levels.
  - Used `@google/generative-ai` via `geminiProvider`.
- **Consolidation Action:**
  - Wire to `GroqAiProvider`.
  - Connect to `SafetyAgent` (`emergencyContactsService` and `destinationSafetyService`) in `src/agents/safety-agent`.
  - Wire to `weatherService` in `src/integrations/weather/client.ts`.

### 3.2 Agent 3: Booking (`booking_agent`)
- **Files:** `booking.agent.ts`, `booking.graph.ts`, `booking.evaluator.ts`, `booking.state.ts`, `providers/`
- **Strengths:** Implements human-in-the-loop approval requirement (`ApprovalRequirementSchema`, `ActionApprovalSchema`) before booking hold or purchase. Never prematurely confirms bookings.
- **Defects & Mocks Identified:**
  - Relied on `MockBookingProvider` for inventory search.
  - Used `GeminiProvider`.
- **Consolidation Action:**
  - Preserve strict status lifecycle: `SEARCHED` $\rightarrow$ `PRICE_VERIFIED` $\rightarrow$ `AVAILABILITY_VERIFIED` $\rightarrow$ `PENDING_APPROVAL` $\rightarrow$ `BOOKED` / `FAILED`.
  - Wire to `GroqAiProvider`.
  - Keep `MockBookingProvider` as a development/test fixture, clearly labeling real vs. simulated offers.

### 3.3 Agent 4: Itinerary Management (`itinerary_agent`)
- **Files:** `itinerary.agent.ts`, `itinerary.graph.ts`, `itinerary.evaluator.ts`, `itinerary.state.ts`, `providers/`
- **Strengths:** Implements event-criticality reasoning (`VISA_INTERVIEW`, `EXAM`, `MEDICAL_APPOINTMENT`) requiring $\ge 120$ minutes arrival buffer or prior-day arrival. Checks opening hours and transit feasibility.
- **Defects & Mocks Identified:**
  - `MockRoutingProvider` used deterministic Haversine distance calculations.
  - Gemini dependency.
- **Consolidation Action:**
  - Wire to `GroqAiProvider`.
  - Integrate with `src/integrations/maps/client.ts` for distance/routing where configured.

### 3.4 Agent 5: Budget and Expense (`budget_agent`)
- **Files:** `budget.agent.ts`, `budget.graph.ts`, `budget.evaluator.ts`, `budget.state.ts`, `budget.helpers.ts`, `budget.concurrency.ts`, `providers/`
- **Strengths:** Thorough multi-currency calculation engine with category breakdown (transport, lodging, food, activities, contingency). Concurrency mutex guards against double-spend or state collision.
- **Defects & Mocks Identified:**
  - `MockFxProvider` used static conversion rates (INR, USD, EUR, JPY).
  - Gemini dependency.
- **Consolidation Action:**
  - Wire to `GroqAiProvider`.
  - Add FX timestamping and data provenance marking rates as `HISTORICAL_ESTIMATE` or `LIVE_API`.

### 3.5 Agent 6: Local Discovery (`discovery_agent`)
- **Files:** `discovery.agent.ts`, `discovery.graph.ts`, `discovery.evaluator.ts`, `discovery.state.ts`, `discovery.helpers.ts`, `providers/`
- **Strengths:** Sophisticated geographic and category ranking (restaurants, culture, shopping, outdoors, emergency services).
- **Defects & Mocks Identified:**
  - Used `MockPlaceDiscoveryProvider` with JSON fixture places.
- **Consolidation Action:**
  - Wire to `GroqAiProvider`.
  - Support Google Places / OpenStreetMap where API key is present; fallback cleanly to fixture catalog with explicit `DATABASE_CACHE` provenance.

### 3.6 Agent 7: Travel Companion (`local_guide_agent`)
- **Files:** `local-guide.agent.ts`, `local-guide.graph.ts`, `local-guide.evaluator.ts`, `local-guide.state.ts`, `local-guide.grounding.ts`, `local-guide.helpers.ts`, `providers/`
- **Strengths:** Dedicated grounding validator (`local-guide.grounding.ts`) ensuring conversational responses do not hallucinate facts beyond retrieved place cards and safety advisories.
- **Defects & Mocks Identified:**
  - Gemini dependency.
- **Consolidation Action:**
  - Wire to `GroqAiProvider`.
  - Cross-reference with Agent 12 (`personalization-agent`) to respect traveler preferences and dietary constraints.

---

## 4. Architectural Bridge: Groq AI Provider Adapter

To resolve the `@google/generative-ai` failure and satisfy the strict Groq requirement:
We create `src/config/ai-provider.ts` (aliased as `GeminiProvider` for backwards compatibility in migrated agents) that redirects all calls to `groqClient`:
- `generateStructured<T>(prompt, options)` $\rightarrow$ calls `groqClient.generateText(..., { jsonMode: true })` or deterministic test stub when offline.
- `generateText(prompt, options)` $\rightarrow$ calls `groqClient.generateText(...)`.
- `getModelName()` $\rightarrow$ returns `'openai/gpt-oss-120b'`.

---

## 5. Next Steps for Implementation

1. **Step 1:** Establish `src/shared/`, `src/data/`, and `src/runtime/` in `Travel/src/`.
2. **Step 2:** Deploy `src/config/ai-provider.ts` powered by Groq.
3. **Step 3:** Migrate Agents 2–7 into `src/agents/`.
4. **Step 4:** Build Agent 1 (Trip Planner) in `src/agents/trip-planner/` generating 3 feasible proposals.
5. **Step 5:** Register all 13 agents in `src/orchestration/registry.ts` and `src/app.ts`.
6. **Step 6:** Execute Vitest test suites for all 13 agents.

