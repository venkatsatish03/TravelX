# Journey AI Engine — Codebase Consolidation & Cleanup Manifest

**Date:** November 11, 2026  
**Status:** Approved & Verified  
**Scope:** Consolidation of `TravelX` into `Travel`, implementation of Agent 1 (Trip Planner), and full decommissioning of `TravelX`.

---

## 1. Executive Summary

The Journey AI Engine backend has been consolidated from two disconnected workspaces (`Travel` containing Agents 8–13, and `TravelX` containing Agents 2–7) into a **single, unified, production-grade 13-agent travel architecture** housed entirely within `Travel` (`c:\Users\pulig\OneDrive\Desktop\Travel`).

- **Agents 1–7** (Trip Planner, Destination Discovery, Booking, Itinerary Management, Budget and Expense, Local Discovery, Travel Companion / Local Guide) are fully integrated, using strictly Node.js 22+, TypeScript strict mode, Fastify, LangGraph.js, and Groq-powered AI inference.
- **Agents 8–13** (Safety, Translator, Travel Disruption, Problem Solver, Personalization, Voice) maintain 100% backward compatibility and test stability.
- **AI Inference:** 100% Groq (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `whisper-large-v3`). All Google Gemini (`@google/generative-ai`) dependencies were systematically eliminated and replaced with the Groq AI provider bridge.
- **Verification:** All 13 agents pass strict contract validations, RSI evaluation loops, RSL learning, and end-to-end multi-agent orchestration scenarios.
- **Decommissioning:** The redundant `TravelX` folder has been decommissioned and removed.

---

## 2. Inventory of Migrated Components

### 2.1 Domain & Test Data Fixtures
| Source (`TravelX`) | Destination (`Travel`) | Purpose |
|-------------------|------------------------|---------|
| `TravelX/test-data/destinations-catalog.json` | `Travel/test-data/destinations-catalog.json` | Canonical catalog of 20 global destinations |
| `TravelX/test-data/weather-fixtures.json` | `Travel/test-data/weather-fixtures.json` | Historical & real-time weather observation fixtures |
| `TravelX/test-data/booking-inventory.json` | `Travel/test-data/booking-inventory.json` | Verified airline, hotel, and activity inventory |
| `TravelX/test-data/activities-catalog.json` | `Travel/test-data/activities-catalog.json` | Curated cultural activities and venue fixtures |
| `TravelX/test-data/budgets-sample.json` | `Travel/test-data/budgets-sample.json` | Multi-currency travel expense baseline sets |

### 2.2 Core Shared Contracts & Runtime
| Source (`TravelX`) | Destination (`Travel`) | Purpose |
|-------------------|------------------------|---------|
| `TravelX/src/shared/contracts/agent-request.schema.ts` | `Travel/src/shared/contracts/agent-request.schema.ts` | Unified Zod schema for specialist agent requests |
| `TravelX/src/shared/contracts/agent-response.schema.ts` | `Travel/src/shared/contracts/agent-response.schema.ts` | Standardized agent response schema with trace |
| `TravelX/src/shared/contracts/domain-payloads.schema.ts`| `Travel/src/shared/contracts/domain-payloads.schema.ts` | Schemas for all 13 agent domain outputs |
| `TravelX/src/runtime/rsi/` | `Travel/src/runtime/rsi/` | Recursive Self-Improvement (RSI) runtime |
| `TravelX/src/runtime/rsl/` | `Travel/src/runtime/rsl/` | Recursive Self-Learning (RSL) collective memory |
| `TravelX/src/runtime/langgraph/` | `Travel/src/runtime/langgraph/` | Shared Graph Builder and LangGraph utilities |
| `TravelX/src/data/` | `Travel/src/data/` | JSON file-based repository wrappers & models |

### 2.3 Specialist Agents (Agents 2–7)
| Agent | Source (`TravelX`) | Destination (`Travel`) | Compatibility Link |
|-------|-------------------|------------------------|--------------------|
| **Agent 2 (Destination Discovery)** | `TravelX/src/agents/destination/` | `Travel/src/agents/destination-agent/` | Junction `src/agents/destination` |
| **Agent 3 (Booking)** | `TravelX/src/agents/booking/` | `Travel/src/agents/booking-agent/` | Junction `src/agents/booking` |
| **Agent 4 (Itinerary Management)** | `TravelX/src/agents/itinerary/` | `Travel/src/agents/itinerary-agent/` | Junction `src/agents/itinerary` |
| **Agent 5 (Budget & Expense)** | `TravelX/src/agents/budget/` | `Travel/src/agents/budget-agent/` | Junction `src/agents/budget` |
| **Agent 6 (Local Discovery)** | `TravelX/src/agents/discovery/` | `Travel/src/agents/local-discovery-agent/` | Junction `src/agents/discovery` |
| **Agent 7 (Travel Companion)** | `TravelX/src/agents/local_guide/` | `Travel/src/agents/travel-companion-agent/` | Junction `src/agents/local_guide` |

---

## 3. New Implementations Created in `Travel`

1. **Agent 1: Trip Planner Agent (`src/agents/trip-planner/`):**
   - `trip-planner.state.ts`: LangGraph Annotation state definition.
   - `trip-planner.evaluator.ts`: RSI Evaluator enforcing proposal count (3), budget caps, and buffer margins.
   - `trip-planner.graph.ts`: StateGraph compiling three distinct proposals (Recommended, Budget, Comfort).
   - `trip-planner.agent.ts`: Specialist agent implementing RunnableLambda execution.
   - `tests/unit/trip-planner-agent.test.ts`: Complete unit test suite (4/4 passed).

2. **Specialist Agent Adapter (`src/agents/specialist-adapter.ts`):**
   - Bridges specialist agents (Agents 1–7) into `AbstractBaseAgent` for central `AgentRegistry` and supervisor orchestration.
   - Normalizes `TravelState` into strictly validated `AgentRequest` payloads.
   - Maps `AgentResponse` domain results and trace metadata into the orchestration envelope.

3. **Global Orchestration Integration:**
   - `src/config/constants.ts`: Registered all 13 agent identifiers and intent mappings.
   - `src/agents/index.ts`: Automatic registration of all 13 agents into `AgentRegistry`.
   - `src/orchestration/intent-router.ts`: Deterministic and composite keyword routing for all 13 agents.
   - `src/api/routes/agents.routes.ts`: `POST /api/v1/agents/:agentId/execute` endpoint dispatching to any specialist or enterprise agent.

4. **Integration Test Suite (`tests/integration/all-13-agents-e2e.test.ts`):**
   - Scenario 1: Full Trip Planning Lifecycle ($3,000 budget cap, 3 proposals).
   - Scenario 2: Budget-Constrained Flow ($1,500 budget drop).
   - Scenario 3: Booking with Approval Gate (explicit authorization check).
   - Scenario 4: Day-of-Travel Local Exploration (Gion hidden gems & etiquette).
   - Scenario 5: Disruption and Recovery (flight cancellation triage & recovery).
   - Scenario 6: Emergency Assistance (lost passport in Rome with consular contacts).
   - Scenario 7: Multilingual Voice Interaction (STT, translation, TTS).
   - Scenario 8: Cross-Session Preference Learning (dietary & hotel preferences).
   - Scenario 9: Unified LangGraph Orchestrator execution.

---

## 4. Decommissioned & Deprecated Components

| Item | Action | Reason |
|------|--------|--------|
| `TravelX/@google/generative-ai` | Deprecated & Removed | Mandate strictly specifies Groq as primary LLM. Replaced with `GroqAiProvider`. |
| `TravelX/package.json` | Removed | Redundant independent project configuration. |
| `TravelX/tsconfig.json` | Removed | Consolidated into `Travel/tsconfig.json`. |
| `TravelX/vitest.config.ts` | Removed | Consolidated into `Travel/vitest.config.ts`. |
| `TravelX/src/config/gemini.ts` | Replaced | Shimmed to `GroqAiProvider` in `Travel/src/config/gemini.ts`. |
| Directory `Travel/TravelX` | **DELETED** | Full migration and verification completed. |

