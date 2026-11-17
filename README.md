# Tavira

**Intelligent travel companion & planner: one sentence in, one complete journey out.**

Built by **Team INNOV8** for the **Accurate AI Hackathon 2026**.

**Link for demo video:** https://drive.google.com/file/d/1u0uEZb_Wq4BnD5Id9koY-ZADp6J1_Eik/view?usp=sharing

| Team INNOV8 |
| --- |
| Modukuri Lakshmi Pranav Sanjeev |
| Puligilla Yashwanth |
| Korrapati Shourya |
| Samith Parvathaneni |
| Sagiraju V S Jyothiradithya |
| Venkat Satish |
| Sathvik |
| Sanikommu Subrahmanyam Reddy |

---

## The problem

A single trip means juggling many apps: one for cabs, one for trains, one for flights, one for hotels, another for maps and another for family chat. None of them shows the whole journey, and none of them helps when a train runs late or a plan falls apart.

## The solution

Tavira turns one typed or spoken request ("Hyderabad to Chennai for my visa interview on Friday") into **one journey**, door to door. **13 specialist AI agents** plan it with live data, keep it up to date, and fix it when things go wrong.

---

## Features

- **Voice or text planning.** Speak or type a request. The planner asks follow-up questions when something is missing.
- **Journey timeline.** Cabs, trains, flights, stays, sightseeing and free days in one ordered timeline.
- **Edit any stage.** Find an alternative, choose your own way, remove a stage, and undo any change (every change is a saved version).
- **Auto-heal on delays.** When a stage is delayed, Tavira replans the rest of the journey and tells you what changed. In demo mode a "Simulate delay" button triggers this.
- **Booking handoff and PNR.** Open the booking site for a stage, then save the PNR or booking reference back on the journey.
- **Family circle.** Live location, online presence and SOS alerts for the people you travel with.
- **Offline journey.** The current journey is cached on the phone and stays readable without a connection.
- **Finish trip and travel map.** Close a trip when you're back and see the places you've visited on a shareable map.
- **Community.** Browse shared trips, clone one as your own, and publish your trips. *Discussions is a preview with sample data.*
- **Personalization.** Onboarding stores your interests, transport preferences, train class, budget, pace, diet and home city, and the agents use them in every plan.

---

## Architecture

```mermaid
flowchart LR
    subgraph Phone
      APP["Tavira app<br/>Expo / React Native"]
    end
    subgraph Backend["Backend :3000"]
      API["Fastify REST API"]
      WS["Socket.IO<br/>live events"]
      DB[("MongoDB")]
      R[("Redis<br/>optional queue")]
    end
    subgraph Agents["Agents service :4000"]
      ORCH["Orchestrator<br/>LangGraph"]
      A13["13 specialist agents"]
      GROQ["Groq LLMs<br/>+ Whisper"]
    end
    subgraph Providers
      SERP["SerpApi<br/>flights & hotels"]
      RAIL["RailRadar<br/>trains"]
      OSM["OpenStreetMap<br/>places & routing"]
    end

    APP -- "HTTPS (REST)" --> API
    APP <-- "WebSocket" --> WS
    API --> DB
    API -.-> R
    API -- "POST /v1/run" --> ORCH
    ORCH --> A13
    A13 --> GROQ
    A13 -- "tool calls (signed token)" --> API
    API --> SERP
    API --> RAIL
    API --> OSM
```

- The **app** talks only to the backend: REST for actions, Socket.IO for live updates (agent progress, journey changes, alerts, family locations).
- The **backend** owns users, trips, journeys and versions in MongoDB. It starts agent runs and checks every answer before saving it.
- The **agents service** plans and replans. It calls back into the backend's tools for live flights, hotels, trains and places, so every booking option traces to real provider data.
- **Shared contracts:** both services validate requests and responses with the same zod schemas in `backend/src/shared/contracts`.

### The 13 agents (`agents/src/agents/`)

1. Trip planner (orchestrates the plan)
2. Itinerary
3. Destination
4. Local discovery
5. Budget
6. Booking
7. Disruption (auto-heal)
8. Problem solver
9. Safety
10. Personalization
11. Travel companion
12. Translator
13. Voice

---

## Tech stack

| Layer | Technologies |
| --- | --- |
| App | Expo SDK 58, React Native 0.88, React 19, Expo Router, Zustand, socket.io-client, react-native-maps, expo-audio / expo-speech, expo-location |
| Backend | Node.js, TypeScript, Fastify 5, Mongoose 9 (MongoDB), Socket.IO 4, zod 4, BullMQ + ioredis (optional), Pino, Vitest |
| Agents | Node.js, TypeScript, Fastify 5, LangGraph.js, Groq SDK (text, reasoning and Whisper models), zod, Vitest |
| Data providers | SerpApi (Google Flights / Hotels), RailRadar (Indian Railways), OpenStreetMap (Nominatim, Overpass, OSRM) |

---

## Repository structure

```
KL-Innov8/
├── frontend/   Expo (React Native) mobile app; routes in app/, code in src/. See frontend/CONTEXT.md
├── backend/    Fastify API, Socket.IO, MongoDB models, live providers, shared zod contracts
│   └── docs/   API.md (every REST endpoint) and EVENTS.md (every Socket.IO event)
└── agents/     AI agents service: 13 agents, orchestration and Groq integration
```

---

## Prerequisites

- **Node.js 22 or newer** (the agents' Dockerfile uses Node 22; tested locally on Node 26) and **npm**
- **MongoDB**: a free MongoDB Atlas cluster, or a local MongoDB
- **Redis** (optional): without it the backend runs agent jobs in-process
- **Expo Go** on an Android or iOS phone, on the **same Wi-Fi** as your laptop
- **API keys** (names only; put the values in the `.env` files):
  - Backend: `MONGODB_URL`, `JWT_SECRET`, `SERPAPI_KEY`, `RAILRADAR_API_KEY`, `OSM_CONTACT_EMAIL` (a contact email for OpenStreetMap), `AI_TOOL_SECRET`
  - Agents: `GROQ_API_KEY`, `JWT_SECRET`; optionally `SERPAPI_API_KEY`, `GEMINI_API_KEY`
  - Optional: `REDIS_URL`, Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`) for SMS alerts

---

## Setup

### 1. Clone

```bash
git clone https://github.com/Accurate-Hackathon/KL-Innov8.git
cd KL-Innov8
```

### 2. Install dependencies

Install the **backend first**: the agents import the shared contracts from `backend/src/shared/contracts`, and those use zod from `backend/node_modules`.

```bash
cd backend  && npm ci && cd ..
cd agents   && npm ci && cd ..
cd frontend && npm ci && cd ..
```

### 3. Create the `.env` files

Copy each example and fill in your values.

macOS / Linux:
```bash
cp backend/.env.example  backend/.env
cp agents/.env.example   agents/.env
cp frontend/.env.example frontend/.env
```

Windows (PowerShell):
```powershell
Copy-Item backend\.env.example  backend\.env
Copy-Item agents\.env.example   agents\.env
Copy-Item frontend\.env.example frontend\.env
```

Values that must match up:

| File | Variable | Value |
| --- | --- | --- |
| `backend/.env` | `AI_SERVICE_URL` | `http://127.0.0.1:4000/v1` |
| `backend/.env` | `AI_TOOL_SECRET` | any random string, 16+ characters |
| `backend/.env` | `DEMO_TOOLS` | `1` to show the demo "Simulate delay" button |
| `agents/.env` | `APP_PORT` | `4000` |
| `agents/.env` | `ENABLE_LOCAL_TOOL_SERVER` | `0` (it would clash with the backend on port 3000) |
| `frontend/.env` | `EXPO_PUBLIC_API_URL` | `http://<your laptop's LAN IP>:3000` |

### 4. Seed demo data (optional)

Creates 4 demo users (Aarav, Ravi, Kiran, Priya) and two demo trips (Chennai, Araku). Set `SEED_DEMO_PASSWORD` in `backend/.env` first; all demo users get that password.

```bash
cd backend
npm run seed
```

### 5. Start the backend (port 3000)

```bash
cd backend
npm run dev
```

The backend checks `backend/.env` on startup and lists any missing or invalid variables.

### 6. Start the agents (port 4000)

In a second terminal:

```bash
cd agents
npm run dev
```

> No Groq key? Run `npm run fake-ai` in `backend/` instead (an offline stand-in on port 4100) and set `AI_SERVICE_URL=http://127.0.0.1:4100`.

### 7. Point the app at your laptop

Find your laptop's LAN IP:

| OS | Command |
| --- | --- |
| macOS | `ipconfig getifaddr en0` |
| Linux | `hostname -I` |
| Windows | `ipconfig` (the IPv4 address of your Wi-Fi adapter) |

Set it in `frontend/.env`, for example `EXPO_PUBLIC_API_URL=http://192.168.1.10:3000`. Don't use `localhost`: on the phone, that means the phone itself.

### 8. Start the app

In a third terminal:

```bash
cd frontend
npx expo start -c
```

Scan the QR code with Expo Go (Android) or the Camera app (iOS). `-c` clears the cache so a changed `.env` is picked up.

If the phone can't connect: check that both devices are on the same Wi-Fi, and allow Node through the firewall on port 3000 (Windows asks the first time).

---

## Usage walkthrough

1. **Sign up** with your name, age, email, phone and password (or log in as a seeded demo user).
2. **Onboarding:** pick your interests, preferred and avoided transport, train class, budget style, pace, who you travel with, diet, stay type and home city.
3. **Plan a trip:** tap the mic or type a request, e.g. *"Hyderabad to Chennai for my visa interview on Friday, back Saturday."* Answer any follow-up questions. Agent progress streams in live.
4. **Review the journey:** scroll through the cabs, trains, flights, stays, sightseeing and free days.
5. **Change it:** on a stage, choose *Find alternative* (Best / Cheaper / Faster), *Own way* on a cab ("I'll get there my own way", ₹0), or *Remove* on a sightseeing stop. Use *Undo* to go back a version.
6. **Book:** tap *Book ↗* on a train, flight or stay, book on the provider's site, then save the PNR on the stage. Booked stages are locked.
7. **Try auto-heal:** tap *I'm on this train* on a train stage. With `DEMO_TOOLS=1`, long-press **App Settings** in Profile to turn on the developer switch, then tap *Simulate delay* on a stage. Tavira replans the rest of the journey and shows a banner with what changed and an Undo.
8. **Family circle:** add members by phone or invite code, see their live location and presence, and try SOS.
9. **Go offline:** switch on airplane mode; the journey stays readable.
10. **Finish the trip** to add it to your travel map, then share the map.
11. **Community:** browse shared trips, clone one, or publish your own. Discussions shows sample posts.

---

## Useful scripts

| Folder | Command | What it does |
| --- | --- | --- |
| backend | `npm run dev` | API with hot reload on port 3000 |
| backend | `npm run build` / `npm start` | Compile and run the production build |
| backend | `npm run seed` | Seed demo users and trips |
| backend | `npm run fake-ai` | Offline stand-in for the agents on port 4100 |
| backend | `npm test` | Vitest suite (uses an in-memory MongoDB) |
| backend | `npm run typecheck` | TypeScript check |
| agents | `npm run dev` | Agents with hot reload on port 4000 |
| agents | `npm run build` / `npm start` | Compile and run the production build |
| agents | `npm test` | Vitest suite (some tests call a running backend on port 3000) |
| agents | `npm run lint` | ESLint |
| frontend | `npx expo start -c` | Start Metro with a clean cache |
| frontend | `npm run typecheck` | TypeScript check |

---

## Documentation

- [backend/docs/API.md](backend/docs/API.md): every REST endpoint, request and error
- [backend/docs/EVENTS.md](backend/docs/EVENTS.md): every Socket.IO event
- [frontend/CONTEXT.md](frontend/CONTEXT.md): app structure and conventions

---

## Testing

| Folder | Command | Notes |
| --- | --- | --- |
| backend | `npm test` | Unit and route tests on an in-memory MongoDB. No live API calls. |
| backend | `npm run typecheck` | TypeScript check |
| agents | `npm test` | Paid APIs (SerpApi, Groq, Google) are blocked in tests unless `LIVE_API_TESTS=1`. Some integration tests expect the backend on port 3000. |
| frontend | `npm run typecheck` | TypeScript check |
| frontend | `npx expo export --platform android` | Confirms the app bundles |

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The app can't reach the backend ("Can't reach Tavira") | Phone and laptop on the same Wi-Fi; `EXPO_PUBLIC_API_URL` uses the laptop's LAN IP, not `localhost`; allow Node through the firewall on port 3000. |
| Changes to `.env` or `app.json` don't show up | Restart Expo with `npx expo start -c`, close Expo Go fully and scan the QR again. |
| Planning fails with a provider or quota error | SerpApi and RailRadar have monthly quotas. Results are cached, so re-planning the same trip uses fewer calls. |
| Backend won't start | It lists missing or invalid `.env` variables on startup. Check `MONGODB_URL` and that your IP is allowed in MongoDB Atlas (Network Access). |
| Voice says "Couldn't hear that" | Allow the microphone for Expo Go in the phone's settings, and speak for at least a second. |
| "Simulate delay" is missing | Start the backend with `DEMO_TOOLS=1` and turn on the developer switch in Profile. |

---

