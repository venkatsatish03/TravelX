# JOURNEY AI Engine — System Architecture (TypeScript Runtime)

## 1. System Overview

JOURNEY AI Engine is the intelligent decision-making, reasoning, and real-time conversational core of the JOURNEY travel platform. Following the architectural migration, the entire AI engine is implemented in **100% TypeScript** running on **Node.js 22+**, powered by **Fastify**, **LangGraph.js (`@langchain/langgraph`)**, **Google Gemini official SDK (`@google/genai`)**, **Zod**, **MongoDB Node driver**, **ioredis**, and **Pino**.

```
┌────────────────────────────────────────────────────────┐
│             JOURNEY Client (Web / Mobile)              │
└───────────┬────────────────────────────────┬───────────┘
            │ HTTPS (REST)                   │ WSS (16-bit PCM Audio)
            ▼                                ▼
┌────────────────────────────────────────────────────────┐
│  JOURNEY AI Engine (Fastify / TypeScript / Strict)     │
│  - LangGraph.js Orchestration Graph                    │
│  - TravelSupervisor with Timeout Guards                │
│  - Central Agent Registry (6 Specialized Agents)       │
│  - Duplex Real-Time Voice Streaming via WebSockets     │
└───────────┬────────────────────────────────┬───────────┘
            │                                │
            │ MongoDB Driver / ioredis       │ Google Gemini 2.0 SDK
            ▼                                ▼
┌────────────────────────┐      ┌────────────────────────┐
│  Persistence & Cache   │      │  Google Gemini 2.0     │
│  (Users, Trips, Prefs) │      │  Flash & Live Audio    │
└────────────────────────┘      └────────────────────────┘
```

---

## 2. Core Architectural Principles

1. **State-Driven Multi-Agent Coordination (LangGraph.js)**:
   Agent execution is structured as a typed `StateGraph(TravelStateAnnotation)` with conditional branching. The `supervisorNode` inspects the unified `TravelState`, classifies user intent using deterministic heuristics and Gemini LLM fallback, selects between single-agent, multi-agent, or bypass routing, and coordinates execution safely.

2. **Zero-Fake Data Integrity**:
   Unimplemented agents report strict `not_implemented` status with informative scaffolding messages. No fake transport, airline, or booking data is fabricated. Controlled test doubles are used for multi-agent validation.

3. **Strict Execution Isolation & Timeout Guards**:
   All agent invocations are guarded by `TravelSupervisor`, enforcing input schema validation via Zod, configurable timeouts (`DEFAULT_AGENT_TIMEOUT_MS = 15000`), unhandled exception traps, and output contract validation (`AgentResponseSchema`). Agent failures are never converted into false successes.

4. **Multi-Agent State Reducers**:
   The workflow state prevents accidental overwrites through immutable reducers:
   - `mergeAgentOutputs`: Performs deep merges per agent key.
   - `appendUniqueStrings`: Deduplicates executed agent records.
   - `appendSources`: Preserves citations across all participating agents.

---

## 3. LangGraph Workflow Topology

```mermaid
flowchart TD
    START([START]) --> Supervisor[supervisorNode<br/>Intent Classification & Execution Plan]
    
    Supervisor -->|execution_mode == 'single'| SingleAgent[executeSingleAgentNode<br/>Invoke Target Agent with Timeout Guard]
    Supervisor -->|execution_mode == 'multi'| MultiAgents[executeMultiAgentsNode<br/>Sequential Coordinated Execution Pipeline]
    Supervisor -->|execution_mode in ('ambiguous', 'unsupported')| Aggregator[responseAggregatorNode<br/>Synthesize Responses, Warnings & Citations]
    
    SingleAgent --> Aggregator
    MultiAgents --> Aggregator
    Aggregator --> END([END])
```

---

## 4. The Six Specialized AI Agents

1. **Safety Agent (`safety_agent`)** — *Production Ready (Phase 4)*:
   - Evaluates multi-source destination safety intelligence, government advisories, neighborhood safety, scam alerts, and verified emergency services without fabricating crime rates.
2. **Translator Agent (`translator_agent`)**:
   - Multilingual phrase translation, cultural etiquette guidelines, and pronunciation assistance.
3. **Travel Disruption Agent (`disruption_agent`)**:
   - Monitors transport delays, flight cancellations, rail strikes, and severe weather anomalies.
4. **Travel Problem Solver Agent (`problem_solver_agent`)**:
   - Triages and resolves emergency crises: lost passport, missing luggage, embassy contacts, medical escalation.
5. **Personalization Agent (`personalization_agent`)**:
   - Tailors itineraries, dining, and activity recommendations according to user profile preferences and dietary rules.
6. **Voice Agent (`voice_agent`)**:
   - Manages duplex audio sessions, 16-bit linear PCM stream validation, and speech dialogue turns.

---

## 5. Intent Routing Matrix

| Intent Key | Target Agent | Trigger Keywords / Scenarios |
| :--- | :--- | :--- |
| `safety_inquiry` | `safety_agent` | safe, dangerous, crime, police, advisory, warning |
| `translation` | `translator_agent` | translate, say in, phrasebook, pronounce |
| `flight_disruption` | `disruption_agent` | flight delayed, flight cancelled, missed connection |
| `hotel_disruption` | `disruption_agent` | hotel cancelled, reservation cancelled, room unavailable |
| `problem_solving` | `problem_solver_agent` | lost passport, lost luggage, stolen wallet, consulate |
| `personalized_recommendation` | `personalization_agent` | recommend, suggest, restaurant, vegetarian, dietary |
| `voice_session` | `voice_agent` | speak to me, listen, voice mode, start voice |
| `complex_travel_disruption` | Multi-Agent Coordination | Composite crisis query combining cancellation + solo traveler + emergency alternative |
| `ambiguous` | None | Generic or brief queries (e.g. "help", "hello", "what should I do?") |
| `unsupported` | None | Queries outside travel scope (never routed to a random agent) |

---

## 6. Real-Time Multimodal Voice Architecture

- **Audio Specs**: 16-bit linear PCM, mono channel, 16 kHz sample rate (32 bytes/ms).
- **Transport**: Duplex WebSockets via `@fastify/websocket` (`/api/v1/voice/ws/:sessionId`).
- **Session Lifecycle**: Handled in-memory with session status tracking (`connecting`, `active`, `speaking`, `listening`, `closed`).
- **Multimodal Provider**: `GeminiLiveProvider` abstraction prepared for Phase 3 bidirectional audio streaming.

---

## 7. Travel Safety Agent Architecture (Phase 4)

### 7.1 Architecture & Core Components
The Safety Agent (`src/agents/safety-agent/`) implements production-grade destination safety analysis adhering to zero-fake-data and grounded intelligence standards.

```
src/agents/safety-agent/
├── agent.ts                   # SafetyAgent implements AbstractBaseAgent
├── prompts.ts                 # SAFETY_SYSTEM_PROMPT and EMERGENCY_TRIAGE_PROMPT
├── schemas.ts                 # Zod validation schemas (SafetyInputSchema, SafetyOutputSchema)
├── types.ts                   # Strict TypeScript domain interfaces
├── tools.ts                   # Tool abstractions (assessDestinationSafetyTool, getEmergencyContactsTool)
├── providers/                 # Decoupled Government Advisory Adapters
│   ├── government-advisory.provider.ts   # Interface & AdvisoryProviderRegistry
│   ├── us-state-department.provider.ts   # US State Dept Bureau of Consular Affairs
│   ├── india-mea.provider.ts             # India Ministry of External Affairs
│   ├── uk-fcdo.provider.ts               # UK Foreign, Commonwealth & Development Office
│   └── australia-smartraveller.provider.ts # Australian Smartraveller (DFAT)
├── services/                  # Business Logic Engines
│   ├── advisory.service.ts               # Multi-provider aggregation & conflict detection
│   ├── destination-safety.service.ts     # Master assessment orchestrator & Gemini grounding
│   ├── emergency-contacts.service.ts     # Verified official emergency phone numbers & embassies
│   ├── neighborhood-risk.service.ts      # Objective neighborhood safety & time-of-day risks
│   ├── personalized-safety.service.ts    # Tailored precautions by traveler profile
│   └── scam-intelligence.service.ts      # Structured tourist scam warnings & victim steps
├── utils/
│   ├── risk-classifier.ts                # Qualitative risk level classification (NO fake scores)
│   └── source-validator.ts              # Domain whitelist & staleness (>90 days) validator
└── repositories/
    └── safety.repository.ts              # MongoDB persistence with TTL & privacy protection
```

### 7.2 Capabilities Implemented (A–G)
- **Capability A: Destination Safety Intelligence**: Qualitative risk classification (`LOW`, `MODERATE`, `HIGH`, `CRITICAL`, `UNKNOWN`) based on verified multi-government source synthesis.
- **Capability B: Government Travel Advisories**: Concurrent provider queries with per-provider timeouts, staleness detection (> 90 days), and cross-government discrepancy flags.
- **Capability C: Neighborhood/Area Risk Assessment**: Micro-location analysis with day vs night risk adjustments (e.g., Montmartre, Châtelet, Roppongi, Shinjuku, Gothic Quarter).
- **Capability D: Tourist Scam Intelligence**: Detailed operation mechanisms, warning signs, high-risk locations, prevention tactics, and official victim reporting channels.
- **Capability E: Emergency Services & Contacts**: Official police, ambulance, fire, and tourist assistance contacts, alongside nationality-specific embassy routing.
- **Capability F: Personalized Safety Recommendations**: Context-aware precautions for solo travelers, families with children, night travel, seniors, and active transit modes.
- **Capability G: Safety Monitoring Foundation**: Subscriptions and target definitions (`SafetyMonitoringTarget`) for upcoming proactive trip monitoring.

### 7.3 Grounded Gemini 2.0 Integration & Non-Fabrication Guarantee
- The agent utilizes Google Gemini (`gemini-2.0-flash`) exclusively with strict source grounding.
- If Gemini is unconfigured or returns invalid schemas, the agent seamlessly falls back to verified deterministic precautions.
- Numerical crime rates or arbitrary safety scores are strictly prohibited; assessments rely entirely on official classifications.
