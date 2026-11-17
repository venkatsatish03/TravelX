# JOURNEY AI Engine — TypeScript Project Directory Structure

```
journey-ai-engine/
│
├── package.json                    # Node.js dependencies, scripts, engines (>=22.0.0)
├── package-lock.json               # Deterministic dependency lockfile
├── tsconfig.json                   # Strict TypeScript compiler configuration (ES2022 / NodeNext)
├── vitest.config.ts                # Vitest configuration for unit and integration suites
├── eslint.config.js                # ESLint configuration with typescript-eslint
├── .prettierrc                     # Prettier code formatting rules
├── .env.example                    # Environment configuration template
├── Dockerfile                      # Multi-stage production Docker container
├── README.md                       # Architecture guide, quickstart, and test commands
│
├── src/
│   ├── server.ts                   # Process lifecycle, graceful shutdown, server entrypoint
│   ├── app.ts                      # Fastify factory, CORS, WebSockets, error handling
│   │
│   ├── config/
│   │   ├── env.ts                  # Zod-validated environment configuration
│   │   └── constants.ts            # Enums: AgentName, TravelIntent, ExecutionMode, Status
│   │
│   ├── core/
│   │   ├── logger.ts               # Structured Pino logger with redaction & pretty transport
│   │   ├── errors.ts               # JourneyError custom hierarchy with status codes
│   │   ├── security.ts             # PII masking, token validation, object sanitization
│   │   ├── lifecycle.ts            # Fastify hooks for database startup & shutdown
│   │   └── types.ts                # Common TypeScript interfaces & health contracts
│   │
│   ├── orchestration/
│   │   ├── state.ts                # TravelStateAnnotation, TravelStateSchema, deep reducers
│   │   ├── schemas.ts              # AgentResponse, RouteDecision, TravelRequest schemas
│   │   ├── intent-router.ts        # TravelIntentRouter with deterministic & LLM fallbacks
│   │   ├── supervisor.ts           # TravelSupervisor with execution isolation & timeouts
│   │   ├── graph.ts                # LangGraph StateGraph workflow definition & compiled runner
│   │   ├── registry.ts             # AbstractBaseAgent and AgentRegistry container
│   │   └── response-aggregator.ts  # Multi-source synthesizer, warnings, & citations aggregator
│   │
│   ├── agents/
│   │   ├── index.ts                # Central index registering all 6 specialized agents
│   │   ├── safety-agent/           # Destination safety & advisory agent (schemas, tools, prompts, agent)
│   │   ├── translator-agent/       # Language translation & phrasebook agent (schemas, tools, prompts, agent)
│   │   ├── disruption-agent/       # Flight/hotel/transit disruption agent (schemas, tools, prompts, agent)
│   │   ├── problem-solver-agent/   # On-trip emergency crisis agent (schemas, tools, prompts, agent)
│   │   ├── personalization-agent/  # User profile preference adaptation agent (schemas, tools, prompts, agent)
│   │   └── voice-agent/            # Multimodal conversational voice agent (schemas, tools, prompts, agent)
│   │
│   ├── voice/
│   │   ├── schemas.ts              # Voice session state & WebSocket protocol frame models
│   │   ├── audio-processor.ts      # 16-bit linear PCM mono validator & duration math
│   │   ├── session-manager.ts      # Active session tracker & lifecycle management
│   │   ├── websocket-handler.ts    # Fastify WebSocket connection handler & packet relay
│   │   └── providers/
│   │       └── gemini-live-provider.ts # Multimodal Gemini Live audio streaming abstraction
│   │
│   ├── api/
│   │   ├── schemas/
│   │   │   ├── requests.ts         # AgentExecuteRequest & VoiceSessionInit schemas
│   │   │   └── responses.ts        # Health, Readiness, AgentList, Error schemas
│   │   └── routes/
│   │       ├── health.routes.ts    # GET /health, GET /ready
│   │       ├── agents.routes.ts    # GET /agents, GET /agents/health, POST /agents/execute
│   │       └── voice.routes.ts     # POST/GET/DELETE /voice/sessions, WS /voice/ws/:sessionId
│   │
│   ├── database/
│   │   ├── mongodb.ts              # MongoDB driver connection manager with graceful fallback
│   │   ├── redis.ts                # ioredis connection manager with fallback
│   │   └── repositories/           # User, Trip, and Preference repositories
│   │
│   ├── integrations/
│   │   ├── gemini/client.ts        # Official @google/genai SDK wrapper
│   │   ├── maps/client.ts          # Google Maps API abstraction
│   │   ├── weather/client.ts       # OpenWeather API abstraction
│   │   ├── government-advisories/client.ts # State Department travel advisories abstraction
│   │   ├── transport/client.ts     # Flight & rail transport data abstraction
│   │   ├── translation/client.ts   # Multilingual translation abstraction
│   │   └── notifications/client.ts # Push/email notification client
│   │
│   ├── services/
│   │   ├── travel-data-service.ts  # High-level travel query service
│   │   ├── user-profile-service.ts # Profile & preference synchronization
│   │   ├── emergency-service.ts    # Emergency protocol dispatcher
│   │   └── external-api-service.ts # External provider aggregator & health checker
│   │
│   └── utils/
│       ├── retry.ts                # Exponential backoff retry utility
│       └── date-time.ts            # ISO timestamps & duration formatters
│
├── tests/
│   ├── unit/
│   │   ├── config.test.ts          # Environment variables & constants
│   │   ├── state.test.ts           # Reducers (mergeAgentOutputs, appendUniqueStrings, appendSources)
│   │   ├── schemas.test.ts         # Zod contracts & edge case validation
│   │   ├── registry.test.ts        # AgentRegistry registration & health inspection
│   │   ├── intent-router.test.ts   # 15 intents, ambiguity detection, unsupported handling
│   │   ├── supervisor.test.ts      # Timeout enforcement, failure isolation, output validation
│   │   ├── response-aggregator.test.ts # Consolidation of single and multi-agent responses
│   │   └── voice.test.ts           # PCM validation, duration calculations, session tracking
│   │
│   └── integration/
│       ├── health.test.ts          # Fastify /health and /ready probe checks
│       ├── agents-api.test.ts      # Fastify /api/v1/agents endpoints & execution
│       └── multi-agent-coordination.test.ts # Requirement 6 complex crisis scenario validation
│
└── docs/
    ├── architecture.md             # Complete architecture guide and LangGraph workflow
    ├── folder_structure.md         # Directory structure index
    └── api_contracts.md            # HTTP REST & WebSocket endpoint contracts
```
