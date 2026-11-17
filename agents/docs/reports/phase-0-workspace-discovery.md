# Phase 0 — Workspace & Source Discovery Report
**Document Path:** `docs/reports/phase-0-workspace-discovery.md`  
**Date:** 2026-11-11  
**Project:** JOURNEY AI ENGINE  
**Phase:** Phase 0 — Workspace and Source Discovery  
**Status:** Audit Completed / Blocker Reported for Agents 2–7 Source Code

---

## 1. Executive Summary

This report establishes the baseline state of the **JOURNEY AI ENGINE** codebase prior to developing the 13-agent architecture. In compliance with the Phase 0 discovery guidelines, an exhaustive search of the active workspace, adjacent desktop folders, user profile directories, and secondary system drives was conducted to identify:
1. The existing backend architecture, dependencies, schemas, and routes.
2. The operational status and test coverage of Agents 8–13.
3. The existence, location, and packaging of the teammate's delivered Agents 2–7.
4. The exact blockers and required repository/file inputs before proceeding to Phase 1 and subsequent upgrade phases.

### Key Finding
- **Agents 8–13**: Present, integrated, strictly typed, and thoroughly validated with 144 unit/integration tests and Newman Postman collections passing.
- **Agents 2–7**: **NOT PRESENT** in the active workspace or filesystem. No source code files, Git branches, or zip archives containing the teammate's mock TypeScript implementations were found. Only SRS specification documents exist in `C:\Users\pulig\Downloads\JOURNEY_Final_SRS_v2_Package.zip`.
- **Action Taken**: In accordance with explicit Phase 0 instructions (*"If Agents 2–7 are not present: Do not invent or recreate their source. Do not use a directory name as proof of implementation. Stop modifications to those agents. Generate a missing-source report. Identify the exact source files or repository access needed. Continue only with work that does not depend on unavailable source..."*), modifications to Agents 2–7 are stopped, a formal blocker is declared, and the architectural specification for Agent 1 (Trip Planner) and shared contracts has been prepared.

---

## 2. Workspace & Environment Inventory

### 2.1 Backend Core Details
- **Root Directory:** `C:\Users\pulig\OneDrive\Desktop\Travel`
- **Application Name:** `journey-ai-engine` (v0.1.0)
- **Runtime:** Node.js v24.2.0 (Strict ESM)
- **Language:** TypeScript 5.7.3 (`tsconfig.json` with strict mode, NodeNext module resolution)
- **Web & Streaming Framework:** Fastify 5.2.1, `@fastify/cors` 10.0.2, `@fastify/websocket` 11.0.2, `@fastify/multipart` 10.1.8
- **Agent Orchestration:** LangGraph.js 0.2.45 (`@langchain/langgraph`, `@langchain/core`)
- **Primary AI Provider:** Groq SDK 1.6.0 (`openai/gpt-oss-120b`, `whisper-large-v3`, `qwen/qwen3.8-27b`)
- **Databases:** MongoDB driver 6.13.0 (with in-memory fallbacks), ioredis 5.5.0
- **Validation & Serialization:** Zod 3.24.2, `@fastify/multipart`
- **Testing Engine:** Vitest 3.0.5, Newman (Postman runtime)

### 2.2 Directory Structure
```
C:\Users\pulig\OneDrive\Desktop\Travel\
├── dist/                          # Compiled JavaScript artifacts
├── docs/                          # Architecture, contracts, SRS references
│   ├── postman/                   # 6 Postman collections (Agents 8-13)
│   └── reports/                   # Validation, production & integration reports
├── src/
│   ├── agents/                    # Specialized agent directories
│   │   ├── disruption-agent/      # Agent 10 (Travel Disruption)
│   │   ├── personalization-agent/ # Agent 12 (Personalization)
│   │   ├── problem-solver-agent/  # Agent 11 (Travel Problem Solver)
│   │   ├── safety-agent/          # Agent 8 (Safety)
│   │   ├── translator-agent/      # Agent 9 (Translator)
│   │   └── voice-agent/           # Agent 13 (Voice)
│   ├── api/                       # Fastify route controllers and schemas
│   ├── config/                    # Configuration loaders and constants
│   ├── core/                      # Logger, security, error hierarchy, lifecycle
│   ├── database/                  # MongoDB client, Redis client, repositories
│   ├── integrations/              # Groq client, weather, maps, advisories
│   ├── orchestration/             # LangGraph state, supervisor, intent router
│   ├── services/                  # Cross-cutting platform services
│   ├── voice/                     # Fastify WebSocket streaming handler
│   ├── app.ts                     # Fastify app initialization and route registration
│   └── server.ts                  # Server entry point
└── tests/
    ├── fixtures/                  # Multi-lingual audio samples (.wav)
    ├── integration/               # API, security, and multi-agent coordination tests
    └── unit/                      # Unit tests for agents, orchestration, Groq
```

---

## 3. Inventory of Existing Agents 8–13

All six existing agents are implemented and verified in the current codebase:

| Agent # | Agent Name | Directory | Registered Route Prefix | Implementation Status | Verified Capabilities |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **8** | **Safety Agent** | `src/agents/safety-agent` | `/api/v1/safety` | **PROD-READY / VALIDATED** | Multi-source government advisories (US, UK, MEA, Smartraveller), scam detection, emergency numbers, zero score fabrication. |
| **9** | **Translator Agent** | `src/agents/translator-agent` | `/api/v1/translator` | **PROD-READY / VALIDATED** | Multilingual phrasebook, bidirectional translation, phonetics, Groq OCR menu/sign translation, cultural etiquette. |
| **10** | **Travel Disruption Agent** | `src/agents/disruption-agent` | `/api/v1/disruptions` | **PROD-READY / VALIDATED** | Real-time transit delays, flight cancellations, rail strike alerts, cascading itinerary impact analysis, recovery routes. |
| **11** | **Travel Problem Solver** | `src/agents/problem-solver-agent` | `/api/v1/problems` | **PROD-READY / VALIDATED** | Crisis triage (lost passport, lost luggage, booking dispute, stranded traveler), action plan generation, embassy routing. |
| **12** | **Personalization Agent** | `src/agents/personalization-agent` | `/api/v1/personalization` | **PROD-READY / VALIDATED** | Traveler profiling, privacy consent & opt-out, provenance decay, dynamic recommendation scoring, dietary/accessibility rules. |
| **13** | **Voice Agent** | `src/agents/voice-agent` | `/api/v1/voice` | **PROD-READY / VALIDATED** | Duplex 16kHz PCM streaming WebSocket, Groq Whisper STT, Native TTS, barge-in interrupt handling, grounded emergency routing. |

---

## 4. Teammate's Agents 2–7 Discovery Audit

An exhaustive search was conducted to locate the teammate's implementations for:
- Agent 2: Destination Discovery Agent
- Agent 3: Booking Agent
- Agent 4: Itinerary Management Agent
- Agent 5: Budget and Expense Agent
- Agent 6: Local Discovery Agent
- Agent 7: Travel Companion Agent

### 4.1 Search Locations Inspected
1. **Workspace Root & Subdirectories (`C:\Users\pulig\OneDrive\Desktop\Travel`):**
   - Searched `src/agents/` — only agents 8, 9, 10, 11, 12, 13 exist.
   - Searched for any uncommitted files, git branches, or stash: No `.git` directory exists.
   - Searched for archive files (`.zip`, `.tar`, `.gz`): No package archives found in workspace.
2. **Desktop Folders (`C:\Users\pulig\OneDrive\Desktop`):**
   - `agent`: Unrelated Python project (AuditPilot).
   - `agents_git`: Python LangChain repository from July 2026.
   - `Banking`: Unrelated FlowBank project.
   - `forty`: Python FortyGuard climate telemetry scripts.
   - `git_wia` / `WIA`: Workspace Intelligence Agent repository.
   - `hackon`, `ojas`, `portfolio`: Unrelated hackathon/portfolio repositories.
3. **Downloads & Documents (`C:\Users\pulig\Downloads`, `C:\Users\pulig\Documents`):**
   - Located `C:\Users\pulig\Downloads\JOURNEY_Final_SRS_v2_Package.zip`. Inspection confirmed this contains the 13 SRS `.docx` specifications (`SRS-01` to `SRS-13`), but **no code files**.
   - Located `JOURNEY_Three_Differentiators_3_PDFs.zip` (product differentiator PDFs).
4. **Secondary Drive (`D:\`):**
   - Audited `D:\Documents` and `D:\Downloads` — no travel engine code or teammate archives found.

### 4.2 Discovery Finding & Status
- **Result:** **MISSING FROM WORKSPACE AND FILESYSTEM**.
- **Assessment:** The teammate's mock implementations of Agents 2–7 have not yet been copied, pushed, or extracted into this workspace or any discoverable local folder.

---

## 5. Formal Blocker & Required Inputs

Per the strict engineering guidelines:
> *"If Agents 2–7 are not present: Do not invent or recreate their source. Do not use a directory name as proof of implementation. Stop modifications to those agents. Generate a missing-source report. Identify the exact source files or repository access needed."*

### 5.1 Blocker Details
- **Blocker ID:** `BLK-AGENTS-2-7-SOURCE-UNAVAILABLE`
- **Impacted Phases:** Phase 1 (Deep Audit of Agents 2–7), Phase 2 (Real Data Provider Architecture for Agents 2–7), and Phase 3 (Upgrade Agents 2–7).
- **Status:** **BLOCKED** pending delivery of the teammate's source code or repository path.

### 5.2 Required Inputs from Teammate / User
To proceed with Phases 1–3, the user or teammate must provide one of the following:
1. **Git Repository / PR:** A Git remote URL and branch name containing the source files for Agents 2–7.
2. **Zip / Tar Archive:** An archive containing the source code files for Agents 2–7.
3. **Local Directory Path:** The filesystem path where the teammate's files are currently stored, expecting:
   - `destination-agent/` (Agent 2)
   - `booking-agent/` (Agent 3)
   - `itinerary-agent/` (Agent 4)
   - `budget-agent/` (Agent 5)
   - `local-discovery-agent/` (Agent 6)
   - `travel-companion-agent/` (Agent 7)

---

## 6. Non-Blocked Work: Agent 1 (Trip Planner) Specification & Architecture Foundation

While awaiting the teammate's source code for Agents 2–7, work that does not depend on unavailable source has been advanced. Based on `SRS-01_trip_planner_agent_Final.docx`, the master architectural blueprint for **Agent 1 (Trip Planner)** has been prepared.

### 6.1 Agent 1 Architectural Blueprint
- **Agent Name:** `trip_planner_agent`
- **Location:** `src/agents/trip-planner/` (to be registered in `src/orchestration/registry.ts`)
- **Role:** Master trip planning intelligence. Coordinates and synthesizes outputs from specialist agents without duplicating their internal logic.

#### Three Distinct Travel Proposals Requirement:
1. **Plan A — Recommended (Balanced):**
   - Optimal balance of comfort, travel time, and budget.
   - High feasibility score with low friction.
2. **Plan B — Budget-Optimized:**
   - Lowest practical total cost respecting all hard user constraints.
   - Cost-efficient transit, affordable accommodation, essential attractions retained.
3. **Plan C — Comfort-Optimized:**
   - Maximum convenience, reduced transfers, premium transport, boutique/luxury stays, flexible pacing.

#### Planning Pipeline Sequence:
```mermaid
sequenceDiagram
    autonumber
    actor Traveler
    participant Planner as Agent 1 (Trip Planner)
    participant Dest as Agent 2 (Destination)
    participant Itin as Agent 4 (Itinerary)
    participant Book as Agent 3 (Booking)
    participant Budget as Agent 5 (Budget)
    participant Safety as Agent 8 (Safety)
    participant Pers as Agent 12 (Personalization)

    Traveler->>Planner: "Plan 5-day trip to Japan for 2 within ₹1,50,000"
    Planner->>Pers: Fetch traveler context, dietary rules & Travel DNA
    Planner->>Dest: Validate destination feasibility, climate & attractions
    Planner->>Safety: Assess destination safety advisories
    Planner->>Book: Search flight/rail/hotel options (unbooked estimates)
    Planner->>Itin: Generate daily schedule with event buffers
    Planner->>Budget: Calculate door-to-door cost & currency conversion
    Planner->>Traveler: Present 3 Feasible Proposals (Recommended, Budget, Comfort)
    Traveler->>Planner: Selects Plan A & requests hotel booking
    Planner->>Book: Initiate booking with explicit approval gate
```

---

## 7. Next Steps & Recommended Action

1. **Awaiting Source Delivery:** The user should provide the repository URL, branch, or folder path containing the teammate's implementations of Agents 2–7.
2. **Immediate Actionable Options:**
   - **Option A (Recommended):** The user provides the teammate's source files for Agents 2–7. We then immediately proceed to Phase 1 (Deep Audit) and Phase 2 (Provider Architecture).
   - **Option B (Parallel Track):** If the teammate's code is delayed, the user can authorize scaffolding Agent 1 (Trip Planner) and shared contracts (`src/agents/trip-planner/` and `src/orchestration/contracts.ts`) with typed contracts ready to plug in Agents 2–7 upon arrival.

---
*Report filed by Principal AI Architect & QA Lead — JOURNEY AI ENGINE.*

