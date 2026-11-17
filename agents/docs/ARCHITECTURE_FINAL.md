# JOURNEY AI ENGINE — FINAL ARCHITECTURE SPECIFICATION

```mermaid
graph TD
    Client["React 18+ Web Client<br/>(Glassy Navy/Cream/Coral Theme)"]
    Gateway["Fastify 5.2.1 Gateway<br/>(Helmet, Rate-Limit, CORS)"]
    Orchestrator["LangGraph.js 0.2.45 Multi-Agent State Machine"]
    
    Client -->|HTTP/REST /v1 and /api/v1| Gateway
    Client -->|WebSocket /voice/ws| Gateway
    Gateway --> Orchestrator

    subgraph "13 Dedicated Autonomous Agents"
        A1["1. Trip Planner Agent"]
        A2["2. Destination Agent"]
        A3["3. Booking Agent"]
        A4["4. Itinerary Agent"]
        A5["5. Budget & FX Agent"]
        A6["6. Local Discovery Agent"]
        A7["7. Travel Companion Agent"]
        A8["8. Safety Agent"]
        A9["9. Translator Agent"]
        A10["10. Disruption Agent"]
        A11["11. Problem Solver Agent"]
        A12["12. Personalization Agent"]
        A13["13. Voice Agent"]
    end

    Orchestrator --> A1
    Orchestrator --> A2
    Orchestrator --> A3
    Orchestrator --> A4
    Orchestrator --> A5
    Orchestrator --> A6
    Orchestrator --> A7
    Orchestrator --> A8
    Orchestrator --> A9
    Orchestrator --> A10
    Orchestrator --> A11
    Orchestrator --> A12
    Orchestrator --> A13

    subgraph "External Authentic APIs & Data Engines"
        OpenMeteo["Open-Meteo Weather API"]
        ECB["Frankfurter / ECB FX Engine"]
        OSRM["OSRM Transit Engine"]
        Overpass["OSM Overpass POI Engine"]
        FCDO["UK FCDO Advisory Feeds"]
        Amadeus["Amadeus Enterprise GDS (Fail-Closed)"]
        Groq["Groq SDK (openai/gpt-oss-120b, whisper-large-v3)"]
    end

    A1 --> OpenMeteo
    A1 --> OSRM
    A2 --> OpenMeteo
    A3 --> Amadeus
    A4 --> OSRM
    A5 --> ECB
    A6 --> Overpass
    A8 --> FCDO
    A9 --> Groq
    A13 --> Groq
```

